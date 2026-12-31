import type { Run } from './engine'
import { canonical, digest } from './history'
import {
  current, lineageFor, maxSize, scopes, treatments, type Inventory, type Table
} from './inventory'
import { check, shape, version } from './project'
import { resultIdentity } from './verification'

const format = 'row-muster/batch/1'
const hash = (value: unknown) => digest(canonical(value))
const equal = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))

// Only digests, counts and controlled labels cross the worker boundary into saved evidence.
// Keep neither query handles nor raw values, configuration literals or filenames.
export async function capturePair(report: Run['report']) {
  const identity = await resultIdentity(report)
  const roles = ['source', 'destination']
  if (report.project.crosswalk) roles.push('crosswalk')
  report.checks.forEach((c, i) => {
    if (c.referenceInput) roles.push('rule-' + (i + 1))
  })
  return {
    time: report.time,
    engine: report.engine,
    identity,
    inputs: report.inputs.map(({ bytes, format, sha256Of4MiBBlockDigests }, i) => ({
      role: roles[i], bytes, format, sha256Of4MiBBlockDigests
    })),
    counts: {
      source: Number(report.profiles[0].total),
      destination: Number(report.profiles[1].total),
      ...report.counts
    },
    crosswalkIssues: report.translation?.problems ?? 0,
    rules: report.checks.map(({ applicable, failed, status }) => ({ applicable, failed, status }))
  }
}
export type PairEvidence = Awaited<ReturnType<typeof capturePair>>
export type BatchOutcome = { status: string; detail?: string; result?: PairEvidence }
export type BatchRow = Pick<ReturnType<typeof current>, 'scope' | 'treatment'> & {
  source: string
  destination: string
  decision: string
  mapping: string
  rules: string
  status: string
  result: PairEvidence | null
}
export type Batch = { project: string; name: string; time: string; version: string; rows: BatchRow[] }

export function checkTotals(result: PairEvidence) {
  const count = (s: string) => result.rules.filter(r => r.status === s).length
  return { blocking: count('Failed'), warnings: count('Warning'), unchecked: count('No applicable records') }
}

function completedStatus(result: PairEvidence) {
  const { blocking, unchecked, warnings } = checkTotals(result)
  if (result.counts.exceptions || result.crosswalkIssues || blocking) return 'Exceptions'
  return unchecked ? 'Incomplete' : warnings ? 'Warnings' : 'Matched'
}

function outsideBatch(scope: string, treatment: string) {
  if (scope === 'Out of scope') return 'Excluded'
  if (scope === 'Pending') return 'Pending scope'
  if (['Split', 'Consolidated'].includes(treatment)) return 'Separate lineage'
  if (!['Direct', 'Transformed'].includes(treatment)) return 'Planning only'
}

export async function snapshot(model: Inventory, outcomes: Map<Table, BatchOutcome>): Promise<Batch> {
  const sources = model.tables.filter(t => t.side === 'Source')
  const rows = await Promise.all(sources.map(async t => {
    const d = current(t)
    const outside = outsideBatch(d.scope, d.treatment)
    const outcome = outside ? undefined : outcomes.get(t)
    const { rules = [], ...mapping } = t.mapping ?? { rules: [] }
    const [decision, mappingHash, rulesHash] = await Promise.all([
      hash([d, lineageFor(t, model.lineage) ?? null]), hash(mapping), hash(rules)
    ])
    return {
      source: t.name, destination: d.target, scope: d.scope, treatment: d.treatment,
      decision, mapping: mappingHash, rules: rulesHash,
      status: outside ?? outcome?.status ?? 'Not run', result: outcome?.result ?? null
    }
  }))
  return { project: model.name, name: 'Current batch', time: new Date().toISOString(), version, rows }
}

function valid(ok: unknown) {
  check(ok, 'Invalid batch evidence. Check the original download.')
}
function exact(value: unknown, fields: string) {
  shape(value, fields.split(' '), 'Invalid batch evidence fields.')
}
const label = (s: string) => typeof s === 'string' && !!s.trim() && s === s.trim() &&
  s.length <= 2048 && !/[\r\n\0]/.test(s)
const fingerprint = (s: string) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const number = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0
const timestamp = (s: string) => typeof s === 'string' && Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString() === s

function validatePair(result: PairEvidence) {
  exact(result, 'time engine identity inputs counts crosswalkIssues rules')
  valid(timestamp(result.time) && label(result.engine) && fingerprint(result.identity))
  valid(Array.isArray(result.rules) && result.rules.length <= 50 && number(result.crosswalkIssues))
  for (const rule of result.rules) {
    exact(rule, 'applicable failed status')
    const { applicable, failed, status } = rule
    valid(number(applicable) && number(failed) && failed! <= applicable!)
    valid(!applicable ? status === 'No applicable records' :
      !failed ? status === 'Passed' : ['Failed', 'Warning'].includes(status))
  }
  valid(Array.isArray(result.inputs) && result.inputs.length >= 2 && result.inputs.length <= 53)
  let previous = 0
  result.inputs.forEach((input, i) => {
    exact(input, 'role bytes format sha256Of4MiBBlockDigests')
    valid(['CSV', 'Parquet'].includes(input.format) && number(input.bytes) && input.bytes > 0 &&
      fingerprint(input.sha256Of4MiBBlockDigests))
    if (i < 2) valid(input.role === ['source', 'destination'][i])
    else if (input.role === 'crosswalk') valid(i === 2)
    else {
      valid(typeof input.role === 'string' && /^rule-[1-9]\d?$/.test(input.role))
      const index = Number(input.role.slice(5))
      valid(index > previous && index <= result.rules.length)
      previous = index
    }
  })
  const c = result.counts
  exact(c, 'source destination matched mismatch missing unexpected excess excluded unresolvedSource unresolvedTarget sourceDuplicateKeys targetDuplicateKeys noTranslation ambiguousSource ambiguousTarget exceptions')
  valid(Object.values(c).every(number) && c.source > 0 && c.destination > 0)
  const paired = c.matched + c.mismatch
  valid(paired + c.missing + c.excluded + c.unresolvedSource === c.source &&
    paired + c.unexpected + c.excess + c.unresolvedTarget === c.destination)
  valid(c.exceptions <= c.source + c.destination && c.exceptions >= c.mismatch &&
    (!!c.exceptions === !!(c.mismatch || c.missing || c.unexpected || c.excess ||
      c.unresolvedSource || c.unresolvedTarget)))
  valid(c.sourceDuplicateKeys <= c.source && c.targetDuplicateKeys <= c.destination &&
    c.noTranslation + c.ambiguousSource <= c.unresolvedSource && c.ambiguousTarget <= c.unresolvedTarget)
  valid(result.inputs[2]?.role === 'crosswalk' ||
    !(result.crosswalkIssues || c.noTranslation || c.ambiguousSource || c.ambiguousTarget))
}

function validateBatch(batch: Batch) {
  exact(batch, 'version time project name rows')
  valid(label(batch.version) && timestamp(batch.time) && label(batch.project) && label(batch.name) &&
    batch.name.length <= 120 && Array.isArray(batch.rows) && batch.rows.length)
  const seen = new Set<string>()
  for (const row of batch.rows) {
    exact(row, 'source destination scope treatment decision mapping rules status result')
    valid(label(row.source) && !seen.has(row.source) && (!row.destination || label(row.destination)) &&
      typeof row.destination === 'string' && scopes.includes(row.scope) && treatments.includes(row.treatment))
    if (row.scope === 'Out of scope')
      valid(!row.destination && ['Archived', 'Replaced', 'Undecided'].includes(row.treatment))
    if (row.scope === 'In scope' || row.scope === 'Partial') valid(row.treatment !== 'Archived')
    seen.add(row.source)
    valid([row.decision, row.mapping, row.rules].every(fingerprint))
    const outside = outsideBatch(row.scope, row.treatment)
    if (row.result === null) {
      valid(outside ? row.status === outside : ['Blocked', 'Not run', 'Error', 'Cancelled'].includes(row.status))
    } else {
      valid(!outside && row.destination)
      validatePair(row.result)
      valid(row.status === completedStatus(row.result))
    }
  }
}

export async function saveBatch(batch: Batch) {
  validateBatch(batch)
  const body = { format, ...batch }
  const file = new Blob([JSON.stringify({ ...body, checksum: await hash(body) })], { type: 'application/json' })
  check(file.size <= maxSize, 'Batch evidence exceeds 32 MiB.')
  return file
}

export async function readBatch(file: Blob): Promise<Batch> {
  check(file.size <= maxSize, 'Choose batch evidence up to 32 MiB.')
  const doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
  check(doc?.format === format, 'Unsupported batch format. Choose a saved batch JSON file.')
  const { checksum, ...body } = doc
  const { format: id, ...batch } = body
  validateBatch(batch)
  check(fingerprint(checksum) && checksum === await hash(body), 'Batch checksum mismatch. Use the original file.')
  return batch
}

export function readiness(batch: Batch) {
  const stats = {
    required: 0, completed: 0, matched: 0, excluded: 0, pending: 0, separate: 0,
    blocked: 0, unfinished: 0, partial: 0, source: 0, destination: 0, exceptions: 0,
    crosswalk: 0, blocking: 0, warnings: 0, unchecked: 0, shared: 0, failed: 0
  }
  const targets = new Set<string>()
  for (const row of batch.rows) {
    if (row.scope === 'Out of scope') { stats.excluded++; continue }
    if (row.scope === 'Pending') { stats.pending++; continue }
    stats.required++
    if (row.scope === 'Partial') stats.partial++
    if (row.destination) {
      if (targets.has(row.destination)) stats.shared++
      targets.add(row.destination)
    }
    if (!row.result) {
      if (row.status === 'Blocked') stats.blocked++
      else if (['Separate lineage', 'Planning only'].includes(row.status)) stats.separate++
      else stats.unfinished++
      continue
    }
    stats.completed++
    if (row.status === 'Matched') stats.matched++
    if (row.status === 'Exceptions') stats.failed++
    const { counts, crosswalkIssues } = row.result
    const checks = checkTotals(row.result)
    stats.source += counts.source
    stats.destination += counts.destination
    stats.exceptions += counts.exceptions
    stats.crosswalk += crosswalkIssues
    stats.blocking += checks.blocking
    stats.warnings += checks.warnings
    stats.unchecked += checks.unchecked
  }
  const incomplete = !stats.required || stats.pending || stats.completed !== stats.required || stats.unchecked
  const state = incomplete ? 'Incomplete' : stats.failed ? 'Exceptions' :
    stats.warnings ? 'Needs review' : 'Ready for review'
  return { ...stats, state }
}

// Compare only like-for-like settings. Input changes are expected between rehearsals,
// but always prevent exact verification. Never infer record identity from a count.
function difference(before: BatchRow | undefined, after: BatchRow | undefined, context: string) {
  if (context) return { change: context, verification: context }
  const a = before?.result, b = after?.result
  if (!before || !after) return {
    change: a ? 'Lost coverage' : b ? 'Newly covered' : 'Scope changed',
    verification: 'Coverage changed'
  }
  if (before.scope !== after.scope || before.treatment !== after.treatment ||
      before.destination !== after.destination || before.decision !== after.decision)
    return { change: 'Scope changed', verification: 'Scope changed' }
  if (before.mapping !== after.mapping || before.rules !== after.rules) {
    const reason = before.mapping !== after.mapping ? 'Mapping changed' : 'Rules changed'
    return { change: reason, verification: reason }
  }
  if (after.status === 'Excluded') return { change: 'Excluded', verification: 'Excluded' }
  if (!a || !b) return {
    change: a ? 'Lost coverage' : b ? 'Newly covered' : 'Unassessed',
    verification: a || b ? 'Coverage changed' : 'Unassessed'
  }
  if (a.engine !== b.engine) return { change: 'Version mismatch', verification: 'Version mismatch' }
  const stable = ({ time, ...rest }: PairEvidence) => rest
  const verification = !equal(a.inputs, b.inputs) ? 'Inputs changed' :
    !equal(stable(a), stable(b)) ? 'Outcome changed' : a.time === b.time ? 'Same run' : 'Reproduced'
  const left = checkTotals(a), right = checkTotals(b)
  const deltas = [
    b.counts.exceptions - a.counts.exceptions, b.crosswalkIssues - a.crosswalkIssues,
    right.blocking - left.blocking, right.warnings - left.warnings,
    ...b.rules.map((rule, i) => (rule.failed ?? 0) - (a.rules[i]?.failed ?? 0))
  ]
  const change = left.unchecked || right.unchecked || a.rules.length !== b.rules.length ? 'Unassessed' :
    deltas.some(n => n > 0) ? 'Regression' :
    deltas.some(n => n < 0) ? (after.status === 'Matched' ? 'Resolved' : 'Improved') : 'Same counts'
  return { change, verification }
}

export function compareBatches(baseline: Batch, current: Batch) {
  const context = baseline.version !== current.version ? 'Version mismatch' :
    baseline.project !== current.project ? 'Project mismatch' : ''
  const prior = new Map(baseline.rows.map(row => [row.source, row]))
  const now = new Map(current.rows.map(row => [row.source, row]))
  const rows = Array.from(new Set([...now.keys(), ...prior.keys()]), source => {
    const before = prior.get(source), after = now.get(source)
    return { source, before, after, ...difference(before, after, context) }
  })
  const reproduced = rows.some(row => row.verification === 'Reproduced') &&
    rows.every(row => ['Reproduced', 'Excluded'].includes(row.verification))
  return { rows, reproduced }
}
