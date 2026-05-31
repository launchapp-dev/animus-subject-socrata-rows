import { describe, expect, it } from "vitest";
import {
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
} from "./index";

const config = {
  domain: "data.cityofnewyork.us",
  datasetId: "erm2-nwe9",
  select: "unique_key,created_date,agency,complaint_type,descriptor,status,borough,latitude,longitude",
  order: "created_date DESC",
  limit: 100,
  idField: "unique_key",
  titleField: "complaint_type",
  subtitleField: "descriptor",
  createdField: "created_date",
  updatedField: "created_date",
  statusField: "status",
  labelFields: ["agency", "complaint_type", "borough", "status"],
};

const row = {
  unique_key: "69149965",
  created_date: "2026-05-29T01:51:04.000",
  agency: "NYPD",
  agency_name: "New York City Police Department",
  complaint_type: "Noise - Residential",
  descriptor: "Banging/Pounding",
  location_type: "Residential Building/House",
  incident_address: "2105 KIMBALL STREET",
  city: "BROOKLYN",
  status: "In Progress",
  borough: "BROOKLYN",
  latitude: "40.60985071044174",
  longitude: "-73.92648089976467",
};

const record = {
  rowId: "69149965",
  title: "Noise - Residential",
  subtitle: "Banging/Pounding",
  createdAt: "2026-05-29T01:51:04.000Z",
  updatedAt: "2026-05-29T01:51:04.000Z",
  nativeStatus: "In Progress",
  status: "in-progress" as const,
  assignee: undefined,
  url: undefined,
  latitude: 40.60985071044174,
  longitude: -73.92648089976467,
  domain: "data.cityofnewyork.us",
  datasetId: "erm2-nwe9",
  raw: row,
};

describe("Socrata rows helpers", () => {
  it("parses dates, ids, and payloads", () => {
    expect(parseDate("2026-05-29T01:51:04.000")).toBe("2026-05-29T01:51:04.000Z");
    expect(parseDate("2026-05-29")).toBe("2026-05-29T00:00:00.000Z");
    const id = rowSubjectId(record);
    expect(id.startsWith("socrata.row:data.cityofnewyork.us:erm2-nwe9:69149965:")).toBe(true);
    expect(parseRowSubjectId(id)).toEqual(record);
  });

  it("builds Socrata URLs and maps rows", () => {
    expect(socrataRowsUrl(config).toString()).toBe(
      "https://data.cityofnewyork.us/resource/erm2-nwe9.json?%24limit=100&%24select=unique_key%2Ccreated_date%2Cagency%2Ccomplaint_type%2Cdescriptor%2Cstatus%2Cborough%2Clatitude%2Clongitude&%24order=created_date+DESC",
    );
    expect(socrataRowsUrl({ ...config, where: "borough='BROOKLYN'", q: "noise" }, 10).toString()).toContain("%24where=borough%3D%27BROOKLYN%27");
    expect(datasetUrl(record)).toBe("https://data.cityofnewyork.us/resource/erm2-nwe9");
    expect(recordFromRow(config, row, 0)).toEqual(record);
    expect(recordsFromResponse(config, [row])).toEqual([record]);
  });

  it("maps status, priority, labels, and subjects", () => {
    expect(statusFromNative("In Progress")).toBe("in-progress");
    expect(statusFromNative("Closed")).toBe("done");
    expect(statusFromNative("On Hold")).toBe("blocked");
    expect(priorityFromRecord(record)).toBe(2);
    expect(labelsFromRecord(record, config)).toEqual([
      "socrata",
      "open-data",
      "domain:data-cityofnewyork-us",
      "dataset:erm2-nwe9",
      "agency:nypd",
      "complaint-type:noise-residential",
      "borough:brooklyn",
      "status:in-progress",
    ]);
    const subject = subjectFromRecord(record, config);
    expect(subject.id).toBe(rowSubjectId(record));
    expect(subject.kind).toBe("socrata.row");
    expect(subject.title).toBe("Noise - Residential: Banging/Pounding");
    expect(subject.status).toBe("in-progress");
    expect(subject.native_status).toBe("in-progress");
    expect(subject.priority).toBe(2);
    expect(subject.custom?.row_id).toBe("69149965");
  });

  it("filters configured rows and Animus subject filters", () => {
    expect(matchesConfiguredFilters({ ...config, query: "kimball" }, record)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, query: "missing" }, record)).toBe(false);
    expect(matchesFilters(config, record, { labels_all: ["agency:nypd", "borough:brooklyn"] })).toBe(true);
    expect(matchesFilters(config, record, { status: ["done"] })).toBe(false);
    expect(matchesFilters(config, record, { updated_since: "2026-05-30T00:00:00.000Z" })).toBe(false);
  });

  it("sorts and windows rows", () => {
    expect(sortRecords([{ ...record, rowId: "1", updatedAt: "2026-05-28T00:00:00.000Z" }, record])[0]?.rowId).toBe("69149965");
    expect(sortRecords([{ ...record, rowId: "2" }, { ...record, rowId: "1" }])[0]?.rowId).toBe("1");
    expect(listWindow([1, 2, 3, 4], { cursor: "1", limit: 2 }, 50)).toEqual({ items: [2, 3], nextCursor: "3" });
  });
});
