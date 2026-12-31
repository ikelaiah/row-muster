# Architecture

Row Muster is a static TypeScript application. Vite bundles the UI, DuckDB-Wasm worker and WebAssembly binary with relative paths so the same build can run on localhost or under a project path. Data processing takes place in the browser. There is no application API or database service.

## Data flow

```mermaid
flowchart TD
  A[Inventory or quick comparison] --> B[Validated project]
  B --> C[In-memory DuckDB worker]
  D[Local CSV and Parquet files] --> C
  C --> E[Raw records and mapped values]
  E --> F[Profiles and business checks]
  E --> G[Optional identifier crosswalk]
  G --> H[Key groups and row accounting]
  F --> I[Results and local evidence]
  H --> I
  I --> J[User-selected downloads]
```

## Project boundary

[Project validation](../src/project.ts) accepts the `row-muster/1` comparison format. Optional crosswalk, profiling and business-rule settings let older comparisons load without modification. [Inventory validation](../src/inventory.ts) checks `row-muster/2` table definitions, scope history, saved views and nested comparisons. Only a compatible, executable decision can own a mapping.

[The workspace](../src/workspace.ts) associates file handles and session results with inventory entries. [The comparison UI](../src/main.ts) invalidates stale results and requires review after configuration changes. Downloaded project files omit file handles, raw records and run results. Reopening requires matching headers and column order.

### Batch execution

[Batch reconciliation](../src/batch.ts) reads the full inventory when the dialog opens. Only source decisions with Direct or Transformed treatment and In scope or Partial scope enter the list. Readiness requires a destination, both exports, a mapping that passes full comparison validation and all configured crosswalk and related rule files. The dialog blocks editing during execution and captures a fresh approval selection for each queue.

Each approved job calls the same `reconcile` function as an individual run with automatic processing options. The pair and batch abort signals both interrupt the job wait and terminate its worker. The queue advances after a pair cancellation or an error and stops on batch cancellation. The batch captures compact evidence from the completed report and closes the result before starting the next job. It does not fetch evidence pages or retain query handles.

A session-only weak map associates these summaries with source table objects. The workspace invalidates them alongside single-pair results when a dependency changes. Only completed comparisons update inventory coverage. Aggregation sums the latest completed pair counts, including each use of shared destinations. Reports pass through the HTML download review. Only the detailed path supplies table names to the HTML renderer. HTML summaries are for review. Batch JSON provides a separate, read-only verification baseline.

### Batch evidence and readiness

[Batch evidence](../src/batch-evidence.ts) records one row for every source, identified by its exact inventory name. Each carries the destination, scope, treatment and three SHA-256 digests of canonical JSON. The decision digest covers the current decision including its timestamp and any participating lineage plan. The mapping digest covers the pair configuration without business rules. The rule digest covers the ordered rule array. The app never executes imported settings.

Each completed pair records its completion time, engine version, stable pair result identity, row counts, crosswalk issue count, rule counts and ordered input fingerprints. File roles start with source and destination, followed by the optional crosswalk and related files labelled by one-based rule number. The report identity uses the same [canonicalisation and hashing](#reproducing-results) as pair JSON. It omits volatile execution metrics and time. The raw report stays out of the saved batch. Unfinished and out-of-scope rows have a null result. The outer checksum covers all fields except itself, including rehearsal name, export time and application version.

[The readiness view](../src/readiness.ts) reads the whole inventory when opened. Pending decisions prevent readiness even when the in-scope percentage is 100%. Separate lineage and unsupported treatments remain visible and cannot earn pair coverage. Completed checks can have exceptions. Reproduction and readiness are independent decisions. Each completed pair must have a distinct execution time from its baseline to count as a rerun. Times and checksums cannot authenticate a file.

The importer enforces the size limit, exact fields, supported format, unique sources, ordered file roles, count accounting, status consistency and checksum before replacing a saved view. It never mutates the live result map. Comparison joins both source lists by name, reports missing coverage and checks project, version, scope, mapping and rules before interpreting changes. Rehearsals allow changed inputs. Exact verification requires identical file fingerprints and stable results. Count changes do not identify record-level changes. Detailed evidence stays in the separate pair and history workflows.

## File contracts

The [Row Muster 1.0.0 JSON Schema](../public/row-muster-1.0.0.schema.json) uses draft-07 and only local references. The same file ships at the root of the static site. Its `oneOf` branches describe the existing document types. The [batch evidence schema](../public/row-muster-batch-1.schema.json) ships separately to preserve the original contract. Use the top-level `format` discriminator before interpreting fields. The application also checks semantics such as field indexes, legal operation settings, exact key references and evidence integrity. Passing structural validation alone cannot authorise a comparison.

| Document | Format | Consumer |
| --- | --- | --- |
| Quick comparison project | `row-muster/1` | Open project |
| Migration inventory, including optional lineage and nested quick mappings | `row-muster/2` | Open project |
| Portable schema | `row-muster/schema/1` | Import schema |
| Rehearsal history with findings and decisions | `row-muster-run/1` | Run history |
| Batch evidence | `row-muster/batch/1` | Migration readiness, saved views and verification |
| Pair or lineage results | `row-muster/result/1`, `formatVersion` of `1.0.0`, `kind` of `pair` or `lineage` | Check rerun |

The two project identifiers describe different workspaces. Both remain supported. Application versions and document versions evolve separately. Within the 1.x application series, project, schema and history readers should continue accepting valid 1.0 files. A breaking format change requires a new identifier, explicit conversion instructions and tests with earlier documents. Unsupported versions and unknown operations are rejected. Keep originals and save edits as new files. No migration is required for projects, native schemas or histories from 0.9.0.

Table identity is the side and exact name. Mapping indexes are zero-based in saved column order. Preserve array order, explicit scope decisions and rule names. History compares a named check using a configuration signature and tracks findings by check, key tuple and category. Rename a rule only when a new identity is intended. CSV and HTML exports are for inspection and cannot be loaded as results.

### Reproducing results

[Result verification](../src/verification.ts) retains the previous report fields and adds five fields. The stable identity and document checksum are lowercase hexadecimal SHA-256 digests over UTF-8 JSON. To reproduce them, recursively sort object entries by key in ascending JavaScript string order, rebuild plain objects, preserve arrays in order and serialise using compact `JSON.stringify`. Standard JavaScript enumeration places integer index keys first in numeric order. Do not sort rows or normalise strings.

1. For `identity`, omit the top-level `format`, `formatVersion`, `kind`, `identity`, `checksum`, `time` and `processing` fields. Hash the rest, including Row Muster and DuckDB versions, input fingerprints, configuration, decisions with their timestamps, checks, counts and outcome.
2. For `checksum`, omit only the top-level `checksum`. Hash the whole remaining document, including the identity, completion time and any processing metrics. Changing whitespace or object key order does not change these digests.
3. For each input file, hash consecutive 4 MiB blocks with SHA-256, concatenate the **binary** digests in order, then hash that byte sequence with SHA-256. This produces `sha256Of4MiBBlockDigests`. The ZIP checksum instead covers the complete archive bytes in one pass.

Pair inputs start with source and destination, then the optional crosswalk and bound related exports in rule order. A check's `referenceInput` is one-based. Lineage inputs follow the anchor and member order, with each link file immediately after its member. Retain the same inventory and its decision history when repeating a run.

**Check rerun** requires the exact supported format, kind, producer and engine versions. It recomputes both digests and compares the stable contents against a completed local run. Neither a checksum nor a claimed outcome is accepted as proof by itself. An unsupported or inconsistent file cannot supply executable rules, replace a project, change an inventory result or clear a finding. Reports from releases before 1.0 lack this contract. Retain those reports and establish a new baseline by rerunning their projects.

Reproducing the evidence establishes agreement within the selected scope. It cannot establish who produced a file, the correctness of a shared mapping assumption, the completeness of an extract or the absence of issues in ignored columns. A failure, warning or incomplete result retains its meaning. See the [walkthrough](user-guide.md#check-a-rerun) and [limits](user-guide.md#operating-limits).

## Schema interchange

[Catalogue adapters](../src/catalogue.ts) read column rows from CSV and JSON. The [DDL reader](../src/ddl.ts) tokenises a restricted grammar locally, folds bare identifiers by dialect and preserves quoted identifiers. It discards comments and default values. It never sends imported statements to DuckDB. It reports syntax errors with the line and column of the unexpected token. The workspace validates all resulting tables together with the existing inventory before committing the import.

The [schema document](../src/schema.ts) is UTF-8 JSON with `format` set to `row-muster/schema/1`. The document describes one side. The receiver selects which side to populate. The entire document is limited to 32 MiB. Future versions and unknown native fields fail validation. The project can still read older tables without the optional `metadata` and column `quoted` fields. Keep the original project to reopen it in earlier releases.

| Field | Contract |
| --- | --- |
| `producer` | Application `name` and `version` of the writer. Re-export records the current writer. |
| `objects[]` | Unique qualified `name`, `kind` (TABLE or VIEW), estimated `rows` or null, `origin`, `dialect`, `catalogue`, `schema`, local `object`, original SQL name `spelling`, `synonyms`, `warnings` and `keys`. Empty strings represent unavailable name components. Exports sort by qualified name using JavaScript string order. |
| `columns[]` | Owning `table`, exact `name`, `quoted` flag, `type`, `normalisedType` and the column catalogue's `key`, `constraint` and `reference` text. Order within each table is binding order. Each object requires 1–256 distinct column names. |
| `keys[]` | Optional name represented by an empty string when unnamed, `kind` (PRIMARY, UNIQUE or FOREIGN), ordered `columns`, `target`, ordered `references` and `evidence`. A foreign key pairs each local column with one referenced column by position. Other keys use an empty target and empty reference list. |

The normalised type uses uppercase, collapsed whitespace and common aliases such as INT to INTEGER, NUMERIC to DECIMAL and CHARACTER VARYING to VARCHAR. The reader checks it against the supplied type. This label does not perform a data conversion. [Metadata validation](../src/metadata.ts) checks key membership and uniqueness. Missing foreign targets produce dependency warnings so catalogues can be loaded in parts. Inferred relationships require explicit confirmation and stay distinct from declared constraints.

The same JSON is readable by [SQL Cartographer's catalogue reader](https://github.com/ikelaiah/sql-cartographer/blob/main/src/catalogue.ts) through its object and column fields. Its catalogue lookup normalises names, so review collisions involving quoted or case-sensitive names. A minimal unversioned input for Row Muster is shown below.

```json
{
  "objects": [{ "name": "SCHOOL.CAMPUS", "kind": "TABLE", "synonyms": ["SITES"] }],
  "columns": [{ "table": "SCHOOL.CAMPUS", "name": "ID" }]
}
```

The common subset carries names, table or view kinds, synonyms and column membership. Only the native document retains all Row Muster metadata. Neither application needs the other installed.

## Comparison pipeline

1. [The engine](../src/engine.ts) validates a copy of the project and checks input headers. It computes each fingerprint as SHA-256 over the concatenated binary SHA-256 digests of consecutive 4 MiB blocks. This differs from the ordinary whole-file SHA-256 used for release downloads.
2. [File binding](../src/data.ts) reads CSV fields as text and projects supported Parquet scalars to text inside DuckDB. The engine registers only internal file names and uses positional column aliases. Original headings stay out of SQL. [The SQL plan](../src/plan.ts) retains raw values alongside mapped values. Typed conversions use explicit formats, and money uses fixed-point decimals. Source exclusions retain a flag for accounting.
3. [Crosswalk validation](../src/crosswalk.ts) checks both directions before pairing rows. Separate groups keep ambiguous or untranslated keys from accidentally matching a destination with the same text.
4. [Profiling](../src/profiling.ts) builds one histogram at a time before exclusions. [Business checks](../src/rules.ts) use validated rule types and original fields. Literal comparisons use bound parameters. No imported rule can supply a script or SQL expression. Group totals and relationship checks include groups that appear on only one side.
5. The engine partitions key groups by hash. Exact key equality determines membership. Repeated source keys and conflicting destination copies remain unresolved. Identical extra destination copies are counted separately. For each export the sum of row dispositions must equal its input count or the result is withheld.
6. [Exports](../src/export.ts) separate aggregate reports from row-level CSV evidence. The UI pages keys, counts, status and field mismatch flags. It fetches complete records on inspection. A blocking rule failure can fail a run with no reconciliation exceptions.

## Large export processing

[Storage selection](../src/processing.ts) is session-only. Automatic mode rescans the selected files when their combined size reaches 128 MiB or the mapped Parquet columns represent at least eight million cells. Otherwise it stages projected rows in DuckDB temporary tables. These thresholds guide execution and do not predict peak memory. File-backed views reuse the same SQL expressions for rescanning, including in drill-down and history capture.

Staging stores one column per distinct SQL expression. A temporary view restores the positional names used by profiles, rules, transformations and inspection. For an unchanged text field the group comparison uses the raw value directly. The exception ledger omits its duplicate expected value and reconstructs that alias when streaming downloads and history. Rescan mode keeps the file-backed projections.

For each comparison, the larger physical row count determines the number of partitions. The default target is 125,000 rows per side for staged data and 250,000 for rescans. Above 12 mapped fields, scale the target by 12 divided by the field count. Users can override it. Hash the exact mapped key tuple and, when present, the crosswalk lane. Both sides use the same divisor. Group rows before joining to avoid multiplying copies. Discard matched intermediates after each partition. A single key can exceed the target. The report records the largest key and actual partition size on either side.

The report samples DuckDB memory before the partition loop, after each partition join and after accounting. Samples omit transient peaks, other browser allocations and JavaScript. Profiling, rules, crosswalk preparation and split or merge checks retain their own whole-dataset operations. They can still exhaust memory. Rescans require the original file handles to remain readable.

### Storage benchmark

During v0.7.0 development, [fixture 1](../tests/storage-benchmark.mjs) generated one million records per side. Each had a zero-padded text key, a two-place decimal and ten low-cardinality integers. No random seed was needed. The reversed destination replaced key 1 with an extra copy of 2 and added one cent to every thousandth key. Both ledgers balanced on all five trials. Expected and observed results were 998,999 matches, 1,000 mismatches, one missing key, one excess copy and no unresolved records. The Parquet inputs were 5,502,897 and 5,505,529 bytes. No optional profiling or business rules were enabled.

Measurements used headless Edge 159.0.4402.78, single-threaded DuckDB-Wasm 1.4.3, Windows build 26300, an Intel Core i7-11800H and 15.7 GiB RAM. Timing starts at **Compare exports** and includes fingerprinting through the first results page. File selection and schema discovery precede timing. Each mode used a fresh browser and each comparison used a fresh worker.

| Mode | Partitions | First / repeat (s) | Median / worst (s) | Highest sampled DuckDB (MiB) | Highest summed browser working set per trial (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Staged | 8 | 52.9 / 50.8 | 51.9 / 52.9 | 576.4 | 1,351 / 1,413 |
| Rescan | 8 | 125.0 / 137.3 | 131.1 / 137.3 | 96.8 | 1,070 / 1,174 |
| Rescan | 4 | 85.3 / — | 85.3 / 85.3 | 144.0 | 1,284 |

These are observations from one machine. The four-partition trial traded a larger join for fewer file scans. This informed the higher automatic target for rescans. Eight-partition trials used the development build before the version label changed. The four-partition trial overlapped other local checks. The working-set sums sample existing browser processes and can double-count shared pages. They include the browser baseline. Neither memory column measures every allocation. See [benchmark instructions](../CONTRIBUTING.md#verification) to repeat the experiment.

### Release benchmarks

#### v1.4.0 on Linux

The [release workloads](../CONTRIBUTING.md#verification) ran serially on Linux 6.18.64 with headless Chromium 156.0.8078.79 and DuckDB-Wasm 1.4.3 on an AMD EPYC 9V74 host with a four-CPU quota and 32 GiB memory limit. These are development measurements on this machine. Repeats can reuse a reset worker. Pair timings cover the comparison click through the first page, after file selection and schema discovery.

| Parquet rows per side | Fields | Mode | Trials in order (s) | Median (s) | Target (s) | Highest sampled DuckDB (MiB) |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 10,000 | 10 | Staged | 2.042 / 1.440 / 1.524 | 1.524 | < 3 | 16.6 |
| 100,000 | 12 | Staged | 5.517 / 4.588 | 5.053 | < 15 | 60.5 |
| 100,000 | 12 | Rescan | 7.119 / 6.510 | 6.815 | — | 33.6 |
| 1,000,000 | 12 | Rescan | 97.247 | 97.247 | < 120 | 118.4 |
| 1,000,000 | 12 | Rescan with group totals | 84.511 | 84.511 | < 180 | 118.5 |

All ledgers balanced. Both million-row trials found the expected 1,002 exception groups, and the grouped check flagged three of four totals. Single trials cannot establish the relative cost of adding a rule. Filtering took 53–132 ms. The longest animation frame gap was 330 ms during the million-row rescan, a potential visible pause. Cancellation took 19–106 ms. DuckDB samples omit transient peaks and browser overhead. The four-column reverse-order CSV fixture matched every row and reported 6.231 seconds for 100,000 rows per side and 20.758 seconds for one million.

The [batch benchmark](../tests/readiness.mjs) first opens readiness for an 800-table inventory, including the first page of 50 sources. It then compares 100 distinct pairs with one synthetic CSV record per side, saves evidence, reloads, rebinds and verifies the same 100 pairs. This measures queue overhead and isolation. Larger datasets and optional checks need separate capacity testing.

| Batch benchmark | First trial | Repeat trial | Target |
| --- | ---: | ---: | ---: |
| 800 tables to readiness | 327 ms | 208 ms | < 1 s |
| First 100-pair comparison | 36.773 s | 41.910 s | — |
| 100-pair comparison after reload | 36.966 s | 34.939 s | — |
| Open 100-pair evidence | 138 ms | 102 ms | < 2 s |

Both trials reproduced every pair. The browser test observed at most one active worker and none remaining after the final reload. Worker counts do not measure browser heap usage. The separate inventory test displayed the first 50 tables of an 800-table, 20,000-column catalogue in 747 ms against a five-second target. The fictional [SIS rehearsals](user-guide.md#try-an-edumate-to-veracross-migration) cover changed keys, rule failures and a regression in the browser suite.

#### v1.3.0 on Linux

The [release workloads](../CONTRIBUTING.md#verification) use the deterministic Parquet fixture above. The 10-field case omits two low-cardinality integers. Measurements used headless Chromium 156.0.8078.79, single-threaded DuckDB-Wasm 1.4.3 and Linux 6.18.64 on an AMD EPYC 9V74 host with a four-CPU quota and a 32 GiB memory limit. The baseline used the v1.2.0 production build on the same machine.

Each workload starts in a new browser. Timing begins at **Compare exports** and includes fingerprinting, comparison and rendering the first page. File selection and schema discovery happen first. In v1.3.0 even the first comparison can reuse the worker that inspected the Parquet files. Repeats run in the same tab. Memory figures show the highest DuckDB allocation sampled during comparison. Linux runs did not measure total browser memory or transient peaks.

| Rows per side | Fields | Storage | v1.2.0 median (s) | v1.3.0 trials in order (s) | Target (s) | Sampled MiB, v1.2.0 → v1.3.0 |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 10,000 | 10 | Staged | 7.177 | 2.557 / 2.053 / 1.531 | < 3 | 24.0 → 16.6 |
| 100,000 | 12 | Staged | 11.783 | 6.072 / 4.974 | < 15 | 87.0 → 60.5 |
| 1,000,000 | 12 | Rescan | 113.843 | 90.383 | < 120 | 144.0 → 118.4 |
| 1,000,000 | 12 | Rescan with group totals | — | 105.413 | < 180 | — → 118.5 |

All three 10,000-row comparisons finished within three seconds. The staged medians were 2.053 seconds at 10,000 rows and 5.523 seconds at 100,000. In an earlier development run these medians were 1.490 and 6.276 seconds. Scheduling and worker startup can affect the timing, so use representative data on the intended machine.

The baseline used the same number of trials for each pair workload. Its 10,000-row times were 7.177, 7.788 and 6.693 seconds. Its 100,000-row times were 11.701 and 11.865 seconds. Each million-row case used four partitions. Single trials give little evidence about relative speed. For example, an earlier development run without group totals took 110.379 seconds with the same 118.4 MiB sample. The two million-row comparisons each returned 998,999 matches, 1,000 mismatches, one missing key and one excess copy. Three of four group totals failed as expected.

Across the four workloads, filtering to **Mismatch** took 66–141 ms. The largest gap between animation frames was 193 ms during the grouped comparison. Each workload ended with a separate cancellation test. The UI reported cancellation in 16–62 ms. Browser memory can take longer to return to the operating system.

A separate storage comparison used the same 100,000-row inputs twice per mode. Staging took a median 7.210 seconds with 60.5 MiB sampled. Rescanning reduced that sample to 33.6 MiB and took 8.427 seconds. This illustrates why **Automatic** favours staging for smaller inputs and why rescanning can help on a memory-constrained machine.

The [CSV benchmark](../tests/browser.mjs) uses four columns, reverse ordering and no planted exceptions. All rows matched. The app reported 7.700 seconds for 100,000 rows per side and 21.297 seconds for one million. These times use the app's own timer and a different workload.

The [inventory test](../tests/inventory.mjs) imported a Db2 CSV with 800 tables and 20,000 columns. It took 638 ms from file selection to the count and first 50 tables appearing, within the five-second target. The test also checked the saved column counts.

#### v0.9.0 on Windows

The v0.9.0 tests used the same Windows machine, browser, DuckDB version and deterministic Parquet fixture described above. The 10-field variant drops two low-cardinality integers. Use two repetitions for the 10,000-row case when following the [reproduction commands](../CONTRIBUTING.md#verification) for this older release. These measurements describe individual trials. They do not establish supported size limits or a timing guarantee.

| Rows per side | Fields | Storage | First / repeat (s) | Target (s) | Filtered page (ms) | Longest frame gap (ms) | Cancel (ms) |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 10 | Staged | 4.476 / 4.947 | < 3 | 67 / 68 | 34 / 28 | 9 |
| 100,000 | 12 | Staged | 7.999 / 8.052 | < 15 | 92 / 69 | 38 / 38 | 9 |
| 1,000,000 | 12 | Rescan | 72.808 / — | < 120 | 103 | 339 | 10 |
| 1,000,000 | 12 | Rescan with group totals | 77.839 / — | < 180 | 77 | 35 | 9 |

All runs balanced both ledgers and returned the planted discrepancies. The smallest fixture missed the three-second target on both trials. Both million-row runs returned 998,999 matches, 1,000 mismatches, one missing key and one excess copy. With the additional zero-tolerance decimal check, three of four group totals failed as expected. Grouping by key modulo four separates the one-cent changes, the missing key and the extra copy into different groups.

The two million-row trials used four partitions each. The highest sampled DuckDB allocations were 144.0 MiB without the group check and 144.1 MiB with it. The summed browser working sets rose from 622.6 to 1,192.4 MiB and from 629.0 to 1,261.4 MiB respectively, subject to the sampling limits above.

In a separate [inventory test](../tests/inventory.mjs), importing a synthetic Db2 CSV with 800 tables and 25 columns each took 362 ms against a five-second target. Timing started when Playwright supplied the file and ended after the count and first 50 tables appeared. The test verified the column count for every table in the saved project.

Filtering time runs from selecting **Mismatch** to the updated group count and first page. The smallest case had ten mismatches. The other pages each displayed 100 groups. The frame gap measures the largest interval between animation callbacks during comparison, including test and browser scheduling delays. The 339 ms gap indicates a possible visible pause. Each workload ended with a separate cancellation test from the first source read to the cancelled status. This measures UI recovery, not the time for the operating system to reclaim memory.

## Split and merge accounting

An optional `lineage` array in a migration project stores named plans. [Inventory validation](../src/inventory.ts) checks table membership, compatible scope decisions, key shapes, per-table link limits and configured checks. [The editor](../src/lineage-editor.ts) retains related file bindings only in the session. Changing a participating export or decision invalidates results for every source in that plan.

[The lineage engine](../src/lineage.ts) uses the same in-memory worker configuration and fingerprinting as quick comparisons. Each row carries its table number, input ordinal, exact quoted key tuple, anchor key and selected values. The ordinal locates evidence and never establishes a relationship. Link CSVs are validated against table-specific identity counts before joining. A member with multiple candidate parents cannot multiply the input or be assigned by row order.

One group contains one anchor and the contributing rows from each member table. Group checks use the declared cardinality bounds, a common exact value and an optional decimal sum across all members. Partial source exclusions are accounted for separately. The engine checks the physical input and output counts for each table before returning results. [The investigator](../src/lineage-results.ts) pages data rows and link entries together while keeping their counts separate. The evidence CSV carries the full selected detail. Summary reports omit record values.

## Rehearsal history

[Capture](../src/capture.ts) reads completed results only when requested. It groups evidence by check, exact key tuple and finding category, including the affected field for mismatches. It sorts repeated observations without removing copies. Rule failures use within-run ordinals to recover the original key. Group and relationship checks use their group or pair identities. Renaming a rule changes its identity, so rule names must be unique within a recorded comparison.

[History](../src/history.ts) keeps one chronological series per `row-muster-run/1` document. Each snapshot contains version, engine, time, input fingerprints, outcome, check signatures, finding evidence and positive pass or exclusion evidence for previously observed keys. SHA-256 signatures cover the relevant configuration with object keys sorted. Input fingerprints can differ between rehearsals. Changes to the comparison mapping, rule definition or lineage plan prevent the corresponding checks from silently clearing earlier findings.

Pass evidence is collected against known findings when the run is recorded. Open the earlier history before appending a run. Independent histories cannot be merged from exception lists alone. Absent records, skipped checks and incomplete coverage cannot demonstrate resolution. Decisions reference an observed finding and run, outside the snapshot. They never modify the result.

The UI validates the complete history structure, chronological order, references and checksum before replacing the session. The checksum is SHA-256 of the UTF-8 JSON serialization of the book. It provides no authentication. History is memory-only until downloaded. The project formats are unchanged.

## Resource limits and privacy

The worker uses an in-memory database with a 1,200 MB DuckDB memory limit, a disabled temporary directory and extension autoloading disabled. Browser, UI and WebAssembly allocations add overhead. Batching limits intermediate comparisons, while staged data, high-cardinality histograms and large failure sets still require memory. CSV downloads also need room for the resulting Blob.

Cancellation terminates the worker. A [job wait](../src/jobs.ts) also stops awaiting a pending query when its worker terminates. A pair comparison publishes its inventory state after the initial evidence and crosswalk requests and the final cancellation check. Completed interactive comparisons retain their worker for inspection. Previews and profile-only runs terminate their worker on completion.

[Worker management](../src/data.ts) keeps at most one idle worker for 30 seconds after a successful Parquet schema read or an eligible comparison closes. Before reuse it closes the connection, drops registered files and resets DuckDB. Each new connection opens an in-memory database and reapplies the session settings. Every comparison still fingerprints and reads the selected files. Closing the page clears the idle worker.

WebAssembly memory can stay allocated after a reset. The [pair engine](../src/engine.ts) limits reuse to jobs with at most 100,000 rows per side, 8 MiB of combined input and 64 MiB of sampled DuckDB allocations. Business rules, advanced profiles and crosswalks disable reuse after a comparison. Errors, cancellations, failed resets and reads still in progress at close retire the worker. Closed results reject further queries. Lineage runs use a dedicated worker.

[Download review](../src/report.ts) resets its choice on every opening. Summary HTML is built from selected totals and fixed labels. This keeps project definitions, user-entered notes and record values outside the summary renderer. The paired result, lineage and rehearsal views each select their own counts. The separate detailed formats retain their existing evidence. Exports are unencrypted and remain on disk after session clearing.

The app does not persist a session across reloads. The privacy suite rejects unexpected network destinations, checks for synthetic private markers in requests and console output and inspects browser storage in a fresh context. Local downloads, browser caches and the host's ordinary web requests have separate lifetimes. Keyboard tests and automated accessibility scans cover representative views. They do not establish WCAG conformance.

## Build and deployment

[The build helper](../scripts/parquet.mjs) checks a cached DuckDB v1.4.3 `wasm_mvp` Parquet extension against its pinned SHA-256 digest. If absent, it downloads it from the official DuckDB extension repository. To build offline with dependencies already installed, prepopulate `public/extensions/v1.4.3/wasm_mvp/parquet.duckdb_extension.wasm`. Update the version, platform and checksum together when upgrading DuckDB. The worker loads this signed extension explicitly from the same site only for Parquet inputs. Keep the complete directory layout when hosting the static build.

`npm run build` type-checks, bundles the site and adds licence texts. [CI and Pages](../.github/workflows/ci.yml) installs locked dependencies and runs the browser suite in Chromium on Ubuntu. Pull requests receive read-only repository access. Only successful runs on `main` can pass their static artifact to the deployment job, which has Pages and identity-token permissions.

The [tag workflow](../.github/workflows/release.yml) checks the package version and main ancestry, runs the full suite and [packages the tested site](../scripts/package-release.sh). Only the publishing job gets repository contents write access. It checks the artifact digest, ZIP checksum and release tag commit before creating a release, then downloads both assets and verifies them. [Scheduled benchmarks](../.github/workflows/benchmarks.yml) run separately and warn about timing targets while keeping correctness assertions mandatory.

GitHub Pages serves the current verified main build. A tagged release provides a fixed ZIP and a separate whole-file SHA-256 checksum. To restore a previous site, revert the affected changes through normal review and let CI deploy the resulting commit. Existing release tags stay intact.
