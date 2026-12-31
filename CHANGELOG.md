# Changelog

## [1.4.0](https://github.com/ikelaiah/row-muster/releases/tag/v1.4.0) · Migration readiness and batch verification

- Review coverage for every source, including pending decisions, excluded tables and separate lineage work. Investigate discrepancies and export totals, printable details or CSV.
- Save [batch evidence](docs/user-guide.md#save-and-verify-a-batch), check a fresh rerun or compare two saved rehearsals. Imported files stay read-only.
- Try three [fictional Edumate to Veracross rehearsals](docs/user-guide.md#try-an-edumate-to-veracross-migration) covering student IDs, guardian links, enrolments and household balances.
- Add browser benchmarks for a 100-pair rerun, scheduled timing checks and automated ZIP and checksum publication for release tags.

The new `row-muster/batch/1` format has its own [JSON Schema](public/row-muster-batch-1.schema.json). Existing project, schema, history and pair or lineage result formats are unchanged. Use matching application and engine versions for exact rerun verification.

## [1.3.0](https://github.com/ikelaiah/row-muster/releases/tag/v1.3.0) · Faster comparisons and lower memory use

- Reuse a reset DuckDB worker briefly after Parquet inspection and small comparisons, including eligible pairs in a batch. Every comparison reads and fingerprints its own inputs.
- Store repeated mappings and unchanged text once in staged data. Load record values on demand in **Inspect** and retain full evidence in downloads and rehearsal history.
- Compare [timings and sampled DuckDB memory](docs/architecture.md#release-benchmarks) with v1.2.0 on the same synthetic Parquet exports.

Project, schema, history and result formats are unchanged. Reopen saved projects and bind the exports again. **Check rerun** requires matching application and engine versions. Use the original release to verify earlier results or save a new baseline with 1.3.0.

## [1.2.0](https://github.com/ikelaiah/row-muster/releases/tag/v1.2.0) · Batch reconciliation

- Review ready and blocked Direct and Transformed pairs in **Migration inventory → Batch reconciliation**. Approve individual pairs or all ready pairs and run them sequentially in the browser.
- Follow per-pair progress, cancel the current comparison or the queue, and retry unfinished work. A failed read leaves later pairs free to run.
- Download [session summaries](docs/user-guide.md#run-a-batch) with aggregate totals or opt in to named per-pair results. Run a pair individually for record evidence and JSON verification.

Project, schema, history and result formats are unchanged. Reopen projects and bind the exports again. **Check rerun** still requires matching application and engine versions. Use the original release to verify older results or establish a new baseline in 1.2.0.

## [1.1.0](https://github.com/ikelaiah/row-muster/releases/tag/v1.1.0) · Redesigned workspace and data privacy shield

- Choose or drop the original and migrated files side by side in **Quick compare**. Follow the three steps to select exports, map fields and reconcile records.
- Open the **Data privacy** shield to see how Row Muster uses files. It processes them locally in your browser without uploads, login, registration, analytics or training. The browser still requests app assets from the hosting site. Downloads are unencrypted.
- Use the redesigned navigation, file requirements and keyboard controls on wide and narrow screens. The [user guide](https://github.com/ikelaiah/row-muster/blob/v1.1.0/docs/user-guide.md#data-privacy) includes updated screenshots.

Open the [live app](https://ikelaiah.github.io/row-muster/) or verify **row-muster-1.1.0-static.zip** against the supplied SHA-256 checksum, extract it and [serve the complete folder locally](https://github.com/ikelaiah/row-muster/blob/v1.1.0/README.md#run-a-local-copy). For restricted data, use a reviewed copy in an approved environment.

Existing projects, schemas and histories remain readable. The JSON result format stays at 1.0.0. **Check rerun** requires the same application and engine versions. Use [v1.0.0](https://github.com/ikelaiah/row-muster/releases/tag/v1.0.0) to verify results made with that release, or run the comparison again in v1.1.0 to establish a new baseline.

## [1.0.0](https://github.com/ikelaiah/row-muster/releases/tag/v1.0.0) · Stable migration assurance

- Select **Check rerun** after a pair comparison, split or merge to compare it with earlier **JSON results**. Row Muster checks the input fingerprints, configuration, application and engine versions, ledgers and outcomes. Reproducing a failed or incomplete run preserves that outcome.
- Save versioned results with a stable run identity and an integrity checksum. A different execution time, memory sample or partition layout can still produce the same result.
- Validate exported projects, schema documents, histories and results against the published [JSON Schema](https://ikelaiah.github.io/row-muster/row-muster-1.0.0.schema.json). The static build includes a local copy.
- Follow the [four-record walkthrough](https://github.com/ikelaiah/row-muster/blob/v1.0.0/docs/user-guide.md#try-four-records) or run `npm run verify` from the source tree to check a complete save, reopen, rebind and rerun workflow against independently calculated counts and fingerprints.

Open the [live app](https://ikelaiah.github.io/row-muster/) or verify **row-muster-1.0.0-static.zip** against the supplied SHA-256 checksum, extract it and serve the complete folder on localhost or HTTPS.

Existing project, portable schema and history formats remain readable. JSON consumers must allow the additional result metadata. Earlier unversioned results remain useful for manual review. Create a new baseline in 1.0.0 to use **Check rerun**. Checksums cannot establish who supplied a file or whether the extracts were complete.

Review the [operating limits](https://github.com/ikelaiah/row-muster/blob/v1.0.0/docs/user-guide.md#operating-limits) before running large comparisons. The 10,000-row workload missed its three-second target in the previous Windows benchmarks.

## [0.9.0](https://github.com/ikelaiah/row-muster/releases/tag/v0.9.0) · Release hardening

- Choose **Download totals** for a printable summary without identifiers, field names, values, fingerprints or reviewer notes. Detailed HTML remains available. Sensitive results, evidence, registers and histories now ask for confirmation before download.
- Use **Skip to workspace**, named scrollable tables and keyboard focus on **Cancel** and the outcome. Cancel a transformation preview as well as a comparison, profile or lineage run.
- Fix cancellation while loading the first evidence page. Interrupted comparisons leave the inventory pair at **Not run**.
- Add browser checks for accessibility, export privacy, session clearing and recovery. Measure filtering, animation frame gaps and cancellation alongside comparison time and memory use.

Open the [live app](https://ikelaiah.github.io/row-muster/) or verify **row-muster-0.9.0-static.zip** against the supplied SHA-256 checksum, extract it and serve the complete folder on localhost or HTTPS.

Existing project, schema and history formats remain readable. Automated download workflows need to choose a report option or confirm a sensitive download. Downloads are unencrypted. See the [guide to sharing reports](https://github.com/ikelaiah/row-muster/blob/v0.9.0/docs/user-guide.md#read-and-retain-evidence).

In the [Windows and Edge benchmarks](https://github.com/ikelaiah/row-muster/blob/v0.9.0/docs/architecture.md#release-benchmarks), the million-row comparison took 72.8 seconds and the run with group totals took 77.8 seconds. The 10,000-row comparison missed its three-second target on both trials.

## [0.8.0](https://github.com/ikelaiah/row-muster/releases/tag/v0.8.0) · Schema interoperability

- Import Db2 and INFORMATION_SCHEMA column catalogues in database column order. Review types, nullability, keys and dependencies before binding exports.
- Read selected Db2 and PostgreSQL CREATE TABLE and ALTER TABLE statements locally. Unsupported syntax stops the entire import. SQL is never executed.
- Share one side of an inventory as versioned Row Muster schema JSON. Exchange table, view and column names with SQL Cartographer.
- Review inferred relationships in **Details**. Confirmation records a metadata decision. Run a separate data check to verify the relationship.

Open the [live app](https://ikelaiah.github.io/row-muster/) or extract **row-muster-0.8.0-static.zip** and serve the complete folder on localhost or HTTPS. The release includes a SHA-256 checksum. See the [schema guide](https://github.com/ikelaiah/row-muster/blob/v0.8.0/docs/user-guide.md#import-and-share-schemas) for supported formats and a sample SQL definition.

Existing projects remain readable. Older versions may reject projects saved with the new schema metadata. Retain the original project when upgrading.

## [0.7.0](https://github.com/ikelaiah/row-muster/releases/tag/v0.7.0) · Larger exports

- Compare flat Parquet and CSV files in any combination. Use Parquet in the inventory, crosswalks, related files and lineage checks.
- Choose automatic storage, stage mapped rows in memory or rescan files. Adjust the partition target for pair reconciliation and inspect key skew and sampled DuckDB memory in results.
- Reproduce the million-row storage comparison with `npm run benchmark:storage`. The static build includes a checksum-pinned Parquet reader.

Open the [live app](https://ikelaiah.github.io/row-muster/) or extract **row-muster-0.7.0-static.zip** and serve the complete folder on localhost or HTTPS. The release includes a SHA-256 checksum. See the [guide to larger exports](https://github.com/ikelaiah/row-muster/blob/v0.7.0/docs/user-guide.md#work-with-parquet-and-larger-exports) for supported Parquet types and processing options.

Existing projects remain readable. Rebind files each session. Profiles, business rules, lineage checks and large result sets can still exhaust browser memory.

## [0.6.0](https://github.com/ikelaiah/row-muster/releases/tag/v0.6.0) · Rehearsal history

- Record completed comparisons and lineage plans in a separate local history. Compare any earlier baseline with the selected rehearsal.
- Track new, recurring, changed, resolved, reintroduced, unassessed and out-of-scope findings. Inspect evidence, coverage and input fingerprints.
- Record reviewer decisions and export a CSV or printable HTML comparison. History and reports contain sensitive data.
- Try **Run history → Try four rehearsals** to see why a missing enrolment export keeps a finding open.

Open the [live app](https://ikelaiah.github.io/row-muster/) or extract **row-muster-0.6.0-static.zip** and serve it on localhost or HTTPS. The release includes a SHA-256 checksum. See the [rehearsal guide](https://github.com/ikelaiah/row-muster/blob/v0.6.0/docs/user-guide.md#compare-rehearsals) for setup and examples.

Existing projects remain compatible. Histories are limited to 32 MiB per series. Save history separately before closing the tab. Reviewer decisions are self-reported and leave verification results unchanged.

## [0.5.0](https://github.com/ikelaiah/row-muster/releases/tag/v0.5.0) · Record lineage

- Run split and merge plans in the migration inventory. Follow a record through one or more tables using composite keys, a link CSV or both.
- Check per-table link counts, exact values and decimal totals. Keep missing links, duplicate identities, conflicting evidence and unverified groups visible.
- Trace groups in either direction and export separate source and destination accounting, HTML or JSON summaries and detailed CSV evidence.
- Try the fictional invoice split and payment merge in **Migration inventory → Load lineage demo**.

Open the [live app](https://ikelaiah.github.io/row-muster/) or extract **row-muster-0.5.0-static.zip** and serve it on localhost or HTTPS. The release includes a SHA-256 checksum. See the [lineage walkthrough](https://github.com/ikelaiah/row-muster/blob/v0.5.0/docs/user-guide.md#trace-a-split-or-merge) for setup and examples.

The new optional lineage plans are saved in migration projects. Earlier projects remain readable. Keep a separate copy for older builds before adding a plan.

Lineage supports one-to-many splits and many-to-one merges. Many-to-many relationships and chained migrations still require separate verification.

## [0.4.0](https://github.com/ikelaiah/row-muster/releases/tag/v0.4.0) · First public release

Row Muster checks migration exports in the browser. Open the [live app](https://ikelaiah.github.io/row-muster/) and choose **Run school demo** to investigate a migration where equal row counts hide missing students.

### Included

- Reconcile CSV exports using exact or composite keys, inspect record evidence and export HTML, JSON and CSV findings.
- Catalogue source and destination tables, document scope decisions and save reusable projects.
- Map columns, preview transformations and validate identifier crosswalks before pairing records.
- Profile mapped or all columns for distinct values, frequencies, lengths, dates, precision and signs of data loss.
- Run ten declarative business checks with conditions, blocking failures, warnings and explicit coverage. Export every failed check separately from reconciliation exceptions.

### Using this release

Extract **row-muster-0.4.0-static.zip** and serve its contents on localhost or HTTPS. See the [user guide](https://github.com/ikelaiah/row-muster/blob/v0.4.0/docs/user-guide.md). The SHA-256 checksum is supplied alongside the ZIP.

Earlier development projects can be reopened. Rebind exports and any related files, then review the configuration and rerun the comparison. Save a separate copy before adding new rule settings if you still use an earlier build.

### Known limits

- CSV only for row data. The inventory also accepts JSON catalogues.
- Each comparison handles one table pair in memory. Split and consolidation plans require separate verification.
- Rules read original export values, including original identifiers. Profiling indicators require review.
- Closing the tab ends the session. Download any projects and evidence you want to retain.
