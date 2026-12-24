export interface Finding {
  check: string
  key: (string | null)[]
  category: string
  evidence: string[]
}
export interface Assessment {
  name: string
  signature: string
  status: string
  complete: boolean
}
export interface Snapshot {
  name: string
  subject: string
  time: string
  version: string
  engine: string
  inputs: string[]
  summary: string
  checks: Assessment[]
  findings: Finding[]
  passed: string[]
  outside: string[]
}
export const dispositions = ['Investigate', 'Fix planned', 'Accept exception', 'Reopen'] as const
export type Review = {
  run: number
  id: string
  at: string
  owner: string
  reason: string
  decision: (typeof dispositions)[number]
}
export type HistoryBook = { series: string; runs: Snapshot[]; decisions: Review[] }
export const changes = [
  'New',
  'Recurring',
  'Changed',
  'Resolved',
  'Reintroduced',
  'Unassessed',
  'Out of scope'
] as const
export type Change = {
  state: (typeof changes)[number]
  finding: Finding
  before?: Finding
  after?: Finding
  reason: string
}
export const findingId = (f: Finding) => JSON.stringify([f.check, f.key, f.category])
export const identified = (f: Finding) => f.key.every((k) => k?.trim())
export const checkIndex = (s: Snapshot) => new Map(s.checks.map((c) => [c.name, c]))
export const comparable = (a?: Assessment, b?: Assessment) =>
  !!a?.complete && !!b?.complete && a.signature === b.signature

// Carry open findings through gaps in coverage. Only a demonstrated pass breaks recurrence.
export function lastSeen(runs: Snapshot[], end: number) {
  const known = new Map<string, { finding: Finding; check: Assessment; closed: boolean }>()
  for (let i = 0; i <= end; i++) {
    const run = runs[i],
      checks = checkIndex(run)
    for (const f of run.findings)
      known.set(findingId(f), { finding: f, check: checks.get(f.check)!, closed: false })
    for (const id of run.passed) known.get(id)!.closed = true
  }
  return known
}

/** Compare selected endpoints, retaining unresolved evidence from earlier rehearsals. */
export function compareRuns(runs: Snapshot[], base: number, current: number): Change[] {
  const old = lastSeen(runs, base),
    run = runs[current]
  const baseline = base < 0 ? undefined : checkIndex(runs[base])
  const checks = checkIndex(run)
  const now = new Map(run.findings.map((f) => [findingId(f), f]))
  const intermediate = new Set<string>()
  for (let i = base + 1; i < current; i++) {
    const verified = checkIndex(runs[i])
    for (const id of runs[i].passed) {
      const f = now.get(id)
      if (f && comparable(verified.get(f.check), checks.get(f.check))) intermediate.add(id)
    }
  }
  const passed = new Set(run.passed),
    outside = new Set(run.outside)
  const rows: Change[] = []
  for (const id of new Set([...old.keys(), ...now.keys()])) {
    const prior = old.get(id),
      after = now.get(id)
    if (prior?.closed && !after) continue
    const before = prior?.finding
    const finding = after ?? before!
    const check = checks.get(finding.check)
    const add = (state: Change['state'], reason: string) =>
      rows.push({ state, finding, before, after, reason })
    if (!identified(finding)) add('Unassessed', 'Missing business identity')
    else if (outside.has(id)) add('Out of scope', 'Excluded by the current scope decision')
    else if (!check?.complete) add('Unassessed', check?.status ?? 'Check removed')
    else if (baseline && !comparable(prior?.check ?? baseline.get(finding.check), check))
      add('Unassessed', 'Check changed or earlier coverage unavailable')
    else if (!after) {
      if (passed.has(id)) add('Resolved', 'Verified against the current data')
      else add('Unassessed', 'No verified result for this key')
    } else if (prior?.closed || intermediate.has(id))
      add('Reintroduced', 'Previously verified as resolved')
    else if (!prior) add('New', baseline ? 'First seen against baseline' : 'First observation')
    else if (JSON.stringify(before!.evidence) !== JSON.stringify(after.evidence))
      add('Changed', 'Different evidence for the same finding')
    else add('Recurring', 'Same finding and evidence')
  }
  return rows
}

// Object insertion order in imported projects does not change the meaning of a check.
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)])
    )
  return value
}

export async function digest(value: unknown) {
  const data = new TextEncoder().encode(JSON.stringify(value))
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
const format = 'row-muster-run/1'
export class HistoryFormatError extends Error {}
export const maxHistory = 32 * 1024 * 1024
export async function archive(book: HistoryBook) {
  return JSON.stringify({ format, book, checksum: await digest(book) })
}

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid rehearsal history')
}
function shape(value: object, keys: string) {
  const fields = keys.split(' ')
  requireValid(
    value && Object.keys(value).length === fields.length && fields.every((k) => Object.hasOwn(value, k))
  )
}
const label = (x: unknown) => typeof x === 'string' && x.trim() && !/[\r\n\0]/.test(x)
const hash = (x: string) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)
const date = (x: string) => label(x) && new Date(x).toISOString() === x

/** Validate the complete document before replacing a session. The checksum detects accidental edits. */
export async function readHistory(text: string): Promise<HistoryBook> {
  requireValid(new Blob([text]).size <= maxHistory)
  const data = JSON.parse(text)
  if (data?.format !== format)
    throw new HistoryFormatError('Unsupported history format. Choose a row-muster-run/1 rehearsal history.')
  shape(data, 'format book checksum')
  const book: HistoryBook = data.book
  requireValid(data.checksum === (await digest(book)))
  shape(book, 'series runs decisions')
  requireValid(
    label(book.series) && Array.isArray(book.runs) && book.runs.length && Array.isArray(book.decisions)
  )
  const titles = new Set<string>()
  const observed = new Map<string, Assessment>()
  const ids = book.runs.map((r, i) => {
    shape(r, 'subject name version engine inputs time summary checks findings passed outside')
    requireValid(
      [r.name, r.version, r.subject, r.engine, r.summary].every(label) &&
        r.subject === book.runs[0].subject &&
        !titles.has(r.name) &&
        date(r.time) &&
        (!i || r.time > book.runs[i - 1].time)
    )
    titles.add(r.name)
    requireValid(
      Array.isArray(r.inputs) &&
        r.inputs.length >= 2 &&
        r.inputs.every(hash) &&
        Array.isArray(r.checks) &&
        r.checks.length &&
        Array.isArray(r.findings) &&
        Array.isArray(r.passed) &&
        Array.isArray(r.outside)
    )
    const checks = checkIndex(r)
    requireValid(checks.size === r.checks.length)
    for (const c of r.checks) {
      shape(c, 'name signature status complete')
      requireValid(
        label(c.name) && label(c.status) && typeof c.complete === 'boolean' && hash(c.signature)
      )
    }
    const present = new Set<string>()
    for (const f of r.findings) {
      shape(f, 'check key category evidence')
      requireValid(
        checks.has(f.check) &&
          label(f.category) &&
          Array.isArray(f.key) &&
          f.key.length &&
          f.key.every((k) => k === null || typeof k === 'string') &&
          Array.isArray(f.evidence) &&
          f.evidence.length &&
          f.evidence.every((x) => typeof x === 'string')
      )
      const id = findingId(f)
      requireValid(!present.has(id))
      present.add(id)
      observed.set(id, checks.get(f.check)!)
    }
    const absent = new Set([...r.outside, ...r.passed])
    requireValid(absent.size === r.outside.length + r.passed.length)
    for (const id of absent) requireValid(!present.has(id) && observed.has(id))
    for (const id of r.passed) {
      const prior = observed.get(id)!
      requireValid(comparable(prior, checks.get(prior.name)))
    }
    return present
  })
  for (const d of book.decisions) {
    shape(d, 'run id at owner reason decision')
    requireValid(
      Number.isInteger(d.run) &&
        ids[d.run]?.has(d.id) &&
        date(d.at) &&
        label(d.owner) &&
        label(d.reason) &&
        dispositions.includes(d.decision)
    )
  }
  return book
}
