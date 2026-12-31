# Row Muster

**Account for every row.** Compare CSV and Parquet exports before and after a migration, investigate differences and check whether the migrated data still meets your business rules.

[Open Row Muster](https://ikelaiah.github.io/row-muster/) · [Latest public release](https://github.com/ikelaiah/row-muster/releases/latest) · [User guide](docs/user-guide.md) · [Architecture](docs/architecture.md) · [Changelog](CHANGELOG.md)

## Two exports. 10,000 rows each. What went wrong?

Open **Quick compare** and select **Run school demo**. Both exports have the same row count, yet 12 students are missing. Twelve extra copies hide the discrepancy. Another 41 birth dates have the day and month reversed.

Choose **Mismatch** under **Investigate**, then **Inspect** student `0000025`. The source value `04/05/2012` means 4 May. The destination says 5 April.

![Reconciliation totals for two 10,000-row exports and the first birth date mismatches](docs/images/reconciliation.png)

## What you can check

| Question | Where to start |
| --- | --- |
| Can I plan a migration before the exports arrive? | **Import schema** reads Db2 and INFORMATION_SCHEMA catalogues, selected SQL DDL and schema JSON. |
| Which tables are in scope, and who agreed to exclusions? | **Migration inventory** records decisions, owners, reasons and dependencies. |
| Which tables still need attention? | [Migration readiness](docs/user-guide.md#review-migration-readiness) shows coverage, rule failures and outstanding work across all source tables. |
| Can I run several comparisons together? | [Batch reconciliation](docs/user-guide.md#run-a-batch) checks readiness, runs approved pairs in sequence and summarises the results. |
| Did one invoice become the right tuition and fee entries? | **Record lineage** traces splits and merges, checks relationships and reconciles group totals. |
| Did a field get renamed, reformatted or assigned a new ID? | **Map fields** previews transformations and validates identifier crosswalks, including composite keys. |
| Are zeros disappearing or amounts losing precision? | **Advanced profiling** compares column distributions and highlights risks to investigate. |
| Does every active student have a valid enrolment? | **Business rules** checks each applicable record against a related export. |
| Which records explain the difference? | **Investigate** shows source, expected and destination values. Export the exceptions for follow-up. |
| Which problems came back after a fix? | **Run history** compares rehearsals, tracks changed evidence and records review decisions. |
| Can another reviewer reproduce this result? | **Check rerun** compares an earlier JSON result with a fresh pair or lineage run. |

**Try rules demo** compares identical student files. The records match, but one student lacks a valid enrolment. The rules panel shows the evidence separately from the row counts.

![Business rule results with a missing enrolment, a balance warning and matching campus totals](docs/images/rules.png)

## Reconcile several tables

In **Migration inventory**, use **Add exports** on each side to match CSV or Parquet files by table name. Set scope, assign a destination and review the mapping for each pair. Open **Batch reconciliation**, check the pairs you approve and choose **Run all approved comparisons**. Each comparison runs locally. If one export is unreadable, the remaining pairs still run.

**Download summary** offers aggregate totals or a report with table names. [Run a batch](docs/user-guide.md#run-a-batch) explains how to fix blocked pairs, retry unfinished work and investigate individual results.

## Review a school migration

In **Migration inventory**, expand **Try an Edumate → Veracross rehearsal**. Load the fictional migration and run the five approved pairs. Choose **Review readiness** and save the batch. Repeat with the second set of exports. The overall exception count falls from three to one, but one enrolment has gone missing. Filter to **Regression** to find it.

The example uses invented exports for students, guardians, relationships, enrolments and balances. It runs locally without a vendor connection. **Ready for review** only covers the source inventory and configured checks. The school must separately confirm permissions, business workflows and extract completeness.

[Walk through the three rehearsals](docs/user-guide.md#try-an-edumate-to-veracross-migration) · [Verify a batch rerun](docs/user-guide.md#save-and-verify-a-batch) · [Compare two saved batches](docs/user-guide.md#compare-rehearsals-across-tables)

## Reproduce a result

Save the project and **JSON results**, then retain the original exports and the same Row Muster release. Reopen the project, bind the same files and run the approved checks again. Choose **Check rerun** and select the earlier results file. Row Muster checks the input fingerprints, configuration, versions and reported outcomes. A reproduced exception still needs investigation.

[Try the four-record example](docs/user-guide.md#check-a-rerun) · [File compatibility](docs/architecture.md#file-contracts) · [JSON Schema](public/row-muster-1.0.0.schema.json) · [Operating limits](docs/user-guide.md#operating-limits)

## Share a schema

In **Migration inventory**, choose **Source** or **Destination**, then **Import schema**. For SQL files, choose **Db2 SQL** or **PostgreSQL** first. Inspect the keys and warnings in **Details**. Choose **Export schema** to share all tables and views on that side without including data rows, decisions or mappings.

[Supported catalogues and SQL example](docs/user-guide.md#import-and-share-schemas) · [Schema format and SQL Cartographer compatibility](docs/architecture.md#schema-interchange)

## Trace a split or merge

Choose **Migration inventory → Load lineage demo**. Approve the invoice plan and select **Reconcile lineage**. Trace invoice `002`. Its two parts add up to the original 90.00, but one fee is assigned to the wrong student. Switch plans to see five payments combine into two receipts.

![A split invoice with equal totals and a fee assigned to another student](docs/images/lineage.png)

[Configure record lineage](docs/user-guide.md#trace-a-split-or-merge)

## Compare migration rehearsals

Choose **Run history → Try four rehearsals**. The first two runs each have four findings. Student `003` is back, student `004` is now missing and the campus error for `002` has changed. Choose **Review** to follow the evidence. In rehearsal 03 the enrolment file is missing. The outstanding check stays unassessed until rehearsal 04 supplies evidence.

![Comparison of two school rehearsals showing new, recurring, changed and resolved findings](docs/images/history.png)

[Record and compare your own rehearsals](docs/user-guide.md#compare-rehearsals)

## Compare larger exports

Choose CSV, flat Parquet or one of each. Expand **Processing options** to see the input size and working storage. Keep projected rows in memory for repeated checks or rescan the selected files to reduce staging memory. Each partition keeps all copies of a business key together. The detailed report shows the largest key group and the largest partition so you can see when repeated keys affected the workload.

Version 1.3.0 stores repeated mapped values once and loads record details when you choose **Inspect**. In a Linux benchmark with 100,000 Parquet rows per side, median comparison time fell from 11.78 to 5.52 seconds and the highest sampled DuckDB allocation fell from 87.0 to 60.5 MiB. Browser memory and timings vary with the files and machine.

[Supported types and processing controls](docs/user-guide.md#work-with-parquet-and-larger-exports) · [Measured performance](docs/architecture.md#release-benchmarks) · [Storage trade-offs](docs/architecture.md#storage-benchmark)

## Run a local copy

Download the static ZIP from [Releases](https://github.com/ikelaiah/row-muster/releases), extract it and serve the directory containing `index.html`. For example, with Python 3 installed, run the following command from that directory.

```sh
python -m http.server 8080 --bind 127.0.0.1
```

Open [localhost:8080](http://localhost:8080/) in a current desktop Chromium browser. Use localhost or HTTPS so workers and file fingerprints work. All application assets, including DuckDB-Wasm and its Parquet extension, are in the ZIP. Keep the extracted subdirectories intact.

## Data handling and limits

Select the [**Data privacy** shield](docs/user-guide.md#data-privacy) to review how Row Muster uses your files. It processes them in your browser without uploads, login, registration or analytics. The hosted site downloads application assets from GitHub Pages. For sensitive work, use a reviewed local build in an approved environment.

**HTML report** and **Printable report** start with **Download totals**. This choice omits names, record values, notes and fingerprints. Counts may still be sensitive. Select **Download details** when the recipient needs the configuration or evidence. Check the contents before sharing any download. Row Muster does not encrypt these files.

Save your project, batch results and rehearsal history separately before closing the tab. Projects contain definitions and settings. Rebind the exports when reopening them. History includes finding evidence and reviewer notes. [Choose what to share](docs/user-guide.md#read-and-retain-evidence) · [Keyboard navigation](docs/user-guide.md#keyboard-navigation)

Quick compare checks one table pair. Lineage plans check one-to-many splits and many-to-one merges using explicit keys, link limits and selected values. Many-to-many flows and chained transformations require separate verification. Working data and results must fit in browser memory. A successful comparison covers only the supplied data, configured mappings and checks.

## Build from source

Use Node.js 24 and npm. The first build downloads a version-pinned DuckDB extension and checks its SHA-256 digest. See [Build and deployment](docs/architecture.md#build-and-deployment) for offline preparation.

```sh
git clone https://github.com/ikelaiah/row-muster.git
cd row-muster
npm ci
npm run build
npm run preview
```

See [Contributing](CONTRIBUTING.md) for browser tests and [Architecture](docs/architecture.md) for the comparison model and deployment process.

## Licence

[MIT](LICENSE) © 2026 Iwan Kelaiah. The static build includes dependency licences in `THIRD-PARTY-NOTICES.txt`.
