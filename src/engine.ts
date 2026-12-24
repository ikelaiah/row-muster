import { evaluate, failures, rawTable, ruleEvidence, type Reference } from './rules'
import { analyse } from './profiling'
import { needsFile } from './project'
import type { Decision } from './inventory'
import * as duckdb from '@duckdb/duckdb-wasm'
import wasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'
import workerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'
import {
  args,
  complex,
  sourceName,
  codes,
  headers,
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
    sha256Of4MiBBlockDigests: Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')
  }
}

// Retain raw records for inspection, but release matched intermediate values after each batch.
async function compare(con: Connection, p: Project, rows: number, progress: (s: string) => void) {
  const targetBatchSize = 125_000
  const batches = Math.ceil(rows / targetBatchSize)
  for (let batch = 0; batch < batches; batch++) {
    progress(`Reconciling key groups · ${batch + 1} of ${batches}`)
    await con.query(ledger(p, batch, batches))
    const write = (name: string) => (batch ? 'insert into ' + name : 'create temp table ' + name + ' as')
    await con.query(`${write('tally')} select status,sum(sc)::double as s,sum(tc)::double as t,
      sum(ec)::double as e,count(*) filter(sc+ec>1) as sd,count(*) filter(tc>1) as td,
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
  return counts
}

export function accounting(
  c: Awaited<ReturnType<typeof compare>>,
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

function investigator(con: Connection, p: Project) {
  const ids = keys(p).map((i) => 'r' + i)
  const searchable = p.crosswalk ? [...ids, ...keys(p).map((i) => 'original' + i)] : ids
  const order = ' order by ' + [...searchable, 'status', 'sc', 'tc'].join(',')
  return {
    async *coverage(side: 0 | 1) {
      const reader = await con.send(`select ${ids.join(',')},omitted from ${rawTable(p, side)}`)
      for await (const batch of reader) for (const row of batch) yield row.toJSON() as Row
    },
    ruleEvidence: (index: number) => ruleEvidence(con, p, index),
    async *validLinks() {
      const reader = await con.send("select * from links where issue=''")
      for await (const batch of reader) for (const row of batch) yield row.toJSON() as Row
    },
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
      return query(
        con,
        `select * from ledger where ${condition}${search ? ' and (' + filter + ')' : ''}
        ${order} limit ${limit + 1} offset ${offset}`,
        args
      )
    },
    async evidence(side: Side, r: Row, offset: number) {
      if (side === 'src' ? Number(r.sc) + Number(r.ec) === 0 : r.tc === 0) return []
      const fields = mapped(p).map((i) => invalid(p, i) + ' as invalid' + i)
      return query(
        con,
        `select *,${fields.join(',')} from ${side}
        where ${ids.map((id) => id + ' is not distinct from ?').join(' and ')}
        ${p.crosswalk ? ' and lane=' + Number(r.lane) : ''} order by ordinal limit ${limit + 1} offset ${offset}`,
        identity(p, r)
      )
    },
    async links(offset: number) {
      if (!p.crosswalk) return []
      return query(con, linkRows(p) + ' limit ' + (limit + 1) + ' offset ' + offset)
    },
    async *badLinks() {
      if (!p.crosswalk) return
      const reader = await con.send(linkRows(p))
      for await (const batch of reader) for (const row of batch) yield row.toJSON() as Row
    },
    async *exceptions() {
      const reader = await con.send('select * from ledger where ' + exceptional + order)
      for await (const batch of reader) for (const row of batch) yield row.toJSON() as Row
    }
  }
}

export function database() {
  return new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(workerUrl))
}

export async function connect(db: duckdb.AsyncDuckDB, p?: Project) {
  await db.instantiate(wasm)
  await db.open({ path: ':memory:', query: { castBigIntToDouble: true } })
  const con = await db.connect()
  await con.query(
    "set memory_limit='1200MB'; set temp_directory=''; set autoinstall_known_extensions=false; set autoload_known_extensions=false"
  )
  if (p) await parameters(con, p)
  return con
}
export async function preview(file: File, project: Project) {
  const p = structuredClone(project)
  delete p.crosswalk
  validate(p, true)
  if (!mapped(p).length) throw new InputError('Map at least one field first.')
  const db = database()
  try {
    const con = await connect(db, p)
    await db.registerFileHandle('src.csv', file, duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, true)
    await con.query(stage(p, 'src', true))
    const fields = mapped(p).map((i) => invalid(p, i) + ' as invalid' + i)
    return (await con.query('select *, ' + fields.join(',') + ' from src order by ordinal'))
      .toArray()
      .map((r) => r.toJSON() as Row)
  } finally {
    await db.terminate()
  }
}
async function stageExport(db: duckdb.AsyncDuckDB, con: Connection, p: Project, file: File, side: Side) {
  if (JSON.stringify(await headers(file)) !== JSON.stringify(p.headers[side === 'src' ? 0 : 1]))
    throw new InputError('The export headers differ from the project. Check column names and order.')
  await db.registerFileHandle(side + '.csv', file, duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, true)
  await con.query(stage(p, side))
}

export async function profileOnly(
  files: Pair<File>,
  project: Project,
  signal: AbortSignal,
  progress: (s: string) => void
) {
  const p = structuredClone(project)
  delete p.crosswalk
  delete p.rules
  p.exclude = null
  validate(p, true)
  signal.throwIfAborted()
  const db = database()
  const stop = () => {
    void db.terminate()
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const con = await connect(db, p)
    await stageExport(db, con, p, files[0], 'src')
    await stageExport(db, con, p, files[1], 'dst')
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
  related: ReadonlyMap<number, File> = new Map()
) {
  const p = validate(structuredClone(project))
  if (
    p.crosswalk &&
    (!crosswalk || JSON.stringify(await headers(crosswalk)) !== JSON.stringify(p.crosswalk.headers))
  )
    throw new InputError('Bind the crosswalk CSV with the saved columns in their original order.')
  signal.throwIfAborted()
  if (!crypto.subtle) throw new InputError('Use localhost or HTTPS for file fingerprinting.')
  const db = database()
  let closed = false
  function close() {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', close)
    void db.terminate()
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    const con = await connect(db, p)
    const profiles: Row[] = []
    const inputs = []
    for (const [index, side] of (['src', 'dst'] as const).entries()) {
      const file = files[index]
      progress(index ? 'Reading destination' : 'Reading source')
      inputs.push(await fingerprint(file, signal))
      await stageExport(db, con, p, file, side)
      profiles.push((await con.query(profile(p, side))).get(0)!.toJSON())
    }
    const [s, t] = profiles.map((row) => Number(row.total))
    if (!s || !t)
      throw new InputError('Both exports must contain data. Empty exports cannot establish a match.')
    let translation
    if (p.crosswalk && crosswalk) {
      progress('Validating identifier crosswalk')
      inputs.push(await fingerprint(crosswalk, signal))
      await db.registerFileHandle(
        'crosswalk.csv',
        crosswalk,
        duckdb.DuckDBDataProtocol.BROWSER_FILEREADER,
        true
      )
      translation = await checkCrosswalk(con, p)
    }
    const { advanced, distributions } = await analyse(con, p, progress)
    const refs = new Map<number, Reference>()
    for (const [i, r] of (p.rules ?? []).entries()) {
      const file = related.get(i)
      if (!needsFile(r.kind) || !file) continue
      const names = await headers(file)
      if (
        !names.includes(r.settings.reference) ||
        (r.settings.filter && !names.includes(r.settings.filter))
      )
        throw new InputError('Check related CSV headers for business rule ' + (i + 1) + '.')
      await db.registerFileHandle(
        'reference' + i + '.csv',
        file,
        duckdb.DuckDBDataProtocol.BROWSER_FILEREADER,
        true
      )
      inputs.push(await fingerprint(file, signal))
      refs.set(i, { headers: names, input: inputs.length })
    }
    const checks = await evaluate(con, p, refs, progress)
    const samples = checks.length
      ? await query(
          con,
          `select * from violations qualify row_number() over(partition by rule_id order by ordinal,observed,detail)<=5 order by rule_id,ordinal,observed,detail`
        )
      : []
    progress('Reconciling records')
    const counts = await compare(con, p, Math.max(s, t), progress)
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
      profiles,
      counts,
      ledger: accounting(counts, s, t),
      translation,
      advanced,
      checks,
      outcome
    }
    return {
      report,
      distributions,
      samples,
      failures: () => failures(con),
      state: failed ? 'failed' : incomplete ? 'incomplete' : warning ? 'warning' : 'matched',
      ...investigator(con, p),
      close
    }
  } catch (error) {
    close()
    throw error
  }
}
