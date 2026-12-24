import { copyFile, readFile, writeFile } from 'node:fs/promises'

// The DuckDB-Wasm npm tarball omits the licence shared by DuckDB-Wasm
// v1.32.0 and its embedded DuckDB v1.4.3. Keep it with the source.
const notices = [
  ['DuckDB-Wasm 1.32.0, DuckDB 1.4.3 and its Parquet extension', 'docs/duckdb-license.txt'],
  ['Apache Arrow', 'node_modules/apache-arrow/NOTICE.txt', 'node_modules/apache-arrow/LICENSE.txt'],
  ['FlatBuffers', 'node_modules/flatbuffers/LICENSE'],
  ['json-bignum', 'node_modules/json-bignum/LICENSE'],
  ['SWC helpers', 'node_modules/@swc/helpers/LICENSE'],
  ['tslib', 'node_modules/tslib/CopyrightNotice.txt', 'node_modules/tslib/LICENSE.txt']
]

const sections = []
for (const [name, ...paths] of notices) {
  const texts = await Promise.all(paths.map((file) => readFile(file, 'utf8')))
  sections.push([name, ...texts].join('\n\n'))
}
await copyFile('LICENSE', 'dist/LICENSE.txt')
await writeFile('dist/THIRD-PARTY-NOTICES.txt', sections.join('\n\n').replaceAll('\r\n', '\n'))
