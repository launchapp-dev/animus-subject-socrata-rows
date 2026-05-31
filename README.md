# animus-subject-socrata-rows

Socrata Open Data API rows subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-socrata-rows --require-signature
```

## Configuration

Optional environment:

- `SOCRATA_DOMAIN` is the Socrata domain. Defaults to `data.cityofnewyork.us`.
- `SOCRATA_DATASET_ID` is the dataset identifier. Defaults to `erm2-nwe9`, NYC 311 service requests.
- `SOCRATA_APP_TOKEN` passes an optional Socrata application token for higher rate limits.
- `SOCRATA_SELECT` passes an optional SoQL `$select` field list.
- `SOCRATA_WHERE` passes an optional SoQL `$where` expression.
- `SOCRATA_ORDER` passes an optional SoQL `$order` expression. Defaults to `created_date DESC`.
- `SOCRATA_Q` passes an optional server-side Socrata full-text `$q` query.
- `SOCRATA_QUERY` applies a local text query to returned row values.
- `SOCRATA_LIMIT` caps each list page between 1 and 10000 rows. Defaults to `100`.
- `SOCRATA_ID_FIELD` picks the stable row id field. Defaults to `unique_key`.
- `SOCRATA_TITLE_FIELD` picks the subject title field. Defaults to `complaint_type`.
- `SOCRATA_SUBTITLE_FIELD` appends a subtitle field to the title. Defaults to `descriptor`.
- `SOCRATA_CREATED_FIELD` picks `created_at`. Defaults to `created_date`.
- `SOCRATA_UPDATED_FIELD` picks `updated_at`. Defaults to `created_date`.
- `SOCRATA_STATUS_FIELD` maps native status to Animus status. Defaults to `status`.
- `SOCRATA_ASSIGNEE_FIELD` optionally maps a row field to assignee.
- `SOCRATA_URL_FIELD` optionally maps a row field to subject URL.
- `SOCRATA_LABEL_FIELDS` is a comma-separated list of row fields converted to labels. Defaults to `agency,complaint_type,borough,status`.

## Subject Kind

This plugin serves `socrata.row` subjects. Subject ids are shaped as:

```text
socrata.row:data.cityofnewyork.us:erm2-nwe9:69149965:<encoded-row-payload>
```

The plugin maps public Socrata/SODA rows to Animus subjects. Domain, dataset,
row id, configured title/status fields, latitude, longitude, and the raw decoded
row are preserved in `custom`.

## Source

The default source is the public Socrata Open Data API:

- `https://dev.socrata.com/docs/endpoints.html`
- `https://dev.socrata.com/docs/queries/`
- `https://data.cityofnewyork.us/resource/erm2-nwe9.json`
