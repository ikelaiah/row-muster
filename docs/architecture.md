# Architecture

Row Muster is a static TypeScript application. Vite bundles the UI, DuckDB-Wasm worker and WebAssembly binary with relative paths so the same build can run on localhost or under a project path. Data processing takes place in the browser. There is no application API or database service.

## Data flow

```mermaid
flowchart TD
  A[Inventory or quick comparison] --> B[Validated project]
  B --> C[In-memory DuckDB worker]
  D[Local CSV files] --> C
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

## Comparison pipeline

1. [The engine](../src/engine.ts) validates a copy of the project and checks input headers. It computes each fingerprint as SHA-256 over the concatenated binary SHA-256 digests of consecutive 4 MiB blocks. This differs from the ordinary whole-file SHA-256 used for release downloads.
2. [The SQL plan](../src/plan.ts) reads CSV fields as text to preserve identifiers and supplies positional column names. Mapped values retain their raw counterparts. Typed conversions use explicit formats, and money uses fixed-point decimals. Source exclusions retain a flag for accounting.
3. [Crosswalk validation](../src/crosswalk.ts) checks both directions before pairing rows. Separate groups keep ambiguous or untranslated keys from accidentally matching a destination with the same text.
4. [Profiling](../src/profiling.ts) builds one histogram at a time before exclusions. [Business checks](../src/rules.ts) use validated rule types and original fields. Literal comparisons use bound parameters. No imported rule can supply a script or SQL expression. Group totals and relationship checks include groups that appear on only one side.
5. The engine partitions key groups by hash using a target of 125,000 rows per batch. Exact key equality determines membership. Repeated source keys and conflicting destination copies remain unresolved. Identical extra destination copies are counted separately. For each export the sum of row dispositions must equal its input count or the result is withheld.
6. [Exports](../src/export.ts) separate aggregate reports from row-level CSV evidence. The UI pages exception groups and retrieves supporting records on demand. A blocking rule failure can fail a run with no reconciliation exceptions.

## Resource limits and privacy

The worker uses an in-memory database with a 1,200 MB DuckDB memory limit, a disabled temporary directory and extension autoloading disabled. Browser, UI and WebAssembly allocations add overhead. Batching limits intermediate comparisons, while staged data, high-cardinality histograms and large failure sets still require memory. CSV downloads also need room for the resulting Blob.

Cancellation terminates the worker. Keeping the completed worker open supports evidence inspection until the result is discarded. Profile-only runs release their worker on completion. The app does not persist a session across reloads. Local downloads, browser caches and the host's ordinary web requests have separate lifetimes.

## Build and deployment

`npm run build` type-checks, bundles the site and adds licence texts. [CI and Pages](../.github/workflows/ci.yml) installs locked dependencies and runs the browser suite in Chromium on Ubuntu. Pull requests receive read-only repository access. Only successful runs on `main` can pass their static artifact to the deployment job, which has Pages and identity-token permissions.

GitHub Pages serves the current verified main build. A tagged release provides a fixed ZIP and a separate whole-file SHA-256 checksum. To restore a previous site, revert the affected changes through normal review and let CI deploy the resulting commit. Existing release tags stay intact.
