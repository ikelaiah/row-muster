# Row Muster user guide

[Open the app](https://ikelaiah.github.io/row-muster/) · [Install a local copy](../README.md#run-a-local-copy)

## Start with a known result

Select **Run school demo**. The two exports each contain 10,000 synthetic records. In **Investigate**, filter by **Missing**, **Excess duplicate** and **Mismatch** in turn. Expect 12 missing keys, 12 extra copies and 41 mismatched dates. Inspect a key to see the original record number, raw values, expected values and transformation.

**Try crosswalk demo** shows how a key change can affect a comparison. **Try rules demo** shows a missing enrolment and a balance warning even though every student record matches. Each demo replaces the current quick comparison. Save work you want to keep first.

## Compare your first pair

1. Under **Quick compare**, choose source and destination CSVs. Use comma-separated UTF-8 files with one header line, unique nonblank names and up to 256 columns. Both exports need data for a comparison. Preserve leading zeros when exporting identifiers.
2. Review the exact-name defaults and **Mapping suggestions**. Assign each destination column at most once. Use **Reuse source** to derive another output. Check every ignored column.
3. Select a stable, required text key. Tick several fields for a composite key such as campus and student number. Whitespace-only keys are invalid. Keep identifiers as text.
4. Choose transformations and select **Preview transformations**. This shows up to five source records before key translation. For a source date of `04/05/2012`, choose `DD/MM/YYYY` if the expected destination is `2012-05-04`. For a code map, enter one pair per line, such as `A=Active`. Decimal amounts support 16 whole digits and two decimal places. A tolerance of `0.01` accepts exactly one cent of difference.
5. Review **Empty fields**. By default an unquoted blank is null and `""` is empty text. Only mark optional fields nullable. For a documented exclusion, choose one raw source column, enter an exact value and record the reason.
6. Optionally configure a crosswalk, profiling or business rules below. Approve the configuration and select **Compare exports**. Changes to the comparison invalidate its results.

### When identifiers change

Enable **Translate keys with an identifier crosswalk** and choose a CSV with a unique source and destination tuple on each row. For example, the following crosswalk relates two legacy student numbers to new learner IDs.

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
| Reference exists | A key matches at least one related CSV row, with an optional exact filter. |
| Cardinality | The number of matching related rows falls between the specified inclusive bounds. |
| Preserved relationship | Each pair of raw identifiers occurs equally often in both exports. |
| Group totals | Both sides have the group, valid amounts and totals within the decimal tolerance. |
| Exclusion cutoff | Every excluded source record has a valid ISO date strictly before the cutoff. This checks an existing exclusion. |

For example, to require valid enrolment for active learners, choose **Reference exists**, select the destination learner ID and apply the rule when status equals `Active`. Bind an enrolment CSV. Enter its learner key header, the filter header `state` and the filter value `Valid`.

A blocking failure prevents a clean result. Warnings remain visible separately. If a required CSV is unbound or no records qualify, that rule is unevaluated. The counts belong to individual rules and can overlap. Expand **View examples** for up to five failures per rule.

## Manage a migration

![School migration inventory showing source and destination totals, scope decisions and table actions](images/inventory.png)

1. Select **Migration inventory**. Choose a side, then **Add CSV exports** or **Import catalogue**. The catalogue accepts CSV or a JSON array with a row per column. Supply `table` and `column`. Optional fields are `schema`, `type`, `key`, `constraint`, `reference` and `rows`. Preserve export column order.
2. Under **Details**, review dependencies and bind the table export. Use **Scope** to record a decision, target, owner and reason. Partial scope uses an exact source exclusion. Use **Set scope** for a selection of tables.
3. **Direct** and **Transformed** decisions with a single target support comparison. Use **Map** or **Review**. Other treatments remain planning decisions. Returning to the inventory retains valid mapping edits in the session.
4. **Export register** downloads the table register. **Save project** retains mapping definitions, views and decision history. You can also move a quick comparison into a new inventory with **Copy to inventory**.

## Read and retain evidence

Matched and mismatched records each consume a source and a destination row. Missing rows appear only on the source side. Unexpected rows and excess copies appear on the destination side. Unresolved rows need investigation, including conflicting copies, invalid input and ambiguous links. Intentional exclusions are counted separately. The totals should account for each export independently.

- **HTML report** and **JSON results** include the configuration, counts and input fingerprints. They omit raw profile values and failure samples.
- **Exceptions CSV** contains all exceptional key groups regardless of the current filter. Download crosswalk issues and **Rule failures CSV** separately. These files may contain sensitive records.
- **Save project** creates a JSON file containing configuration, including literal values, and no bound CSV rows or results. Use **Open project** and rebind files in the saved column order. Quick projects are limited to 1 MiB. Migration projects and catalogues are limited to 32 MiB each.

If a run fails, check the header order, CSV quoting, UTF-8 encoding and available memory. Start with basic counts on wide exports. After cancellation there is no completed result to rely on. Review any downloaded evidence before sharing it.
