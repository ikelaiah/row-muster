import { evaluate, failures, rawTable, ruleEvidence, type Reference } from './rules'
import { analyse } from './profiling'
import { needsFile } from './project'
import type { Decision } from './inventory'
import type * as duckdb from '@duckdb/duckdb-wasm'
import { acquireDatabase, bindExport, openDatabase, releaseDatabase, format, parquetRows } from './data'
import { storagePlan, partitionPlan, type ProcessingOptions } from './processing'
import {
  args,
  complex,
  sourceName,
  codes,
  InputError,
  mapped,
  validate,
  version,
  type Pair,
  type Project
} from './project'
import { checkCrosswalk, linkRows, noTranslation, unsafeLink } from './crosswalk'
import { invalid, keys, ledger, profile, stage, values, type Side } from './plan'

type Connection = duckdb.AsyncDuckDBConnection
export type Row = Record<string, string | number | boolean | null>
export type Run = Awaited<ReturnType<typeof reconcile>>
export const limit = 100
const paired = "status in ('Matched','Mismatch')"
const exceptional = "(status not in ('Matched','Excluded') or tc>1)"
export const categories = [
  noTranslation,
  unsafeLink,
  'Missing',
  'Unexpected',
  'Mismatch',
  'Excess duplicate',
  'Source duplicate',
  'Conflicting copies',
  'Invalid input',
  'Excluded present',
  'Excluded'
]

export async function query(con: Connection, sql: string, args: (string | null)[] = []) {
  const statement = await con.prepare(sql)
  try {
    return (await statement.query(...args)).toArray().map((row) => row.toJSON() as Row)
  } finally {
    await statement.close()
  }
}

async function parameters(con: Connection, p: Project) {
  if (p.exclude) {
    await con.query('create temp table omission(val varchar)')
    await query(con, 'insert into omission values (?)', [p.exclude.equals])
  }
  for (const i of mapped(p)) {
    const f = p.fields[i]
    if (complex(f.op) || f.op === 'Default' || f.op === 'Constant') {
      const params = complex(f.op) ? args(p, f) : [f.option]
      const first = f.op === 'Split field' || params.length === 1 ? params[0] : params[1]
      await con.query('create temp table param' + i + '(value1 varchar,value2 varchar)')
      await query(con, 'insert into param' + i + ' values (?,?)', [first, params[2] ?? ''])
    }
    if (f.op === 'Decimal') {
      await con.query('create temp table tolerance' + i + '(tol decimal(18,2))')
      await query(con, 'insert into tolerance' + i + ' values (?)', [f.option])
    }
    if (f.op === 'Code map') {
      await con.query('create temp table codes' + i + '(code varchar,translated varchar)')
      const entries = codes(f.option)
      await query(
        con,
        'insert into codes' + i + ' values ' + entries.map(() => '(?,?)').join(','),
        entries.flat()
      )
    }
  }
}

export async function fingerprint(file: File, signal: AbortSignal) {
  const chunk = 4 * 1024 * 1024
  const digests = new Uint8Array(32 * Math.ceil(file.size / chunk))
  for (let start = 0; start < file.size; start += chunk) {
    signal.throwIfAborted()
    const data = await file.slice(start, start + chunk).arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', data)
    digests.set(new Uint8Array(digest), (start / chunk) * 32)
  }
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', digests))
  return {
    bytes: file.size,
    format: format(file),
    sha256Of4MiBBlockDigests: Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')
  }
}

// Sample DuckDB allocations at phase boundaries. This excludes transient peaks and browser overhead.
async function memoryBytes(con: Connection) {
  return Number((await con.query('select sum(memory_usage_bytes) as n from duckdb_memory()')).get(0)!.n)
}

export function processingPlan(files: readonly [File, File], p: Project, mode: string) {
  const bytes = files[0].size + files[1].size
  const width = mapped(p).length
  const parquetCells = (parquetRows(files[0]) + parquetRows(files[1])) * width
  return { bytes, width, storage: storagePlan(mode, bytes, parquetCells) }
}

// Only exceptional or excluded groups outlive their partition.
async function compare(con: Connection, p: Project, batches: number, progress: (s: string) => void) {
  let sampledBytes = await memoryBytes(con)
  for (let batch = 0; batch < batches; batch++) {
    progress(`Reconciling key partition · ${batch + 1} of ${batches}`)
    await con.query(ledger(p, batch, batches))
    sampledBytes = Math.max(sampledBytes, await memoryBytes(con))
    const write = (name: string) => (batch ? 'insert into ' + name : 'create temp table ' + name + ' as')
    await con.query(`${write('tally')} select status,sum(sc)::double as s,sum(tc)::double as t,
      sum(ec)::double as e,count(*) filter(sc+ec>1) as sd,count(*) filter(tc>1) as td,
      max(greatest(sc+ec,tc)) as biggest, ${batch} as bucket,
      count(*) filter(${exceptional}) as problems from part group by status`)
    await con.query(`${write('ledger')} select * from part where ${exceptional} or ec>0`)
    await con.query('drop table part')
  }
  const counts = {
    matched: 0,
    mismatch: 0,
    missing: 0,
    unexpected: 0,
    excess: 0,
    excluded: 0,
    unresolvedSource: 0,
    unresolvedTarget: 0,
    sourceDuplicateKeys: 0,
    targetDuplicateKeys: 0,
    noTranslation: 0,
    ambiguousSource: 0,
    ambiguousTarget: 0,
    exceptions: 0
  }
  const results = await con.query('select * from tally')
  for (const { status, s, t, e, sd, td, problems } of results.toArray()) {
    if (status === noTranslation) counts.noTranslation += s
    if (status === unsafeLink) {
      counts.ambiguousSource += s
      counts.ambiguousTarget += t
    }
    counts.excluded += e
    counts.sourceDuplicateKeys += sd
    counts.targetDuplicateKeys += td
    counts.exceptions += problems
    if (status === 'Matched' || status === 'Mismatch') {
      counts[status === 'Matched' ? 'matched' : 'mismatch'] += s
      counts.excess += t - s
    } else if (status === 'Missing') counts.missing += s
    else if (status === 'Unexpected' || status === 'Excluded present') counts.unexpected += t
    else {
      counts.unresolvedSource += s
      counts.unresolvedTarget += t
    }
  }
  const [sizes] = await query(
    con,
    `select max(biggest) as largest,max(peak) as busiest from
      (select max(biggest) as biggest,greatest(sum(s+e),sum(t)) as peak from tally group by bucket)`
  )
  return {
    counts,
    largestKey: Number(sizes.largest),
    largestPartition: Number(sizes.busiest),
    sampledBytes: Math.max(sampledBytes, await memoryBytes(con))
  }
}

export function accounting(
  c: Awaited<ReturnType<typeof compare>>['counts'],
  s: number,
  t: number
): (string | number)[][] {
  const rows = [
    ['Matched', c.matched, c.matched],
    ['Mismatched', c.mismatch, c.mismatch],
    ['Missing', c.missing, '—'],
    ['Unexpected', '—', c.unexpected],
    ['Excess copies', '—', c.excess],
    ['Unresolved', c.unresolvedSource, c.unresolvedTarget]
  ]
  if (c.excluded) rows.push(['Intentionally excluded', c.excluded, '—'])
  return [...rows, ['Total', s, t]]
}

export function identity(p: Project, r: Row) {
  return keys(p).map((i) => r['r' + i] as string | null)
}
export function keyLabel(p: Project, r: Row) {
  const tuple = (values: unknown[]) => values.map((v) => JSON.stringify(v)).join(' / ')
  const id = tuple(identity(p, r))
  if (!p.crosswalk) return id
  if (Number(r.sc) + Number(r.ec) === 0) return 'Destination ' + id
  const original = tuple(keys(p).map((i) => r['original' + i]))
  return original + ' → ' + (r.lane ? '?' : id)
}
export function finding(p: Project, r: Row) {
  const parts: string[] = []
  if (r.status === 'Mismatch') {
    parts.push(
      'Mismatch · ' +
        values(p)
          .filter((i) => r['diff' + i])
          .map((i) => (sourceName(p, i) === 'DOB' ? 'Birth date (DOB)' : sourceName(p, i)))
          .join(', ')
    )
  } else if (r.status !== 'Matched') parts.push(String(r.status))
  if ((r.status === 'Matched' || r.status === 'Mismatch') && Number(r.tc) > 1)
    parts.push('Excess duplicate')
  return parts.join(' · ')
}

function investigator(con: Connection, p: Project, state: { closed: boolean; readers: number }) {
  // A pending page or export still owns the connection. Never hand that worker
  // to another comparison, or let a stale result start a new read after close.
  function beginRead() {
    if (state.closed) throw new InputError('This comparison has closed.')
    state.readers++
  }
  async function read(sql: string, args: (string | null)[] = []) {
    beginRead()
    try {
      return await query(con, sql, args)
    } finally {
      state.readers--
    }
  }
  async function* stream(source: string | AsyncIterable<Row>) {
    beginRead()
    try {
      if (typeof source === 'string') {
        const reader = await con.send(source)
        for await (const batch of reader) for (const row of batch) yield row.toJSON() as Row
      } else yield* source
    } finally {
      state.readers--
    }
  }

  const ids = keys(p).map((i) => 'r' + i)
  const searchable = p.crosswalk ? [...ids, ...keys(p).map((i) => 'original' + i)] : ids
  const order = ' order by ' + [...searchable, 'status', 'sc', 'tc'].join(',')
  // The first page needs only identities, counts and mismatch flags. Fetch
  // values on inspection, or restore the expected text aliases for export.
  const columns = [...searchable, 'status', 'sc', 'tc', 'ec', ...values(p).map((i) => 'diff' + i)]
  if (p.crosswalk) columns.push('lane')
  const evidence = [
    '*',
    ...values(p).flatMap((i) => (p.fields[i].op === 'Text' ? [`a${i} as e${i}`] : []))
  ]
  return {
    coverage: (side: 0 | 1) => stream(`select ${ids.join(',')},omitted from ${rawTable(p, side)}`),
    ruleEvidence: (index: number) => stream(ruleEvidence(con, p, index)),
    failures: () => stream(failures(con)),
    validLinks: () => stream("select * from links where issue=''"),
    async page(category: string, search: string, offset: number) {
      if (!categories.includes(category)) category = ''
      const condition =
        category === 'Excess duplicate'
          ? paired + ' and tc>1'
          : category === 'Excluded'
            ? 'ec>0'
            : category
              ? 'status=?'
              : exceptional
      const args = category && condition === 'status=?' ? [category] : []
      const filter = searchable.map((id) => 'contains(lower(' + id + '),lower(?))').join(' or ')
      if (search) args.push(...searchable.map(() => search))
      return read(
        `select ${columns.join(',')} from ledger where ${condition}${search ? ' and (' + filter + ')' : ''}
        ${order} limit ${limit + 1} offset ${offset}`,
        args
      )
    },
    async evidence(side: Side, r: Row, offset: number) {
      if (side === 'src' ? Number(r.sc) + Number(r.ec) === 0 : r.tc === 0) return []
      const fields = mapped(p).map((i) => invalid(p, i) + ' as invalid' + i)
      return read(
        `select *,${fields.join(',')} from ${side}
        where ${ids.map((id) => id + ' is not distinct from ?').join(' and ')}
        ${p.crosswalk ? ' and lane=' + Number(r.lane) : ''} order by ordinal limit ${limit + 1} offset ${offset}`,
        identity(p, r)
      )
    },
    async links(offset: number) {
      if (!p.crosswalk) return []
      return read(linkRows(p) + ' limit ' + (limit + 1) + ' offset ' + offset)
    },
    async *badLinks() {
      if (p.crosswalk) yield* stream(linkRows(p))
    },
    exceptions: () => stream('select ' + evidence.join(',') + ' from ledger where ' + exceptional + order)
  }
}

// Cancellation can happen between acquiring a worker and registering its listener.
function onAbort(signal: AbortSignal, stop: () => void) {
  if (signal.aborted) {
    stop()
    signal.throwIfAborted()
  }
  signal.addEventListener('abort', stop, { once: true })
}

async function connect(db: duckdb.AsyncDuckDB, p: Project) {
  const con = await openDatabase(db)
  await parameters(con, p)
  return con
}
export async function preview(file: File, project: Project, signal: AbortSignal) {
  const p = structuredClone(project)
  delete p.crosswalk
  validate(p, true)
  if (!mapped(p).length) throw new InputError('Map at least one field first.')
  signal.throwIfAborted()
  const db = await acquireDatabase(signal)
  const stop = () => {
    void db.terminate()
  }
  onAbort(signal, stop)
  try {
    const con = await connect(db, p)
    await stageExport(db, con, p, file, 'src', true)
    const fields = mapped(p).map((i) => invalid(p, i) + ' as invalid' + i)
    return (await con.query('select *, ' + fields.join(',') + ' from src order by ordinal'))
      .toArray()
      .map((r) => r.toJSON() as Row)
  } finally {
    signal.removeEventListener('abort', stop)
    if (!signal.aborted) await db.terminate()
  }
}
async function stageExport(
  db: duckdb.AsyncDuckDB,
  con: Connection,
  p: Project,
  file: File,
  side: Side,
  preview = false,
  rescan = false
) {
  const input = await bindExport(db, con, side, file, p.empty)
  if (JSON.stringify(input.names) !== JSON.stringify(p.headers[side === 'src' ? 0 : 1]))
    throw new InputError('The export headers differ from the project. Check column names and order.')
  await con.query(stage(p, side, input.sql, preview, rescan))
  return input
}

export async function profileOnly(
  files: Pair<File>,
  project: Project,
  signal: AbortSignal,
  progress: (s: string) => void,
  mode = 'auto'
) {
  const p = structuredClone(project)
  delete p.crosswalk
  delete p.rules
  p.exclude = null
  validate(p, true)
  signal.throwIfAborted()
  const db = await acquireDatabase(signal)
  const stop = () => {
    void db.terminate()
  }
  onAbort(signal, stop)
  try {
    const con = await connect(db, p)
    const rescan = processingPlan(files, p, mode).storage === 'rescan'
    await stageExport(db, con, p, files[0], 'src', false, rescan)
    await stageExport(db, con, p, files[1], 'dst', false, rescan)
    const duplicates = []
    if (keys(p).length) {
      const ids = keys(p)
        .map((i) => 'r' + i)
        .join(',')
      for (const side of ['src', 'dst']) {
        const row = (
          await con.query(
            'select count(*) as n from (select 1 from ' +
              side +
              ' group by ' +
              ids +
              ' having count(*)>1)'
          )
        ).get(0)!
        duplicates.push(Number(row.n))
      }
    }
    return { ...(await analyse(con, p, progress)), duplicates }
  } finally {
    signal.removeEventListener('abort', stop)
    if (!signal.aborted) await db.terminate()
  }
}

export async function reconcile(
  files: readonly [File, File],
  project: Project,
  signal: AbortSignal,
  progress: (s: string) => void,
  crosswalk?: File,
  related: ReadonlyMap<number, File> = new Map(),
  options: ProcessingOptions = { mode: 'auto', target: 0 }
) {
  const p = validate(structuredClone(project))
  const plan = processingPlan(files, p, options.mode)
  const start = performance.now()
  if (p.crosswalk && !crosswalk)
    throw new InputError(
      'Bind the crosswalk CSV or Parquet file with the saved columns in their original order.'
    )
  signal.throwIfAborted()
  if (!crypto.subtle) throw new InputError('Use localhost or HTTPS for file fingerprinting.')
  const db = await acquireDatabase(signal)
  let reusable: Connection | undefined
  const state = { closed: false, readers: 0 }
  function close() {
    if (state.closed) return
    state.closed = true
    signal.removeEventListener('abort', close)
    if (reusable && !state.readers && !signal.aborted) releaseDatabase(reusable)
    else void db.terminate()
  }
  onAbort(signal, close)
  try {
    const con = await connect(db, p)
    const profiles: Row[] = []
    const inputs = []
    for (const [index, side] of (['src', 'dst'] as const).entries()) {
      const file = files[index]
      progress(index ? 'Reading destination' : 'Reading source')
      const stamp = await fingerprint(file, signal)
      const input = await stageExport(db, con, p, file, side, false, plan.storage === 'rescan')
      inputs.push({ ...stamp, types: input.types })
      profiles.push((await con.query(profile(p, side))).get(0)!.toJSON())
      if (input.rows !== undefined && input.rows !== Number(profiles[index].total))
        throw new InputError('Parquet row count differs from its footer. Results withheld.')
    }
    const [s, t] = profiles.map((row) => Number(row.total))
    if (!s || !t)
      throw new InputError('Both exports must contain data. Empty exports cannot establish a match.')
    let translation
    if (p.crosswalk && crosswalk) {
      progress('Validating identifier crosswalk')
      inputs.push(await fingerprint(crosswalk, signal))
      const input = await bindExport(db, con, 'crosswalk', crosswalk, 'null')
      if (JSON.stringify(input.names) !== JSON.stringify(p.crosswalk.headers))
        throw new InputError('Check the crosswalk CSV or Parquet columns and their order.')
      translation = await checkCrosswalk(con, p, input.sql)
    }
    const { advanced, distributions } = await analyse(con, p, progress)
    const refs = new Map<number, Reference>()
    for (const [i, r] of (p.rules ?? []).entries()) {
      const file = related.get(i)
      if (!needsFile(r.kind) || !file) continue
      const { names, sql } = await bindExport(db, con, 'reference' + i, file, 'null')
      if (
        !names.includes(r.settings.reference) ||
        (r.settings.filter && !names.includes(r.settings.filter))
      )
        throw new InputError('Check related file headers for business rule ' + (i + 1) + '.')
      inputs.push(await fingerprint(file, signal))
      refs.set(i, { headers: names, input: inputs.length, sql })
    }
    const checks = await evaluate(con, p, refs, progress)
    const samples = checks.length
      ? await query(
          con,
          `select * from violations qualify row_number() over(partition by rule_id order by ordinal,observed,detail)<=5 order by rule_id,ordinal,observed,detail`
        )
      : []
    progress('Reconciling records')
    const partition = partitionPlan(Math.max(s, t), plan.width, options.target, plan.storage)
    const { counts, ...metrics } = await compare(con, p, partition.partitions, progress)
    const processing = {
      ...plan,
      ...partition,
      ...metrics,
      elapsedMs: Math.round(performance.now() - start)
    }
    const shared = counts.matched + counts.mismatch
    if (
      shared + counts.missing + counts.unresolvedSource + counts.excluded !== s ||
      shared + counts.unexpected + counts.unresolvedTarget + counts.excess !== t
    )
      throw new InputError('Accounting check failed. Results withheld.')
    const blocking = checks.some((c) => c.status === 'Failed')
    const incomplete = checks.some((c) => !c.applicable)
    const warning = checks.some((c) => c.status === 'Warning')
    const failed = !!counts.exceptions || !!translation?.problems || blocking
    const outcome =
      blocking && !counts.exceptions && !translation?.problems
        ? 'Business rules failed'
        : failed
          ? 'Exceptions found'
          : incomplete
            ? 'Validation incomplete'
            : warning
              ? 'Business rule warnings'
              : checks.length
                ? 'Compared fields match and rules passed'
                : 'All compared fields match'
    const report = {
      inventory: undefined as { name: string; source: string; decision: Decision } | undefined,
      version,
      engine: await db.getVersion(),
      time: new Date().toISOString(),
      inputs,
      project: p,
      processing,
      profiles,
      counts,
      ledger: accounting(counts, s, t),
      translation,
      advanced,
      checks,
      outcome
    }
    // WebAssembly memory cannot shrink. Retire workers after larger jobs.
    if (
      Math.max(s, t) <= 100_000 &&
      metrics.sampledBytes <= 64 * 1024 * 1024 &&
      plan.bytes <= 8 * 1024 * 1024 &&
      !p.rules?.length && !p.crosswalk && !p.profiling
    ) reusable = con
    return {
      report,
      distributions,
      samples,
      state: failed ? 'failed' : incomplete ? 'incomplete' : warning ? 'warning' : 'matched',
      ...investigator(con, p, state),
      close
    }
  } catch (error) {
    close()
    throw error
  }
}
