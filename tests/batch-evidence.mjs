import assert from 'node:assert/strict'
import { runnerImport } from 'vite'
import { canonical, digest } from '../src/history.ts'
import { contract } from './contract.mjs'

const { module: { readBatch, saveBatch, readiness, compareBatches, snapshot, capturePair } } =
  await runnerImport('./src/batch-evidence.ts')
const { module: { sisDemo } } = await runnerImport('./src/sis-demo.ts')
const { project } = sisDemo(1)
const inputs = [1, 2, 3, 4].map(i => ({
  format: 'CSV', bytes: 120, sha256Of4MiBBlockDigests: String(i).repeat(64)
}))
const report = {
  project: project.tables[0].mapping,
  version: '1.4.0', engine: 'v1.4.3', time: new Date(1).toISOString(),
  inputs, profiles: [{ total: 2 }, { total: 2 }],
  counts: {
    matched: 2, mismatch: 0, missing: 0, unexpected: 0, excess: 0, excluded: 0, unresolvedSource: 0,
    unresolvedTarget: 0, sourceDuplicateKeys: 0, targetDuplicateKeys: 0, noTranslation: 0,
    ambiguousSource: 0, ambiguousTarget: 0, exceptions: 0
  },
  checks: [{ name: 'PRIVATE', applicable: 2, failed: 0, status: 'Passed', referenceInput: 4 }]
}
const result = await capturePair(report)
assert.deepEqual(result.inputs.map(i => i.role), ['source', 'destination', 'crosswalk', 'rule-1'])
const initial = await snapshot(project, new Map([[project.tables[0], { status: 'Matched', result }]]))
assert.equal(readiness(initial).state, 'Incomplete')
const base = { ...initial, rows: initial.rows.slice(0, 1) }
const clean = await saveBatch(base)
const doc = contract(JSON.parse(await clean.text()))
assert.doesNotMatch(await clean.text(), /PRIVATE|surname|\.csv/)
assert.deepEqual(await readBatch(clean), base)
assert.equal(readiness(base).state, 'Ready for review')
const rerun = structuredClone(base)
rerun.rows[0].result.time = new Date(2).toISOString()
assert.ok(compareBatches(base, rerun).reproduced)
assert.ok(!compareBatches(base, base).reproduced)
const change = (modify, baseline = base) => {
  const next = structuredClone(rerun)
  modify(next.rows[0], next)
  return compareBatches(baseline, next).rows[0]
}
for (const input of [0, 1, 2, 3]) {
  const diff = change(r => { r.result.inputs[input].sha256Of4MiBBlockDigests = 'f'.repeat(64) })
  assert.equal(diff.verification, 'Inputs changed')
  assert.equal(diff.change, 'Same counts')
}
assert.equal(change(r => { r.result.identity = '7'.repeat(64) }).verification, 'Outcome changed')
assert.equal(change(r => { r.rules = 'b'.repeat(64) }).change, 'Rules changed')
assert.equal(change(r => { r.mapping = 'a'.repeat(64) }).verification, 'Mapping changed')
assert.equal(change(r => { r.destination = 'dest2' }).change, 'Scope changed')
assert.equal(change(r => { r.result.engine = 'older' }).verification, 'Version mismatch')
assert.equal(change((r, b) => { b.version = '9.0.0' }).verification, 'Version mismatch')
assert.equal(change((r, b) => { b.project = 'Different' }).verification, 'Project mismatch')
const other = structuredClone(rerun)
other.rows[0].source = 'OTHER'
const renamed = compareBatches(base, other)
assert.deepEqual(renamed.rows.map(r => r.change), ['Newly covered', 'Lost coverage'])
assert.ok(!renamed.reproduced)
const combined = { ...base, rows: [...base.rows, ...other.rows] }
assert.equal(readiness(combined).shared, 1)
for (const status of ['Blocked', 'Not run', 'Cancelled', 'Error']) {
  const missing = { ...base, rows: [{ ...base.rows[0], result: null, status }] }
  assert.equal(readiness(missing).state, 'Incomplete')
  assert.equal(compareBatches(base, missing).rows[0].change, 'Lost coverage')
  assert.equal(compareBatches(missing, missing).reproduced, false)
  await readBatch(await saveBatch(missing))
}
for (const [scope, treatment, expected] of [
  ['Pending', 'Undecided', 'Pending scope'], ['Out of scope', 'Archived', 'Excluded'],
  ['In scope', 'Split', 'Separate lineage'], ['Partial', 'Consolidated', 'Separate lineage'],
  ['In scope', 'Replaced', 'Planning only']
]) {
  const model = structuredClone(project)
  Object.assign(model.tables[0].history[0], { scope, treatment, target: '' })
  const b = await snapshot(model, new Map())
  assert.equal(b.rows[0].status, expected)
  const mixed = { ...b, rows: [b.rows[0], other.rows[0]] }
  assert.equal(readiness(mixed).state, expected === 'Excluded' ? 'Ready for review' : 'Incomplete')
  await readBatch(await saveBatch(mixed))
}
for (const [status, rule, expected] of [
  ['Exceptions', 'Failed', 'Exceptions'], ['Warnings', 'Warning', 'Needs review'],
  ['Incomplete', 'No applicable records', 'Incomplete']
]) {
  const changed = structuredClone(rerun)
  changed.rows[0].status = status
  const n = status === 'Incomplete' ? 0 : 1
  changed.rows[0].result.rules = [{ status: rule, failed: n, applicable: n }]
  assert.equal(readiness(changed).state, expected)
  assert.equal(compareBatches(base, changed).rows[0].change, n ? 'Regression' : 'Unassessed')
  await readBatch(await saveBatch(changed))
}
const bytes = value => new Blob([JSON.stringify(value)])
await assert.rejects(readBatch(bytes({ ...doc, name: 'Tampered' })), /checksum/)
await assert.rejects(readBatch(bytes({ ...doc, format: 'row-muster\/batch\/2' })), /Unsupported/)
await assert.rejects(readBatch({size: 32 * 1024 * 1024 + 1}), /32 MiB/)
for (const modify of [
  (row, body) => body.rows.push(row),
  row => { row.result.counts.source++ },
  row => { row.result.counts.excess = -1 },
  row => { row.result.inputs[0].role = 'destination' },
  row => { row.result.inputs[3].role = 'rule-2' },
  row => { row.result.raw = 'unrecognised' },
  row => { row.status = 'Blocked' },
  row => { Object.assign(row, { result: null, scope: 'Out of scope', status: 'Excluded' }) },
  row => { row.result.rules[0].status = 'Warning' },
  row => { row.result.crosswalkIssues = 1 },
  row => { row.result.time = 'invalid' },
  row => { row.mapping = 'xyz' }
]) {
  const { checksum, ...body } = structuredClone(doc)
  modify(body.rows[0], body)
  await assert.rejects(readBatch(bytes({ ...body, checksum: await digest(canonical(body)) })), /Invalid/)
}
console.log('Batch evidence integrity, coverage, changed dependencies, rules and rehearsal comparison passed')
