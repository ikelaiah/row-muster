import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

// Match the signed extension to the engine and platform shipped by duckdb-wasm 1.32.0.
const path = 'v1.4.3/wasm_mvp/parquet.duckdb_extension.wasm'
const expected = '0785c6c95d003eff4faa7b3b4b660f02c9c92f6d68d135ddf330d42e3a650600'
const file = new URL('../public/extensions/' + path, import.meta.url)
const verify = (data) => {
  if (createHash('sha256').update(data).digest('hex') !== expected)
    throw new Error('Unexpected Parquet extension checksum. Check the DuckDB version and cached file.')
}
try {
  verify(await readFile(file))
} catch (error) {
  if (error.code !== 'ENOENT') throw error
  const response = await fetch('https://extensions.duckdb.org/' + path, {
    signal: AbortSignal.timeout(90000)
  })
  if (!response.ok) throw new Error('DuckDB Parquet download failed with HTTP ' + response.status)
  const bytes = new Uint8Array(await response.arrayBuffer())
  verify(bytes)
  await mkdir(new URL('.', file), { recursive: true })
  await writeFile(file, bytes)
}
