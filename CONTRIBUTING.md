# Contributing to Row Muster

For a bug report, include your browser version, steps to reproduce, expected behaviour and the smallest fictional example that demonstrates the problem. Keep real exports, reports, identifiers, credentials and private schema names out of issues, screenshots and commits.

## Local setup

Install Node.js 24 and npm. From the repository root, run the following commands.

```sh
npm ci
npm run dev
```

Open the localhost address printed by Vite. For a production build use `npm run build` and `npm run preview`. See [Architecture](docs/architecture.md) for module responsibilities and data handling.

## Verification

`npm test` builds the production site and runs the Playwright suites. The default browser channel is Microsoft Edge. For the same Chromium channel used in CI, install the browser and set the environment variable before running tests.

```sh
npx playwright install chromium
BROWSER_CHANNEL=chromium npm test
```

In PowerShell use the following commands.

```powershell
npx playwright install chromium
$env:BROWSER_CHANNEL = 'chromium'
npm test
```

The suites use local preview servers and fictional data. They cover business checks, transformations, crosswalks, inventories, reconciliation, evidence and project round trips. Add a regression case for each change to comparison semantics. Check both source and destination totals, including ambiguous and excluded records. Exercise keyboard navigation and narrow layouts for UI changes.

Run `npm run verify` for the [four-record workflow](docs/user-guide.md#try-four-records). It builds the site, calculates expected counts in integer cents independently of DuckDB, checks the fingerprints and both result digests, then reloads the project and repeats the comparison using rescans. It rejects altered evidence and distinguishes different settings, reordered data and corrected records. The full suite also checks lineage reruns, scope changes and history compatibility.

Run `node tests/performance.mjs` to check worker isolation, cancellation during reuse, shared staged columns and on-demand evidence. This test is part of `npm test`. It checks the data returned by the engine without imposing machine-specific timing thresholds.

For changes to batch execution, run `node tests/batch.mjs` after a production build with the browser channel set as above. The suite uses a fictional migration to cover approval, missing inputs, both cancellation modes, error recovery, report privacy, retry and stale result invalidation. Include the broader `npm test` run before submitting changes.

For batch evidence, run `node tests/batch-evidence.mjs` for strict import, accounting, scope and comparison checks. Run `node tests/readiness.mjs` after a build to exercise three fictional Edumate to Veracross rehearsals, fresh reruns, invalidation, investigation and reviewed exports. Both are included in `npm test`. To refresh the guide image, set `READINESS_SCREENSHOT=docs/images/readiness.png` for the readiness browser test. Keep [the batch schema](public/row-muster-batch-1.schema.json) in sync with the validator. Never commit actual school exports or downloaded evidence.

The [file contracts](docs/architecture.md#file-contracts) ship with the application. Development tests use Ajv to validate actual downloads against the [schema](public/row-muster-1.0.0.schema.json). Keep the schema, import checks and browser tests aligned. Retain older test cases and document changes to readers or writers. Avoid copying real evidence into fixtures.

After a production build, run `node tests/accessibility.mjs` for keyboard checks and axe-core scans. The scanner runs only in the test browser. Run `node tests/privacy.mjs` to check download choices, local processing and session clearing. Use fictional markers in any new privacy checks. Confirm both their absence from summaries and their presence in the appropriate detailed export. Check real assistive technology separately before making a conformance claim.

`npm run benchmark` runs synthetic CSV comparisons with 100,000 and 1,000,000 records per side. The storage benchmark arguments are rows per side (1,000–1,000,000), repetitions (1–10), format (`csv` or `parquet`), storage (`both`, `staged` or `rescan`), partition target (`0` for automatic, `25000`, `125000` or `250000`), width (`10` or `12`) and checks (`pair` or `grouped`). Run on an idle machine with room for temporary files. The fixture generator uses the bundled engine and removes the files on exit.

Run `npm run benchmark:storage -- 100000 2 parquet both` to compare staged and rescan storage. To repeat the [release benchmarks](docs/architecture.md#release-benchmarks), build once, then run these commands separately. For a baseline, run the same pair cases from v1.3.0 on the same machine and browser.

```sh
npm run build
node tests/inventory.mjs
node tests/readiness.mjs --stress
node tests/storage-benchmark.mjs 10000 3 parquet staged 0 10
node tests/storage-benchmark.mjs 100000 2 parquet staged
node tests/storage-benchmark.mjs 1000000 1 parquet rescan
node tests/storage-benchmark.mjs 1000000 1 parquet rescan 0 12 grouped
```

Each storage mode opens a fresh browser. Timing starts at **Compare exports**, after input selection and schema discovery. The first Parquet comparison can reuse the worker from schema discovery. Repeats in the same tab can reuse a reset worker after small comparisons. Keep the first and repeat timings when comparing builds.

The benchmark checks the accounting before reporting timing. It records file sizes, platform, browser, DuckDB version, input shape, first and repeat runs, median and worst duration, sampled DuckDB bytes and expected and observed findings. On Windows it also samples the summed working sets of the isolated browser processes identified before each run. Shared pages can count more than once and processes started later can be missed. Keep these observations separate from DuckDB allocation samples and from any claim about hard memory limits.

The schema checks run with `node tests/schema-unit.mjs` and, after a production build, `node tests/schema.mjs`. They cover the 800-table, 20,000-column catalogue, case and quoting rules, rejected SQL, portable schema round trips, SQL Cartographer catalogue fields and relationship review. Keep [the schema contract](docs/architecture.md#schema-interchange) and compatibility cases aligned when changing a field.

Run `npm run benchmark:batch` to build and measure readiness for an 800-table inventory, run 100 one-row pairs, reload the tab, bind the same files again and verify all 100 reruns. The test also checks worker lifetime. The weekly and manually triggered **Performance checks** workflow records timings and warns on missed targets. Look at repeat runs on the same machine before interpreting a change.

## Release a verified build

Review the version in the manifest, lockfile, app and tests. Update the changelog. After a passing `npm test`, smoke-test packaging on Linux with `bash scripts/package-release.sh v1.4.0 /tmp/row-muster-release` using an empty output directory and the intended tag. The script uses GNU tools, zip and unzip. It compares the extracted site with `dist` and checks the checksum file.

For an authorised release, push a stable `vMAJOR.MINOR.PATCH` tag at the reviewed main commit. **Publish verified static release** runs the suite, packages the build and publishes both files with generated notes. Check the workflow and public downloads before announcing the release. Publishing does not redeploy Pages. When testing a release workflow in a pull request, validate it offline without pushing a tag.

## Propose a change

- Name branches `<type>/<scope>/<description>`, for example `fix/mapping/preserve-empty-text`.
- Use Conventional Commits, for example `fix(mapping): preserve empty text in previews`.
- Keep the existing project formats readable and validate imported input. Preserve local processing and make new external dependencies explicit.
- Update the user guide for behaviour changes. Run `npm test` and `git diff --check`. Leave build output and local data out of the commit.
- Explain the motivation, test results, compatibility impact and remaining risks in the pull request. Link any related issue.

Contributions are distributed under the [MIT licence](LICENSE).
