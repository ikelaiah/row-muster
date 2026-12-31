import * as duckdb from '@duckdb/duckdb-wasm'
import wasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'
import workerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'
import { check, checkHeaders, headers, InputError, type Project } from './project'

export function database() {
  return new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(workerUrl))
}

// Keep at most one reset worker for a short handoff between Parquet inspections
// and comparisons. No connection or registered file may cross that boundary.
type Connection = duckdb.AsyncDuckDBConnection
const initialised = new WeakSet<duckdb.AsyncDuckDB>()
let idle: { ready: Promise<duckdb.AsyncDuckDB | undefined>; timer: number } | undefined

export function clearIdleWorker() {
  if (!idle) return
  clearTimeout(idle.timer)
  void idle.ready.then((db) => db?.terminate())
  idle = undefined
}

export async function acquireDatabase(signal?: AbortSignal) {
  const previous = idle
  idle = undefined
  if (previous) {
    clearTimeout(previous.timer)
    const db = await previous.ready
    if (signal?.aborted) {
      await db?.terminate()
      signal.throwIfAborted()
    }
    if (db) return db
  }
  signal?.throwIfAborted()
  return database()
}

async function resetWorker(con: Connection) {
  const db = con.bindings
  try {
    await con.close()
    await db.dropFiles()
    await db.reset()
    return db
  } catch {
    await db.terminate()
  }
}

export function releaseDatabase(con: Connection) {
  clearIdleWorker()
  idle = { ready: resetWorker(con), timer: window.setTimeout(clearIdleWorker, 30000) }
}

export async function openDatabase(db: duckdb.AsyncDuckDB) {
  if (!initialised.has(db)) {
    await db.instantiate(wasm)
    initialised.add(db)
  }
  await db.open({ path: ':memory:', query: { castBigIntToDouble: true } })
  const con = await db.connect()
  await con.query(
    "set memory_limit='1200MB'; set temp_directory=''; set autoinstall_known_extensions=false; set autoload_known_extensions=false"
  )
  return con
}

export const isParquet = (file: File) => /\.(parquet|pq)$/i.test(file.name)
export const format = (file: File) => (isParquet(file) ? 'Parquet' : 'CSV')

const loaded = new WeakSet<Connection>()
export async function loadParquet(con: Connection) {
  if (loaded.has(con)) return
  const repository = new URL('./extensions', document.baseURI)
  check(repository.origin === location.origin, 'Parquet must load from this site.')
  try {
    await con.query(
      "set custom_extension_repository='" + repository.href.replaceAll("'", "''") + "'; load parquet"
    )
    loaded.add(con)
  } catch {
    throw new InputError('Cannot load the bundled Parquet reader. Check the local installation.')
  }
}

async function parquetSchema(con: Connection, path: string) {
  const schema = (
    await con.query(`select name,num_children,repetition_type,duckdb_type
    from parquet_schema('${path}') limit 258`)
  ).toArray()
  const fields = schema.slice(1)
  check(
    fields.length <= 256 &&
      Number(schema[0]?.num_children) === fields.length &&
      fields.every((f) => !f.num_children && f.repetition_type !== 'REPEATED'),
    'Choose flat Parquet data with 1–256 columns. Nested or repeated fields are unsupported.'
  )
  const names = fields.map((f) => String(f.name))
  checkHeaders(names)
  check(
    new Set(names.map((n) => n.toLowerCase())).size === names.length,
    'Parquet column names must be unique ignoring case.'
  )
  const types = fields.map((f) => String(f.duckdb_type))
  check(
    types.every((t) =>
      /^(VARCHAR|BOOLEAN|U?(TINY|SMALL|BIG)?INT(EGER)?|DECIMAL\(\d+,\d+\)|DATE|TIME|TIMESTAMP(_S|_MS|_NS)?|FLOAT|DOUBLE)$/.test(
        t
      )
    ),
    'Unsupported Parquet type. Use text, boolean, numeric, date or timezone-free time fields.'
  )
  const meta = (await con.query(`select num_rows from parquet_file_metadata('${path}')`)).get(0)!
  const rows = Number(meta.num_rows)
  check(Number.isSafeInteger(rows) && rows >= 0, 'Unsupported Parquet record count.')
  return { names, types, rows }
}

async function checkFooter(file: File) {
  const end = new Uint8Array(await file.slice(-8).arrayBuffer())
  const magic = (bytes: Uint8Array) => String.fromCharCode(...bytes) === 'PAR1'
  check(
    file.size >= 12 &&
      magic(end.slice(4)) &&
      magic(new Uint8Array(await file.slice(0, 4).arrayBuffer())),
    'Invalid Parquet file. Choose an unencrypted export with a complete footer.'
  )
  const length = new DataView(end.buffer).getUint32(0, true)
  check(
    length > 0 && length <= file.size - 12 && length <= 32 * 1024 * 1024,
    'Invalid or oversized Parquet footer (32 MiB maximum).'
  )
}

/** Only internal positional names enter SQL. Keep original headings for mapping and display. */
export async function bindExport(
  db: duckdb.AsyncDuckDB,
  con: Connection,
  id: string,
  file: File,
  empty: Project['empty'] = 'distinct'
) {
  check(/^[a-z]+[0-9]*$/.test(id), 'Invalid export slot.')
  const parquet = isParquet(file)
  const path = id + (parquet ? '.parquet' : '.csv')
  if (parquet) await checkFooter(file)
  await db.registerFileHandle(path, file, duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, true)
  if (!parquet) {
    const names = await headers(file)
    const fields = names.map((_, i) => "'c" + i + "':'VARCHAR'")
    const nulls =
      empty === 'text'
        ? 'force_not_null=[' + names.map((_, i) => "'c" + i + "'").join(',') + ']'
        : 'allow_quoted_nulls=' + (empty === 'null')
    const sql = `read_csv('${path}',header=true,auto_detect=false,columns={${fields.join(',')}},
      delim=',',quote='"',escape='"',strict_mode=true,ignore_errors=false,${nulls})`
    return { names, sql, rows: undefined, types: undefined }
  }
  await loadParquet(con)
  try {
    const schema = await parquetSchema(con, path)
    const cols = schema.names.map((_, i) => 'c' + i)
    // Native nulls never become empty strings. Numeric values stay in DuckDB until cast to text.
    const projection = cols.map((c) => {
      const text = c + '::varchar'
      return (empty === 'null' ? 'nullif(' + text + ",'')" : text) + ' as ' + c
    })
    const sql = `(select ${projection.join(',')} from read_parquet('${path}',hive_partitioning=false) as input(${cols.join(',')}))`
    return { ...schema, sql }
  } catch (e) {
    if (e instanceof InputError) throw e
    throw new InputError('Unreadable Parquet schema. Check the file and its encoding.')
  }
}

type Metadata = { names: string[]; rows?: number; types?: string[] }
const metadata = new WeakMap<File, Metadata>()
export const parquetRows = (file: File) => metadata.get(file)?.rows ?? 0
export async function inspectExport(file: File): Promise<Metadata> {
  const cached = metadata.get(file)
  if (cached) return cached
  if (!isParquet(file)) return { names: await headers(file) }
  await checkFooter(file)
  const db = await acquireDatabase()
  try {
    const con = await openDatabase(db)
    const { names, rows, types } = await bindExport(db, con, 'inspect', file)
    const result = { names, rows, types }
    metadata.set(file, result)
    releaseDatabase(con)
    return result
  } catch (error) {
    await db.terminate()
    throw error
  }
}
export const exportHeaders = async (file: File) => (await inspectExport(file)).names
