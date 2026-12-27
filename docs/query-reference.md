# Query reference

Send a JSON object to `POST /api/porthole/v1/query`. Use an installation-local
read credential in the Authorization header with action `telemetry.read`, the
requested signal and the required service, environment and team grants. The
browser equivalent is `/app/explore`. Both doors recheck current authority.
An ingest credential cannot query the records it writes.

## Native query fields

| Field | Meaning |
| --- | --- |
| `signal` | Required: `logs`, `metrics`, `traces` or `profiles`. |
| `service`, `environment`, `team` | Optional exact scope filters; omitted filters select only authorized records. |
| `from`, `through` | Inclusive source event time bounds, as decimal strings in Unix nanoseconds. Omitted bounds cover the full retained range. |
| `metric` | One exact metric name, only for metrics. |
| `trace` | One nonzero, lowercase, 32-character hexadecimal trace ID, only for traces. |
| `limit` | Page size from 1 through 200, default 100. A query with `trace` permits up to 2,000. |
| `cursor` | Opaque continuation token from the preceding result. |
| `snapshot` | Nonnegative integer completion watermark from the preceding result. |
| `dialect` | `visual` (default), `promql`, `sql` or `lucene`. |
| `expression` | Text expression, at most 2,048 characters; empty for visual queries. |

Scope names accept letters, digits, periods, underscores, colons, slashes and
hyphens, starting with a letter or digit, up to 120 characters. Filters outside
your current grants are refused. Unknown fields and conflicting native and text
filters are refused before execution. Send timestamps as strings to avoid
JavaScript number rounding.

This [checked-in example](/docs/examples/query-logs-v1.json) selects the log
from the [OTLP walkthrough](/docs/v1/otlp):

```json
{
  "signal": "logs",
  "service": "synthetic-porthole-1",
  "environment": "synthetic-porthole-2",
  "team": "synthetic-porthole-3",
  "from": "1793232000000000000",
  "through": "1793232000000000001",
  "limit": 50
}
```

## Results, pagination and replay

Results contain `records`, `cursor`, `snapshot`, `queryRef`, `replay`, normalized
`parameters` and the original query `source`. Each record contains its scope,
source time and parsed `payload`. An empty array means no matching queryable
records in that snapshot; it does not establish service health or successful
collection. Intake can still be pending.

If `cursor` is non-null, repeat the same query with that cursor and the returned
`snapshot`. Stop when the cursor is null. The CLI's `query --all` does this
for you. Records are ordered by event time and record ID.

`GET /api/porthole/v1/query/QUERY_REF` repeats the saved page selection against
its completion watermark. Current authorization, erasure and retention still
apply: the reference conveys no access and cannot resurrect deleted records.
Replay uses native filters; it does not restore a text aggregate presentation.
Start a new query without `snapshot` to include newly completed batches.

The lower-level records door is `GET /api/porthole/v1/ingest/records` with the
native fields as query parameters. Credentials still belong only in headers.
The POST query door keeps query literals out of the URL.

## Investigate a slow request in Explore

In `/app/explore`, choose **Browse retained traces by duration** or run a
trace query with the service, environment, team and times you need. The
list groups the returned span records by trace ID. It ranks requests by the
duration of a single, unambiguous root. A trace without one stays visible
under **Unresolved traces**. The observed window runs from the earliest
start to the latest end and can extend beyond the request.

Open **Filter and compare**. For example, enter an exact operation name
and a minimum root duration of `700` ms. An operation can match any visible
span in the trace. For a comparison by build, supply the exact attribute
name used by your instrumentation, such as `service.version`. The view
counts root values, checking span attributes before resource attributes.
Shorter requests with the same root operation, service, environment and team
form the baseline. A different operation supplies no baseline. A difference
in the distribution alone cannot establish a cause.

These controls (`operation`, `minMs`, `attribute`) apply **only to the
current browser page**. They do not change the stored query, API filters
or SQL span percentiles. A time filter, service filter or page break can
separate a span from its parent. Use **Next page** to continue. A trace
may occur on several pages, so adding the page counts can overcount it.

- **Open waterfall** reads the original trace ID at the same snapshot,
  across all retained spans visible to you, up to the trace read limit.
  For each parent, coverage counts time inside at least one attached
  direct child. Overlap counts time inside at least two, once even when
  three overlap. The remainder can include work, waiting or missing spans.
  Detached spans and conflicting versions are shown separately. A later
  version with different content does not replace an earlier one.
- **Logs for this trace** queries logs in the observed trace window at
  the same snapshot. **Logs for this span** also matches the span ID.
  Matching uses recorded IDs on each log page. A page without matches
  can still have a continuation. **Back to waterfall** and **Back to
  results** retain the original search.
- Copy **Link to this filtered snapshot** or bookmark its destination to
  reopen the same filters, times and page. **Refresh from first page** and
  **Check for later spans** read newly completed records. The original
  link stays pinned, subject to current visibility and retention. From a
  newer waterfall, return to the original page or compare the same filters
  from the first page at the new snapshot. These
  local links do not import a saved view or preserve expired data.

## Supported text syntax

These are bounded selectors and aggregates over retained records. Unsupported
syntax returns HTTP 400 with a `field` and `hint` when normalization detects it.

| Dialect | Supported example | Boundary |
| --- | --- | --- |
| PromQL | `synthetic_porthole_1{service="synthetic-porthole-1",environment="synthetic-porthole-2",team="synthetic-porthole-3"}` | One metric selector with exact equality labels `service`, `environment`, `team` and `__name__`; no ranges, regex, functions or series evaluation. |
| SQL | `SELECT COUNT(*) FROM logs WHERE service = 'synthetic-porthole-1'` | Only the three aggregate forms below; exact equality filters joined by `AND`. |
| Lucene | `service:synthetic-porthole-1 AND environment:synthetic-porthole-2 AND team:synthetic-porthole-3` | Logs only; exact scope terms, with optional `AND`; no body search, wildcard or exclusion. |

SQL supports `COUNT(*) FROM logs`, `AVG(value) FROM metrics` and
`PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY duration) FROM traces`, each after
`SELECT`. Filters are `service`, `environment`, `team` and, for metrics, `metric`.
`AVG(value)` requires one exact metric selection. Filters use unescaped
single-quoted values; there are no joins, grouping or arbitrary SQL statements.

Aggregates operate on the returned page. When more records remain,
`aggregate.state` is `partial` and its `value` is null. A complete empty count
is zero; an empty average or percentile is null. The average requires numeric
point values with compatible units. The trace percentile is the discrete
95th percentile of span duration in milliseconds. Do not treat an incomplete
page as a whole-window statistic.

See [programmatic access](/docs/v1/programmatic-access) for CLI and MCP access,
and [API errors](/docs/v1/api-errors) for permission and validation failures.

## Retained log patterns (version 1)

Native Explore links to **Log patterns** at `/app/explore/clusters`. The same
read is available as `POST /api/porthole/v1/logs/clusters`, with a native session
and same-origin Origin header or a current `telemetry.read` bearer credential
with the logs grant. Bearer authority takes precedence over an accompanying
cookie. This door reads data and grants no configuration or erasure authority.

```json
{"service":"checkout","environment":"production","team":"commerce","from":"0","through":"18446744073709551615","limit":50,"scanLimit":10000}
```

Scope and inclusive nanosecond bounds follow the native query API. Optional
`dialect` and `expression` accept existing visual or Lucene log predicates;
aggregate expressions and other signals refuse. All matching retained records
are scanned at one completed-batch `snapshot`, which is returned in the result.
New completions do not enter that snapshot. Pending intake is outside this
watermark; a complete pattern scan makes no delivery-completeness claim.

Version 1 groups messages by exact service, environment, team and severity,
then replaces decimal tokens, UUIDs and hexadecimal tokens of at least eight
characters in string bodies with typed placeholders. Literal words and
whitespace remain significant. Structured bodies group by their exact encoded
body. A pattern is a deterministic heuristic, not a diagnosis. Two messages
that differ only in a generalized identifier can intentionally share a group.
`clusters` contains each pattern's opaque `id`, displayed `pattern` and exact
`count`; `totalRecords` and `totalClusters` describe the whole completed scan.

Set `cluster` to a returned ID to obtain `records`, each retaining its original
ID, payload and a native Explore `pivot`. To page either patterns or members,
resubmit the same filters, returned `snapshot`, `limit`, `scanLimit` and
`cluster` (for members), plus the returned opaque `cursor`. A member pivot
selects one original record with the native query's `record` filter and the
same snapshot and time bounds. The native query API also accepts `record`.
Current permissions apply on every request, including old links and replay.

`limit` is 1 to 200 (default 50). `scanLimit` is 1 to 10,000 (default 10,000),
and an internal eight-MiB scan byte budget also applies. Exhaustion returns
`state: "partial"`, a `scan_limit` or `byte_limit` reason, null totals, empty
patterns and members, and no cursor. Narrow the time range or scope and retry;
partial results never present accumulated counts as exact. A completed empty
scan returns zero totals. Pages are recomputed from retained data; no detached
telemetry cache, pattern table or sharing capability is created.

Before any accumulated result is released, authority, the selected analytical
connection and every scanned record's retained contents are checked together.
An erasure or content change during the scan returns `cluster_custody_changed`
(409). A later erasure changes counts and invalidates old pagination cursors
(400 `invalid_cluster_cursor`); removed patterns return 404 `cluster_not_found`.
Revoked credentials refuse, and storage outages return 503 without a local
fallback. Invalid input returns 400, unsupported methods 405, invalid media
415, oversized input 413, and credential quotas 429 with Retry-After.
Existing custody and inactive archive-restore rules remain unchanged.

This bounded functional door supplies no one-TB latency, full-retention,
source-equivalence, saved-search, live-tail or log-to-trace qualification.

## Grouped scalar-gauge ranges

Choose **Gauge range** in Explore, or send the visual query below. This mode
uses ordinary OTLP scalar gauges. It is independent of PromQL evaluation and
Datadog metric syntax; counters, rates and histograms remain unsupported here.

```json
{
  "signal": "metrics", "dialect": "visual", "mode": "range",
  "metric": "synthetic-porthole-9905",
  "service": "synthetic-porthole-9901",
  "environment": "synthetic-porthole-9902", "team": "synthetic-porthole-9903",
  "start": "1794139200000000000", "end": "1794139220000000000",
  "step": 20, "lookback": 10, "groupBy": "service,region", "aggregation": "sum"
}
```

Start and end are inclusive Unix nanoseconds. Step and lookback are whole
seconds from 1 through 86400; declare both explicitly. Evaluation instants are
start plus successive steps, up to end. At each instant, select the latest
point for each resource, instrumentation scope and point-attribute identity in
`(instant - lookback, instant]`. Unit is taken from that contributing point.
A no-recorded-value flag makes that producer absent; no missing instant is
filled with zero or treated as evidence of health. Conflicting values at one
producer timestamp refuse explicitly.

`groupBy` is an explicit comma-separated list of at most eight distinct label
names; an empty string selects one group. Scope labels `service`, `environment`
and `team` use native scope values. Other labels retain their OTLP typed
attribute values, with point attributes taking precedence over resource
attributes; absent labels are null. Aggregation is `sum`, `average`, `min` or
`max`. Groups and evaluation instants are ordered deterministically.

The unit policy is exact identity, applied across the **whole grouped series**:

| Contributing units within a group, across all instants | Outcome |
| --- | --- |
| All exactly `ms` | Values remain milliseconds, including producer turnover. |
| All exactly `s`, or another identical unit string | Values retain that exact unit string. |
| All empty | Unit stays empty (unspecified); no physical unit is inferred. |
| Different strings, including `ms` then `s`, or empty mixed with a unit | HTTP 400 `incompatible_metric_range_units`; no result snapshot is saved. |

No conversion table is enabled. Even dimensionally compatible strings refuse
when mixed. Separate producers with an appropriate group label to return
distinct series with their own correctly declared units. An unsupported or
incompatible combination cannot become a complete result. A group changing
from 400 milliseconds to 3 seconds is refused as a whole, never returned as
`[400, 3]` milliseconds. A same-unit group can complete as `[400, 3000]` `ms`.

A successful reply has `range.state: "complete"`, `range.series`, a declared
`unit` for every series, and points containing `timestamp`, `value` and
`contributors`. It has no raw record page (`records: []`, `cursor: null`).
Completion describes the scoped retained input at one completed-batch
`snapshot`, not collection completeness. The raw records door remains a sample
reader. Both configured backends use the same range evaluator.

Ranges scan at most 2000 retained points and 2 MiB, at one completion snapshot,
and evaluate at most 1000 instants. A bound violation refuses with
`metric_range_limit`, without a misleading partial aggregate or saved snapshot.
Use start and end, rather than from and through; record cursors, record limits,
trace filters and exact record filters are not range inputs. Finite scalar
values are required; integers outside JavaScript's exact range refuse.

Replay retains all range settings and the completion watermark. Current
scope, credential authority and retained custody are rechecked before release.
A refusal creates no query snapshot and changes no existing snapshot,
dashboard definition or source metric. No detached range cache is stored.
