import assert from 'node:assert/strict'
import { compareRuns, findingId, readHistory, archive } from '../src/history.ts'

const check = { name: 'Source', signature: 'a'.repeat(64), status: 'Compared', complete: true }
const issue = (id, value = '10') => ({
  check: 'Source',
  key: [id, '01'],
  category: 'Mismatch · Balance',
  evidence: [value]
})
function run(i, findings, passed = [], checks = [check]) {
  return {
    name: 'Run ' + i,
    time: new Date(i).toISOString(),
    version: '0.6.0',
    engine: 'test',
    subject: 'Students',
    inputs: ['b'.repeat(64), 'c'.repeat(64)],
    summary: 'Compared',
    checks,
    findings,
    passed,
    outside: []
  }
}
const a = run(
  1,
  ['a', 'b', 'c', 'd', 'e'].map((k) => issue(k))
)
const b = run(2, [issue('a'), issue('b', '11'), issue('f')], [findingId(issue('c'))])
b.outside.push(findingId(issue('e')))
const states = (...runs) =>
  Object.fromEntries(
    compareRuns(runs, runs.length - 2, runs.length - 1).map((d) => [d.finding.key[0], d.state])
  )
assert.deepEqual(states(a, b), {
  a: 'Recurring',
  b: 'Changed',
  c: 'Resolved',
  d: 'Unassessed',
  e: 'Out of scope',
  f: 'New'
})
const c = run(3, [issue('c')])
assert.equal(states(a, b, c).c, 'Reintroduced')
assert.equal(compareRuns([a, b, c], 0, 2).find((d) => d.finding.key[0] === 'c').state, 'Reintroduced')
assert.equal(states(a, b, c).d, 'Unassessed')
assert.equal(states(a, run(2, [], [], [])).a, 'Unassessed')
assert.equal(
  states(a, run(2, [issue('a')], [], [{ ...check, signature: 'd'.repeat(64) }])).a,
  'Unassessed'
)
assert.equal(states(a, run(2, [], [], [{ ...check, complete: false }])).a, 'Unassessed')
assert.equal(states(run(1, [issue('')]), run(2, [issue('')]))[''], 'Unassessed')
assert.notEqual(
  findingId({ ...issue('a'), key: ['a/b', 'c'] }),
  findingId({ ...issue('a'), key: ['a', 'b/c'] })
)
const book = { series: 'School', runs: [a, b], decisions: [] }
const encoded = await archive(book)
await assert.rejects(readHistory(encoded.replace('row-muster-run/1', 'row-muster-run/2')), /Unsupported history format/)
assert.deepEqual(await readHistory(encoded), book)
await assert.rejects(readHistory(encoded.replace('School', 'Other')))
await assert.rejects(readHistory(await archive({ ...book, runs: [a, a] })))
await assert.rejects(readHistory(await archive({ ...book, decisions: [{ run: 0 }] })))
await assert.rejects(
  readHistory(await archive({ ...book, runs: [a, { ...b, passed: [findingId(issue('a'))] }] }))
)
console.log('Rehearsal classifications, history validation and integrity passed')
