# Row Muster user guide

[Open the app](https://ikelaiah.github.io/row-muster/) · [Install a local copy](../README.md#run-a-local-copy)

## Start with a known result

Select **Run school demo**. The two exports each contain 10,000 synthetic records. In **Investigate**, filter by **Missing**, **Excess duplicate** and **Mismatch** in turn. Expect 12 missing keys, 12 extra copies and 41 mismatched dates. Inspect a key to see the original record number, raw values, expected values and transformation.

**Try crosswalk demo** shows how a key change can affect a comparison. **Try rules demo** shows a missing enrolment and a balance warning even though every student record matches. Each demo replaces the current quick comparison. Save work you want to keep first.

## Data privacy

Select the **Data privacy** shield in the header before choosing files. Row Muster requires no login or registration. It uses your files in this tab only for the work you request. It does not upload them or use them for analytics or training.

The browser downloads application assets from the hosting site, including the Parquet reader when needed. For restricted data, have IT review and [host a local copy](../README.md#run-a-local-copy). **Clear session** discards unsaved work. [Protect downloaded reports and projects](#read-and-retain-evidence) separately because they are unencrypted.

## Keyboard navigation

Press Tab after opening the app to reach **Skip to workspace**, then Enter to move to the navigation bar. Use Tab or Shift+Tab to move between controls. Use Enter on buttons and Space on checkboxes. Tables inside scrolling regions have their own tab stop. Use the arrow keys to scroll a focused region.

When a comparison starts, focus moves to **Cancel**. Press Enter to stop the job. After completion, focus moves to its outcome. Tab forward to the report actions or investigation tools. Each **Inspect** button identifies its group number. Press Escape to close evidence or dismiss a download review without saving anything.

## Compare your first pair

1. In **Quick compare**, use **Choose source** for the original export and **Choose destination** for the migrated export. You can also drop one file in each area. See **File requirements** for a reminder. You can mix CSV and Parquet. Use unique nonblank names and up to 256 columns. CSVs need comma-separated UTF-8 data and one header line. Both exports need data for a comparison. Preserve leading zeros when exporting identifiers.
2. Review the exact-name defaults and **Mapping suggestions**. Assign each destination column at most once. Use **Reuse source** to derive another output. Check every ignored column.
3. Select a stable, required text key. Tick several fields for a composite key such as campus and student number. Whitespace-only keys are invalid. Keep identifiers as text.
4. Choose transformations and select **Preview transformations**. This shows up to five source records before key translation. For a source date of `04/05/2012`, choose `DD/MM/YYYY` if the expected destination is `2012-05-04`. For a code map, enter one pair per line, such as `A=Active`. Decimal amounts support 16 whole digits and two decimal places. A tolerance of `0.01` accepts exactly one cent of difference.
5. Review **Empty fields**. By default an unquoted blank is null and `""` is empty text. Only mark optional fields nullable. For a documented exclusion, choose one raw source column, enter an exact value and record the reason.
6. Optionally configure a crosswalk, profiling or business rules below. Approve the configuration and select **Compare exports**. Changes to the comparison invalidate its results.

### Work with Parquet and larger exports

Select a flat, unencrypted `.parquet` or `.pq` file. Row Muster reads its schema and row count before comparison. The same formats work for inventory exports, crosswalks, related business-rule files and lineage links. For database definitions, see [Import and share schemas](#import-and-share-schemas).

- Use text for identifiers. DuckDB converts numeric, boolean, date and timezone-free time values to text before applying the mapping. A numeric identifier cannot recover zeros already lost during export. Use fixed-point decimals for money and **ISO date** for a native date. Choose text for timestamp comparisons that need an explicit timezone.
- Native nulls stay null. **Both are null** also treats empty text as null. Nested structures, repeated fields, binary data, unsupported logical types, names differing only in case and footers over 32 MiB are rejected. Flatten or convert those columns first.
- Expand **Processing options** before approving the mapping. **Automatic** keeps mapped rows in session memory for smaller comparisons. It rescans files when the pair reaches 128 MiB or the Parquet inputs contain at least eight million mapped cells. **Rescan selected files** can reduce memory use at the cost of repeated reads. Leave the originals accessible and unchanged through inspection and export.
- **Target rows per partition** controls how many keys are processed together. Automatic mode reduces the target for wide mappings. Choose fewer rows if a join runs out of memory. All copies of a key stay together, so a heavily repeated key can exceed the target. Inspect duplicate identifiers when the results flag skew.
- The reconciliation summary shows the largest partition and key group on either side. DuckDB memory samples exclude browser overhead and can miss short peaks. JSON results and the detailed HTML report include processing details. Settings apply to the session and reset on reload.

With staged storage, fields that share a source column and transformation can share one stored value. Choose **Inspect** for the original and expected values. Exception downloads and history still include the detailed evidence.

After reading Parquet headings or finishing a small comparison, Row Muster can keep one reset worker ready for up to 30 seconds. Each comparison reads and fingerprints the selected files again. **Clear session** reloads the app and discards the worker.

Partitions apply to pair reconciliation. Crosswalks, advanced profiles, business rules, lineage groups, large exception lists and downloads still need memory. Try fewer mapped fields or turn off optional profiling when investigating a memory limit. **Cancel** stops analysis and discards the partial result.

### When identifiers change

Enable **Translate keys with an identifier crosswalk** and choose a CSV or Parquet file with a unique source and destination tuple on each row. For example, the following crosswalk relates two legacy student numbers to new learner IDs.

```csv
legacy_id,learner_id
0007,L-203
0008,L-204
```

Select the source and destination columns for each key component. Inspect blank identifiers, repeated links, conflicting destinations, reused identifiers, excluded records and unknown endpoints. A missing or ambiguous translation cannot establish a match. Resolve the source of the ambiguity and rerun.

### Profile before approval

Select **Mapped columns** or **All columns**, then **Profile now**. This step can run before choosing a key. Profiles include excluded records. Expand a column for its range and five most frequent non-null values. Compare nulls with empty strings and review warnings about dates, text lengths, leading zeros, encoding and decimal precision.

A shorter destination maximum can indicate truncation or a deliberate change of scope. Check the affected records before drawing conclusions. Basic counts are the default because exact profiles cost time and memory.

### Business rules

Add up to 50 named rules per comparison. Each rule reads original export values, before transformations and key translation. Ordinary source checks skip excluded records. Configure **Apply when** for an exact field condition where available. Use the original identifier on each side when designing related checks.

| Rule | What it checks |
| --- | --- |
| Required | A value is present and contains non-space text. |
| Allowed values | A value belongs to an exact CSV list, such as `Active,Leave`. |
| Unique | A nonblank value occurs once among applicable records. Every duplicate occurrence fails. |
| Numeric range | A decimal lies within inclusive limits. |
| Date order | Both ISO dates are valid and the start is no later than the end. |
| Reference exists | A key matches at least one related row, with an optional exact filter. |
| Cardinality | The number of matching related rows falls between the specified inclusive bounds. |
| Preserved relationship | Each pair of raw identifiers occurs equally often in both exports. |
| Group totals | Both sides have the group, valid amounts and totals within the decimal tolerance. |
| Exclusion cutoff | Every excluded source record has a valid ISO date strictly before the cutoff. This checks an existing exclusion. |

For example, to require valid enrolment for active learners, choose **Reference exists**, select the destination learner ID and apply the rule when status equals `Active`. Bind an enrolment CSV. Enter its learner key header, the filter header `state` and the filter value `Valid`.

A blocking failure prevents a clean result. Warnings remain visible separately. If a required file is unbound or no records qualify, that rule is unevaluated. The counts belong to individual rules and can overlap. Expand **View examples** for up to five failures per rule.

## Manage a migration

![School migration inventory showing source and destination totals, scope decisions and table actions](images/inventory.png)

1. Select **Migration inventory**. Choose a side, then **Add exports** or **Import schema**. New tables from Parquet include column types and the file row count. When you have both definitions and data, import definitions first.
2. Under **Details**, review dependencies and bind the table export. Use **Scope** to record a decision, target, owner and reason. Partial scope uses an exact source exclusion. Use **Set scope** for a selection of tables.
3. **Direct** and **Transformed** decisions with a single target support comparison. Use **Map** or **Review**. For **Split** and **Consolidated** decisions use **Lineage**. Returning to the inventory retains valid mapping edits in the session.
4. **Export register** downloads the table register. **Save project** retains mapping definitions, views and decision history. You can also move a quick comparison into a new inventory with **Copy to inventory**.

### Run a batch

Use **Migration inventory → Batch reconciliation** to check several table pairs without opening each comparison in turn. To try the controls with fictional data, choose **Load school inventory** in an empty project. Its prepared STUDENT → learners pair should produce 65 exception groups across 10,000 rows on each side.

1. Choose **Source**, then **Add exports** and select multiple CSV or Parquet files. Repeat for **Destination**. Row Muster matches the exact filename without the extension to the table name on that side, including any schema prefix. For example, `SCHOOL.PUPIL.csv` matches `SCHOOL.PUPIL`. Use **Details** for a file with a different name. Check the column order before replacing an export.
2. Set each source to **In scope** or **Partial** with **Direct** or **Transformed** treatment and a single destination. Use **Map** or **Review** to check keys, transformations, ignored fields, exclusions and business rules. Bind any crosswalk or related files there. Return to the inventory to keep the mapping.
3. Open **Batch reconciliation**. It lists all sources with those scopes and treatments, even if filters hide them in the inventory. The selection for **Set scope** is independent. A **Blocked** row explains which target, mapping, key or file needs attention. Close the dialog to fix it. Use **Record lineage** separately for splits and merges.
4. Check each pair you approve, or choose **Approve all ready pairs** after reviewing every ready pair. Choose **Run all approved comparisons**. Approval lasts for this attempt only. Pairs run in inventory order with automatic storage and partition settings. The status shows the current pair and processing step.
5. Choose **Cancel current pair** to continue with the next pair, or **Cancel batch** to stop the queue. A file or engine error also leaves the other pairs free to run. Completed results remain available. A cancelled or errored pair has no totals, and pairs that never started keep their previous state.

**Retry and investigate.** Correct a bad export with **Add exports** or **Details**. Reopen the dialog and check just that pair. **Approve unfinished pairs** replaces the selection with ready pairs that have no current batch result, including new, cancelled and errored pairs. A completed comparison with exceptions, warnings or incomplete validation still has a result. Select it explicitly to run it again. A zero exception-group count alone does not establish a match. Business rules and crosswalk issues also affect status.

**Read the summary.** The dialog shows the latest batch result per pair in this session. A retry replaces the previous result. Row counts include completed pairs only. If two sources use the same destination, its rows count twice. The summary excludes other treatments and cannot establish that an entire migration passed. Rebinding an export, editing the mapping or scope, or starting an individual run clears the affected batch result.

**Download summary** opens the HTML download review. **Download totals** omits names and data values. **Download details** includes table names, statuses and per-pair counts. Keep both files private. For individual record evidence or pair JSON, open **Review** and run the individual comparison. For evidence across tables, choose **Review readiness**. Save the batch summary first. **Save project** omits approvals, files and batch outcomes.

### Review migration readiness

Open **Migration inventory → Migration readiness** or choose **Review readiness** after a batch. The live view uses the latest batch result for each source in this project, regardless of the inventory filters. It includes tables outside the batch queue. An individual comparison does not count as a completed batch pair.

| State | What to check next |
| --- | --- |
| Incomplete | Decide pending scope. Bind missing inputs, run unfinished pairs and review any checks that could not be evaluated. A project with no required sources is incomplete. Split, consolidated and planning-only sources need separate review and prevent an overall ready state. |
| Exceptions | Investigate row discrepancies, crosswalk issues and failed blocking rules. A failed business rule can coexist with zero row exceptions. |
| Needs review | Review rule warnings. |
| Ready for review | Every required source has a completed, matching batch result, and no pending scope or outstanding checks remain. Independently confirm the extracts, business processes and approvals. |

The first applicable state wins. Counts for the other problems stay visible. The coverage denominator includes all **In scope** and **Partial** sources. Out-of-scope and pending decisions appear separately. A completed pair with errors in its data counts towards coverage. A failed read or cancellation does not. Shared destinations can contribute rows more than once. A source excluded in full contributes no record totals.

Filter by status or change, search for a source or destination, and use **Previous** and **Next** for groups of 50. **Investigate** opens the current mapping, scope or lineage editor. Use table **Details** to bind a missing export. Save the batch before running an individual comparison, which clears that pair’s batch outcome. Changes to inputs, rules, mappings and scope also invalidate affected results.

#### Save and verify a batch

1. Give the migration project a distinct name. Save the project, original exports, crosswalks and related files separately.
2. In the current readiness view enter a rehearsal name and choose **Save batch results**. Review the download. Keep the `.rowmuster-batch.json` file private. It includes project, rehearsal and table names, counts, rule outcomes and fingerprints. It omits record values, literal rule settings, filenames and approval selections. Avoid personal details in names.
3. To repeat the comparison, reopen the same project in the same Row Muster release, bind the original files and run all required pairs again. In **Migration readiness**, choose **Open batch results** to select the earlier baseline. It opens read-only. **Verify batch rerun** compares it with the current session and never starts or approves work.
4. **Batch reproduced** means every required pair has matching evidence from a distinct execution and the scope agrees. An exception that reproduces still needs investigation. **Same run** means the completion timestamp and evidence are identical. Run the pair again. Check project and version mismatches, changed scope, mappings, rules, input bytes, outcomes and lost coverage in the table.

A saved file cannot restore working results. Invalid files leave the current view and previous baseline intact. **Clear saved views** forgets both comparison files. Replacing the project or reloading the page also clears them. Checksums detect accidental modification. They cannot authenticate a reviewer or prove that supplied files are complete.

#### Compare rehearsals across tables

Open an earlier file with **Open batch results**. Choose **Compare another file** for a second saved batch, or select **Current session** under **View** to compare with live outcomes. Use the same project name, source names, scope decisions and settings for comparable checks. Rehearsals can use changed exports. Changed inputs prevent exact reproduction.

- **Regression** means at least one count increased across exception groups, crosswalk issues, failed rules, warnings or failures within a rule. Increases take priority over improvements elsewhere in the same pair.
- **Resolved** means earlier discrepancies fell away and the pair now matches. **Improved** means a count fell with no increase, and some issues remain.
- **Same counts** does not establish that the same records failed. Use [Run history](#compare-rehearsals) for individual findings.
- **Newly covered**, **Lost coverage**, **Unassessed** and changed settings signal differences in what could be compared. Missing work cannot resolve an issue. Saved files alone cannot verify a local rerun.

**Printable report** defaults to totals without names or fingerprints. Detailed HTML and **Download CSV** include table names, coverage, checks and comparison details. Filters never restrict downloads. Printable reports and CSV files cannot be loaded as evidence.

### Try an Edumate to Veracross migration

This example uses invented columns and synthetic CSVs. It has no vendor connection. Confirm the actual export contracts, approved scope and data handling requirements with the school and migration team.

1. Save existing work. In **Migration inventory**, expand **Try an Edumate → Veracross rehearsal**. Select **1 · First import** and choose **Load fictional migration**.
2. In **Batch reconciliation**, inspect the five mappings and approve all five pairs. Run the batch. Choose **Review readiness**. Expect 10 rows per side, three exception groups and two failed blocking rules. Save batch results as Rehearsal 1.
3. Close the view and load **2 · Corrections and a regression**. Approve and run the five pairs. Save Rehearsal 2. Open the first file as the baseline and select **Current session**. Filter to **Regression**. One enrolment is missing even though the overall exception count fell from three to one.
4. Load and run **3 · Clean import**. All five pairs should match. Save the batch, rerun the five pairs and verify against the saved file.

![The second fictional rehearsal has three resolved pairs but flags a missing enrolment as a regression](images/readiness.png)

| Export pair | Example contract | First import |
| --- | --- | --- |
| STUDENT → learners | Translate student IDs with a crosswalk and convert day-first dates to ISO | A birth date has its day and month reversed |
| GUARDIAN → contacts | Compare the exported legacy guardian ID and surname | Matches |
| STUDENT_GUARDIAN → relationships | Match link IDs and check the multiplicity of student and guardian pairs | A student is linked to the wrong guardian |
| ENROLMENT → registrations | Match by student and school year | Matches initially, then loses a record in rehearsal 2 |
| BALANCE → accounts | Compare fixed-point invoice balances and totals by household with zero tolerance | A balance is one cent short |

The relationship and enrolment extracts already contain shared legacy identifiers. For real exports, prepare comparable keys on both sides and review unmatched or ambiguous translations independently. This exercise does not verify custody, pickup or communication permissions, attachments, accounting controls or SIS workflows. Test those separately with the responsible staff before cutover.

### Import and share schemas

Choose **Source** or **Destination**. Use **Import schema** for a UTF-8 file up to 32 MiB. Imports add objects to the selected side. A duplicate on that side, invalid metadata or unsupported SQL leaves the inventory unchanged. Importing a schema does not bind data files or run a comparison.

| Format | What to supply |
| --- | --- |
| Column catalogue | CSV or a JSON array with one row per column. Supply `table` and `column`. Optional fields include `schema`, `type`, `key`, `constraint`, `reference` (as `schema.table.column`) and `rows`. Use the sample under **Import formats and project storage**. |
| Db2 | Export `TABSCHEMA`, `TABNAME`, `COLNAME`, `TYPENAME`, `COLNO`, `NULLS`, `LENGTH`, `SCALE` and `KEYSEQ` from the column catalogue. A joined `CARD` supplies a row estimate. Leave unavailable values blank. |
| INFORMATION_SCHEMA | Export `TABLE_CATALOG`, `TABLE_SCHEMA`, `TABLE_NAME`, `COLUMN_NAME`, `DATA_TYPE`, `ORDINAL_POSITION` and `IS_NULLABLE`. Include character length, numeric precision and scale when available. A joined `TABLE_TYPE` distinguishes views. |
| SQL Cartographer | A JSON catalogue with `objects` and `columns`. Supply at least one column for each table or view. Workspaces, diagram layouts and impact reports use different formats. |
| Row Muster | A `.rowmuster-schema.json` file from **Export schema**. Use **Open project** for a saved migration instead. |

Db2 column numbers start at zero. Standard ordinal positions start at one. Supply a unique position for every column of a table or leave all positions blank to keep file order. Bind data files with those exact column names in that order. Unknown fields in column-row catalogues are ignored. A table counts as typed when every column has a type. The coverage line counts bound files separately from classified and matched sources.

#### Try a SQL definition

Save the following fictional example as `district.sql`. Select **Db2 SQL** or **PostgreSQL**, then **Import schema**.

```sql
CREATE TABLE school.campus (
  region CHAR(2), campus_id INTEGER,
  PRIMARY KEY (region, campus_id)
);
CREATE TABLE school.student (
  student_id VARCHAR(12) PRIMARY KEY,
  region CHAR(2) NOT NULL, campus_id INTEGER NOT NULL
);
ALTER TABLE school.student ADD CONSTRAINT student_site
  FOREIGN KEY (region, campus_id) REFERENCES school.campus (region, campus_id);
```

Open **Details** for the student table. The two foreign key columns appear together in order. Db2 folds unquoted names to uppercase and PostgreSQL to lowercase. Double quotes preserve case. Use the same qualification in declarations and references. Row Muster does not guess the current schema.

The reader accepts `.sql` and `.ddl` files with simple scalar columns, nullability, primary, unique and foreign keys. Use semicolons between statements and declare a table before altering it. Literal defaults and current date or timestamp defaults are omitted with a warning. SQL is never executed. For views, custom types, generated columns, checks, indexes, referential actions or other unsupported clauses, supply a catalogue. Keep the original DDL for the full definitions.

#### Review and share

Use `reference_evidence` on a catalogue row to mark a reference as `declared`, `inferred` or `confirmed`. In **Details**, review an inferred relationship before choosing **Confirm relationship**. All target columns must exist on the same side. Confirmation records your judgement about the schema. Use **Reference exists** or a lineage check to test the data itself.

**Export schema** includes every object on the chosen side, regardless of filters. It omits decisions, file bindings, mappings, comparison results and data rows. Names, estimated counts and constraint text can still be sensitive. Keep the original Row Muster JSON to retain type, key and evidence details when sharing with SQL Cartographer. See the [interchange contract](architecture.md#schema-interchange).

## Trace a split or merge

Under **Migration inventory**, select **Load lineage demo** to explore a separate fictional inventory. Save your existing inventory first. Approve the invoice plan, select **Reconcile lineage** and choose **Trace** on invoice `002`.

![Invoice 002 has a 90.00 balance, including a fee assigned to the wrong student](images/lineage.png)

The source has four invoices. One is verified, one has a misassigned fee, one lacks a required fee and one is intentionally excluded. The destination has six records, including a fee pointing to a missing invoice. Select the **Card and cash → receipts** plan to verify a successful merge of five payments into two receipts.

### Build a plan from your exports

1. Add exports to both sides of the inventory. For each participating source choose **Scope**, mark it **In scope** or **Partial**, set **Split** or **Consolidated** and document the decision. A destination recorded under Scope must be included in the plan. For partial scope, excluded records stay in the accounting.
2. Select **Lineage** on the source row or **Record lineage** above the inventory. Choose **New split** or **New merge** if needed. The **anchor** is the single-record side of each group. A split uses one source anchor and destination members. A merge uses a destination anchor and source members. A table belongs to at most one lineage plan.
3. Choose a unique text key on each table. Add key columns for composite identities. Matching is exact and preserves leading zeros. Use **Add member table** to include further outputs or contributors. To split a record into several rows of the same table, add that table once and set the minimum and maximum number of rows per anchor. Set both to 2 if exactly two rows must exist. Each group requires at least one participating member overall.
4. Choose the evidence for each member table. **Columns** reads the anchor key from the member export. **Link file** supplies the relationship externally. **Columns + file** checks that the recorded assignment agrees with independent evidence. Every participating member needs one unambiguous parent. Keys are scoped to their table.
5. Select **Exact value** on every table to require a common nonblank value, such as student ID. Select **Amount to sum** on every table to compare the anchor amount to the combined member amounts. The absolute tolerance is inclusive. Use up to two decimal places, with no currency symbols or thousands separators. Leave the tolerance at zero without amounts. At least one of these checks is needed to verify a group.
6. **Keep plan** retains the configuration in the inventory. Approving and running also keeps it. Select **Save project** after closing the dialog to download the inventory. Rebind exports under **Details** and select any link files again when reopening.

### Prepare link evidence

Use one UTF-8 CSV or Parquet file per member table in the exact column order shown in the editor. For an invoice keyed by campus and number, and a fee keyed by entry ID, the format is shown below.

```csv
anchor_1,anchor_2,member_1
North,001,F1
North,001,F2
South,001,F3
```

For a merge, the destination receipt key goes first and each source payment key follows. A repeated pair or conflicting parent is an exception. A CSV link to an excluded or unknown record also fails. Do not include the excluded member in the link CSV.

### Investigate a result

Each physical row has one disposition. Source and destination totals can legitimately differ. A group exception affects all its participating records, so six affected records need not mean six separate causes. Link CSV entries are counted independently. A missing or ambiguous key cannot verify a record. Links without value or amount checks leave groups pending. An empty export cannot yield a clean result.

**Trace** opens the full group even when the current filter shows only exceptions. Record numbers start at 1 after the header. The two totals always show the anchor first. **Back to list** restores the filter. **HTML report → Download totals** groups counts by side and shows link checks. The detailed HTML and **JSON results** contain configuration, counts, decisions and fingerprints. **Evidence CSV** includes all records and supplied links, even outside the current filter. Treat it as sensitive.

Lineage uses original text and exact decimal amounts. It checks the selected relationship and values only. Run other transformations and business rules separately. Many-to-many graphs and chains across successive migrations are outside this version.

## Compare rehearsals

1. Finish a quick comparison, an inventory pair or a split or merge plan. Choose **Record rehearsal** in the results before changing the setup. Give the series and rehearsal meaningful names. Record each completed run once, in time order.
2. Repeat with the next exports. Keep the same logical table pair or lineage plan. In Quick compare you are responsible for keeping unrelated exports in separate series, even when their columns match. Save and clear the current history to start another series.
3. Open **Run history**. Select a current rehearsal and any earlier baseline. Expand **Check coverage and fingerprints** to see the input fingerprints in run order, the check settings fingerprints and any checks that changed or could not run. Read both run summaries even if the list is empty.
4. Filter by change or search for a key, check or field. **Review** shows observations across the whole series. Select the run where the finding occurred to add a decision with a reviewer and reason. Later decisions append to the log. Accepting an exception leaves the evidence and reconciliation outcome intact. Reviewer names are self-reported.
5. Choose **Printable report → Download totals** for change counts and check coverage. **Changes CSV** and **Download details** include all findings and their decisions through the selected run. Open the HTML file locally to print. Filters only affect the on-screen list.

### Interpret the changes

The unit is a finding. One key can have several mismatched fields or failed rules. Repeated evidence for the same issue is grouped with its multiplicity preserved.

| Change | Interpretation |
| --- | --- |
| New | First observation or a finding absent from a comparable baseline. |
| Recurring | Same key, check, issue and evidence. |
| Changed | The same issue has different evidence. |
| Resolved | The current run verified the key against the same check and the issue is absent. |
| Reintroduced | A finding returned after a verified pass, including a pass between selected runs. |
| Unassessed | Evidence is insufficient. Examples include a missing key, a removed rule, a changed tolerance or an unbound related export. |
| Out of scope | A previously affected key is now explicitly excluded. |

An unresolved finding stays visible through gaps in verification. For example, **Run history → Try four rehearsals** shows an enrolment issue for student `002`. Rehearsal 03 has matching student records but lacks the enrolment export. Compare it with 04 to see that issue resolved. Removing a record from both exports provides no positive check for that key.

### Save and reopen history

**Save history** downloads a separate `rehearsals.rowmuster-run.json` file. Use **Open history** to resume before recording the next run. A series must fit within 32 MiB. Larger histories are rejected in full. Project saves and ordinary JSON result reports cannot restore history. Keep the project, original exports and detailed run reports if you need to repeat a run.

History includes business keys, selected failing values, input fingerprints and reviewer notes. Treat the file and comparison reports as sensitive. The checksum helps catch accidental changes. Anyone with the file can edit it and recalculate the checksum. Use your organisation’s approved controls for formal sign-off. Closing or reloading the tab discards unsaved history.

## Check a rerun

Use **Check rerun** to answer “Can I reproduce the result with the same inputs and settings?” Use **Run history** to investigate what changed after a correction or a new extract.

### Try four records

Save each block as a separate UTF-8 CSV. Keep the leading zeros and leave the files unchanged between runs.

**source.csv**

```csv
id,amount
001,1.00
002,2.00
003,3.00
004,4.00
```

**destination.csv**

```csv
id,amount
004,4.00
002,2.01
005,3.00
001,1.00
```

1. In **Quick compare**, choose the files, mark `id` as the key and set `amount` to **Decimal** with tolerance `0`. Save the project.
2. Approve and compare. Both sides have four rows. Two match, `002` differs by one cent, `003` is missing and `005` is unexpected. Download **JSON results** and confirm the download.
3. Start a fresh session with the same Row Muster release. Choose **Open project**, select the saved project and bind both original files. Optionally select **Rescan selected files** under **Processing options**. Approve and compare again.
4. Under **Reconciliation**, select **Check rerun** and choose the **earlier** JSON results. Expect **Run reproduced** alongside **Exceptions found**. This confirms that the exceptions were reproduced.
5. Change the decimal tolerance to `0.01`, approve and compare again. Three records now match. Checking against the earlier file reports a configuration difference.

![A reproduced comparison with two matches, one mismatch, one missing and one unexpected record](images/rerun.png)

### Check an inventory pair or lineage plan

Save the migration project after the mapping or plan appears in the inventory. Retain the JSON results, original table exports and any crosswalk, related or link files. Reopen the saved project and bind those files to their original roles. Run the same pair or select the same plan and **Reconcile lineage**. Choose **Check rerun** next to **JSON results**. Recreating a scope decision can change its timestamp and the comparison identity.

| Message | What to check |
| --- | --- |
| Unsupported result format | Use a versioned results file. Older results, saved projects and histories cannot serve as a baseline. |
| Checksum mismatch | Retrieve the original download from a trusted location. |
| Application or engine version differs | Use the same archived release for both runs. |
| Configuration or scope differs | Check the project, mapping, tolerance, rule order and decisions. |
| Inputs differ | Check the file roles and original bytes. Row order, encoding and line endings affect fingerprints even when totals agree. |
| Reported results differ | Retain both results and investigate the counts and rule outcomes before signing off. |

The check leaves the current result and inventory status unchanged. It compares reported evidence and does not compare separately downloaded CSV files. Protect the originals independently. Anyone able to edit a file can also recalculate a checksum.

## Operating limits

| Area | Limit or supported scope |
| --- | --- |
| Environment | Desktop Chromium with WebAssembly and workers, served on localhost or HTTPS. Keep all static files together. |
| Table exports | 1–256 columns per table. CSV requires a single UTF-8 header line of at most 64 KiB. A pair needs data on both sides. |
| Parquet | Flat, supported scalar columns and at most 32 MiB of footer metadata. See [Parquet restrictions](#work-with-parquet-and-larger-exports). |
| Projects and evidence | Quick project up to 1 MiB. Migration project, catalogue, portable schema, rehearsal history, batch evidence and JSON results up to 32 MiB each. Smaller files can still exhaust browser memory. |
| Rules | Up to 50 per pair, up to 500 codes per code map. Decimal comparisons use up to 16 whole digits and two decimal places. |
| Lineage | One anchor with one or more member tables for a split or merge. Review many-to-many or chained migrations separately. |
| Processing | DuckDB has a 1,200 MB memory limit. The browser, worker and downloads need additional memory. Partitioning cannot split a single key group. |

There is no guaranteed row capacity. The [measured workloads](architecture.md#release-benchmarks) include one million narrow rows per side on Linux and Windows. The 10,000-row Parquet comparison met its three-second target in the v1.3.0 Linux trials. File selection and schema discovery happened before timing began. Test representative data on the intended machine. Confirm extract completeness, cut-off dates and approval of the mapping independently.

## Read and retain evidence

Matched and mismatched records each consume a source and a destination row. Missing rows appear only on the source side. Unexpected rows and excess copies appear on the destination side. Unresolved rows need investigation, including conflicting copies, invalid input and ambiguous links. Intentional exclusions are counted separately. The totals should account for each export independently.

![Download review with the totals option focused and a warning about the detailed report](images/download-review.png)

The review applies to a single download. **Download totals** has initial focus for HTML reports. Other reviewed downloads start on **Cancel**. Escape closes the review. The next report starts with the same privacy defaults.

- **Download totals** creates a printable HTML summary. It excludes schema names, business keys, literal settings, fingerprints and reviewer notes. A small group count may still identify someone. The totals alone cannot reproduce a run.
- **Download details** and **JSON results** for a pair include configuration, counts and input fingerprints. They omit raw profile values and failure samples. Check rule settings and exclusion reasons for sensitive text.
- **Exceptions CSV** contains all exceptional key groups regardless of the current filter. Download crosswalk issues and **Rule failures CSV** separately. These files may contain sensitive records.
- **Save project** creates a JSON file containing configuration, including literal values, and no bound CSV rows or results. Use **Open project** and rebind files in the saved column order. Quick projects are limited to 1 MiB. Migration projects and catalogues are limited to 32 MiB each.

**Clear session** reloads Row Muster and discards the in-tab workspace. Downloaded files remain on your device. Row Muster does not encrypt downloads or control browser caches, system swap, browser extensions or endpoint monitoring. Store files where only authorised reviewers can read them.

If a run fails, check the header order, CSV quoting, UTF-8 encoding and available memory. Start with basic counts on wide exports. After cancelling a comparison, check your mapping, approve it again and rerun. An interrupted comparison leaves the inventory pair at **Not run**.
