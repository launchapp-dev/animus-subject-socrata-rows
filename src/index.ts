import { createHash } from "node:crypto";
import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-socrata-rows";
const VERSION = "0.1.0";
const SUBJECT_KIND = "socrata.row";
const DEFAULT_DOMAIN = "data.cityofnewyork.us";
const DEFAULT_DATASET_ID = "erm2-nwe9";
const DEFAULT_SELECT = [
  "unique_key",
  "created_date",
  "closed_date",
  "agency",
  "agency_name",
  "complaint_type",
  "descriptor",
  "location_type",
  "incident_zip",
  "incident_address",
  "city",
  "status",
  "borough",
  "latitude",
  "longitude",
].join(",");
const DEFAULT_ORDER = "created_date DESC";
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 10_000;

type SocrataRow = Record<string, unknown>;

interface Config {
  domain: string;
  datasetId: string;
  appToken?: string;
  select?: string;
  where?: string;
  order?: string;
  q?: string;
  query?: string;
  limit: number;
  idField: string;
  titleField: string;
  subtitleField?: string;
  createdField: string;
  updatedField: string;
  statusField?: string;
  assigneeField?: string;
  urlField?: string;
  labelFields: string[];
}

interface RowRecord {
  rowId: string;
  title: string;
  subtitle?: string;
  createdAt: string;
  updatedAt: string;
  nativeStatus: string;
  status: SubjectStatus;
  assignee?: string;
  url?: string;
  latitude?: number;
  longitude?: number;
  domain: string;
  datasetId: string;
  raw: SocrataRow;
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function splitList(value: string | undefined, fallback: string[]): string[] {
  const raw = value?.split(",").map((item) => item.trim()).filter(Boolean);
  return raw && raw.length > 0 ? raw : fallback;
}

function readConfig(): Config {
  return {
    domain: optionalEnv("SOCRATA_DOMAIN") ?? DEFAULT_DOMAIN,
    datasetId: optionalEnv("SOCRATA_DATASET_ID") ?? DEFAULT_DATASET_ID,
    appToken: optionalEnv("SOCRATA_APP_TOKEN"),
    select: optionalEnv("SOCRATA_SELECT") ?? DEFAULT_SELECT,
    where: optionalEnv("SOCRATA_WHERE"),
    order: optionalEnv("SOCRATA_ORDER") ?? DEFAULT_ORDER,
    q: optionalEnv("SOCRATA_Q"),
    query: optionalEnv("SOCRATA_QUERY"),
    limit: readPositiveInt(optionalEnv("SOCRATA_LIMIT"), DEFAULT_LIMIT, MAX_LIMIT),
    idField: optionalEnv("SOCRATA_ID_FIELD") ?? "unique_key",
    titleField: optionalEnv("SOCRATA_TITLE_FIELD") ?? "complaint_type",
    subtitleField: optionalEnv("SOCRATA_SUBTITLE_FIELD") ?? "descriptor",
    createdField: optionalEnv("SOCRATA_CREATED_FIELD") ?? "created_date",
    updatedField: optionalEnv("SOCRATA_UPDATED_FIELD") ?? optionalEnv("SOCRATA_CREATED_FIELD") ?? "created_date",
    statusField: optionalEnv("SOCRATA_STATUS_FIELD") ?? "status",
    assigneeField: optionalEnv("SOCRATA_ASSIGNEE_FIELD"),
    urlField: optionalEnv("SOCRATA_URL_FIELD"),
    labelFields: splitList(optionalEnv("SOCRATA_LABEL_FIELDS"), ["agency", "complaint_type", "borough", "status"]),
  };
}

function normalized(value: string | number | undefined | null, maxLength = 80): string | undefined {
  const label = String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return label ? label.slice(0, maxLength).replace(/-+$/g, "") : undefined;
}

function compactText(value: string | undefined, maxLength = 360): string | undefined {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trim()}...` : text;
}

function valueText(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") return value.trim() || undefined;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function valueNumber(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function stableHash(row: SocrataRow): string {
  return createHash("sha256").update(JSON.stringify(row)).digest("hex").slice(0, 20);
}

function parseDate(value: unknown, fallback = "1970-01-01T00:00:00.000Z"): string {
  const text = valueText(value);
  if (!text) return fallback;
  const normalizedText = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text) ? `${text}Z` : text;
  const millis = Date.parse(normalizedText);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : fallback;
}

function socrataRowsUrl(config: Config, offset = 0): URL {
  const domain = config.domain.replace(/^https?:\/\//, "").replace(/\/+$/g, "");
  const url = new URL(`https://${domain}/resource/${encodeURIComponent(config.datasetId)}.json`);
  url.searchParams.set("$limit", String(config.limit));
  if (offset > 0) url.searchParams.set("$offset", String(offset));
  if (config.select) url.searchParams.set("$select", config.select);
  if (config.where) url.searchParams.set("$where", config.where);
  if (config.order) url.searchParams.set("$order", config.order);
  if (config.q) url.searchParams.set("$q", config.q);
  return url;
}

function encodePayload(record: RowRecord): string {
  return Buffer.from(JSON.stringify(record), "utf8").toString("base64url");
}

function decodePayload(payload: string): RowRecord {
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as RowRecord;
}

function rowSubjectId(record: RowRecord): string {
  return `${SUBJECT_KIND}:${encodeURIComponent(record.domain)}:${encodeURIComponent(record.datasetId)}:${encodeURIComponent(record.rowId)}:${encodePayload(record)}`;
}

function parseRowSubjectId(id: string): RowRecord {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  const parts = raw.split(":");
  if (parts.length < 4) throw new Error(`expected id '${SUBJECT_KIND}:<domain>:<dataset-id>:<row-id>:<payload>', got '${id}'`);
  const payload = parts.slice(3).join(":");
  if (!payload) throw new Error(`expected id '${SUBJECT_KIND}:<domain>:<dataset-id>:<row-id>:<payload>', got '${id}'`);
  return decodePayload(payload);
}

function datasetUrl(record: RowRecord): string {
  return `https://${record.domain.replace(/^https?:\/\//, "").replace(/\/+$/g, "")}/resource/${encodeURIComponent(record.datasetId)}`;
}

function statusFromNative(nativeStatus: string): SubjectStatus {
  const status = normalized(nativeStatus) ?? "row";
  if (["closed", "complete", "completed", "done", "resolved"].includes(status)) return "done";
  if (["cancelled", "canceled", "deleted", "withdrawn"].includes(status)) return "cancelled";
  if (["blocked", "on-hold", "hold", "stalled"].includes(status)) return "blocked";
  if (["open", "active", "in-progress", "progress", "started", "assigned"].includes(status)) return "in-progress";
  return "ready";
}

function priorityFromRecord(record: RowRecord): number {
  if (record.status === "blocked") return 3;
  if (record.status === "in-progress") return 2;
  return 1;
}

function labelsFromRecord(record: RowRecord, config: Config): string[] {
  const labels = new Set<string>(["socrata", "open-data", `domain:${normalized(record.domain) ?? record.domain}`, `dataset:${normalized(record.datasetId) ?? record.datasetId}`]);
  for (const field of config.labelFields) {
    const value = normalized(valueText(record.raw[field]));
    const fieldName = normalized(field);
    if (value && fieldName) labels.add(`${fieldName}:${value}`);
  }
  if (record.nativeStatus) labels.add(`status:${normalized(record.nativeStatus) ?? record.nativeStatus}`);
  return [...labels];
}

function subjectFromRecord(record: RowRecord, config: Config): Subject {
  const description = compactText(
    [
      record.subtitle,
      valueText(record.raw.agency_name),
      valueText(record.raw.location_type),
      valueText(record.raw.incident_address),
      valueText(record.raw.city),
      valueText(record.raw.borough),
    ].filter(Boolean).join(". "),
  );
  return {
    id: rowSubjectId(record),
    kind: SUBJECT_KIND,
    title: record.subtitle ? `${record.title}: ${record.subtitle}` : record.title,
    description,
    status: record.status,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
    labels: labelsFromRecord(record, config),
    assignee: record.assignee,
    url: record.url || datasetUrl(record),
    native_status: normalized(record.nativeStatus) ?? "row",
    priority: priorityFromRecord(record),
    custom: {
      domain: record.domain,
      dataset_id: record.datasetId,
      row_id: record.rowId,
      title_field: config.titleField,
      subtitle_field: config.subtitleField,
      status_field: config.statusField,
      latitude: record.latitude,
      longitude: record.longitude,
      raw: record.raw,
    },
  };
}

function recordFromRow(config: Config, row: SocrataRow, index: number): RowRecord {
  const rowId = valueText(row[config.idField]) ?? valueText(row[":id"]) ?? valueText(row.id) ?? stableHash(row) ?? String(index + 1);
  const title = valueText(row[config.titleField]) ?? valueText(row.name) ?? valueText(row.title) ?? `Socrata row ${rowId}`;
  const subtitle = config.subtitleField ? valueText(row[config.subtitleField]) : undefined;
  const native = config.statusField ? valueText(row[config.statusField]) ?? "row" : "row";
  const createdAt = parseDate(row[config.createdField]);
  const updatedAt = parseDate(row[config.updatedField], createdAt);
  return {
    rowId,
    title,
    subtitle,
    createdAt,
    updatedAt,
    nativeStatus: native,
    status: statusFromNative(native),
    assignee: config.assigneeField ? valueText(row[config.assigneeField]) : undefined,
    url: config.urlField ? valueText(row[config.urlField]) : undefined,
    latitude: valueNumber(row.latitude),
    longitude: valueNumber(row.longitude),
    domain: config.domain.replace(/^https?:\/\//, "").replace(/\/+$/g, ""),
    datasetId: config.datasetId,
    raw: row,
  };
}

function recordsFromResponse(config: Config, response: SocrataRow[]): RowRecord[] {
  return response.map((row, index) => recordFromRow(config, row, index));
}

function matchesConfiguredFilters(config: Config, record: RowRecord): boolean {
  if (config.query) {
    const needle = config.query.toLowerCase();
    const haystack = Object.values(record.raw).map(valueText).filter(Boolean).join(" ").toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

function matchesFilters(config: Config, record: RowRecord, params: SubjectListParams): boolean {
  if (!matchesConfiguredFilters(config, record)) return false;
  const subject = subjectFromRecord(record, config);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function sortRecords(records: RowRecord[]): RowRecord[] {
  return [...records].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.rowId.localeCompare(right.rowId));
}

function listWindow<T>(items: T[], params: SubjectListParams, fallbackLimit: number): { items: T[]; nextCursor: string | null } {
  const offset = params.cursor ? Math.max(0, Number.parseInt(params.cursor, 10) || 0) : 0;
  const requestedLimit = params.limit && Number.isFinite(params.limit) && params.limit > 0 ? Math.trunc(params.limit) : fallbackLimit;
  const limit = Math.min(requestedLimit, fallbackLimit);
  const page = items.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  return { items: page, nextCursor: nextOffset < items.length ? String(nextOffset) : null };
}

class SocrataRowsClient {
  constructor(private readonly config: Config) {}

  async requestJson(url: URL): Promise<SocrataRow[]> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME})`,
    };
    if (this.config.appToken) headers["X-App-Token"] = this.config.appToken;
    const response = await fetch(url, { headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`Socrata API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed)) throw new Error("Socrata API returned a non-array JSON payload");
    return parsed as SocrataRow[];
  }

  async list(): Promise<RowRecord[]> {
    const records = recordsFromResponse(this.config, await this.requestJson(socrataRowsUrl(this.config)));
    return sortRecords(records.filter((record) => matchesConfiguredFilters(this.config, record)));
  }

  async get(id: string): Promise<RowRecord> {
    return parseRowSubjectId(id);
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: SocrataRowsClient; config: Config } | null = null;
  const runtime = (): { client: SocrataRowsClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new SocrataRowsClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const records = (await client.list()).filter((record) => matchesFilters(config, record, params));
      const page = listWindow(records, params, config.limit);
      return {
        subjects: page.items.map((record) => subjectFromRecord(record, config)),
        next_cursor: page.nextCursor,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      return subjectFromRecord(await client.get(params.id), config);
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: true,
        native_status_values: ["row", "open", "in-progress", "closed", "cancelled", "blocked"],
        status_dispatch_hints: [
          { native_status: "open", status: "in-progress" },
          { native_status: "in-progress", status: "in-progress" },
          { native_status: "closed", status: "done" },
          { native_status: "cancelled", status: "cancelled" },
          { native_status: "blocked", status: "blocked" },
          { native_status: "row", status: "ready" },
        ],
        custom_fields: ["domain", "dataset_id", "row_id", "title_field", "subtitle_field", "status_field", "latitude", "longitude", "raw"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export {
  SocrataRowsClient,
  datasetUrl,
  labelsFromRecord,
  listWindow,
  matchesConfiguredFilters,
  matchesFilters,
  parseDate,
  parseRowSubjectId,
  priorityFromRecord,
  recordFromRow,
  recordsFromResponse,
  rowSubjectId,
  socrataRowsUrl,
  sortRecords,
  statusFromNative,
  subjectFromRecord,
};

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "Socrata Open Data API rows subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "SOCRATA_DOMAIN", description: `Socrata domain. Defaults to ${DEFAULT_DOMAIN}.`, required: false },
    { name: "SOCRATA_DATASET_ID", description: `Socrata dataset identifier. Defaults to ${DEFAULT_DATASET_ID}.`, required: false },
    { name: "SOCRATA_APP_TOKEN", description: "Optional Socrata application token for higher rate limits.", required: false, sensitive: true },
    { name: "SOCRATA_SELECT", description: "Optional SoQL $select field list.", required: false },
    { name: "SOCRATA_WHERE", description: "Optional SoQL $where expression.", required: false },
    { name: "SOCRATA_ORDER", description: `Optional SoQL $order expression. Defaults to ${DEFAULT_ORDER}.`, required: false },
    { name: "SOCRATA_Q", description: "Optional server-side Socrata full-text $q query.", required: false },
    { name: "SOCRATA_QUERY", description: "Optional local text query applied to returned row values.", required: false },
    { name: "SOCRATA_LIMIT", description: `Optional list page size from 1 to ${MAX_LIMIT}. Defaults to ${DEFAULT_LIMIT}.`, required: false },
    { name: "SOCRATA_ID_FIELD", description: "Row field used as stable subject id. Defaults to unique_key.", required: false },
    { name: "SOCRATA_TITLE_FIELD", description: "Row field used as subject title. Defaults to complaint_type.", required: false },
    { name: "SOCRATA_SUBTITLE_FIELD", description: "Optional row field appended to subject title. Defaults to descriptor.", required: false },
    { name: "SOCRATA_CREATED_FIELD", description: "Row field used as created_at. Defaults to created_date.", required: false },
    { name: "SOCRATA_UPDATED_FIELD", description: "Row field used as updated_at. Defaults to created_date.", required: false },
    { name: "SOCRATA_STATUS_FIELD", description: "Row field used for native/status mapping. Defaults to status.", required: false },
    { name: "SOCRATA_ASSIGNEE_FIELD", description: "Optional row field used as assignee.", required: false },
    { name: "SOCRATA_URL_FIELD", description: "Optional row field used as subject URL.", required: false },
    { name: "SOCRATA_LABEL_FIELDS", description: "Comma-separated row fields converted to labels. Defaults to agency,complaint_type,borough,status.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
