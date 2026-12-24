import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { downloadText } from './download.mjs'
import { contract } from './contract.mjs'

// The expected ledger is calculated without the production engine. Keys in this fixture are unique.
const source = [
  ['001', 100],
  ['002', 200],
  ['003', 300],
  ['004', 400]
]
const moved = [
  ['004', 400],
  ['002', 201],
  ['005', 300],
  ['001', 100]
]
const csv = (rows) =>
  'id,amount\n' + rows.map(([id, cents]) => id + ',' + (cents / 100).toFixed(2)).join('\n')
const guide = (await readFile('docs/user-guide.md', 'utf8'))
  .split('### Try four records')[1]
  .split('### Check an inventory')[0]
const samples = [...guide.matchAll(/```csv\r?\n([\s\S]*?)\r?\n```/g)].map((m) =>
  m[1].replaceAll('\r', '')
)
assert.deepEqual(samples, [csv(source), csv(moved)])
function reference(rows, tolerance) {
  const remaining = new Map(rows)
  const counts = { matched: 0, mismatch: 0, missing: 0, unexpected: 0 }
  for (const [id, cents] of source) {
    if (!remaining.has(id)) counts.missing++
    else if (Math.abs(cents - remaining.get(id)) <= tolerance) counts.matched++
    else counts.mismatch++
    remaining.delete(id)
  }
  counts.unexpected = remaining.size
  return counts
}
const hash = (data) => createHash('sha256').update(data).digest()
// Implement the documented ordering independently of the browser code.
const fingerprint = (value) =>
  hash(
    JSON.stringify(value, (_, obj) =>
      obj && typeof obj === 'object' && !Array.isArray(obj)
        ? Object.fromEntries(
            Object.keys(obj)
              .sort()
              .map((k) => [k, obj[k]])
          )
        : obj
    )
  ).toString('hex')
function withIntegrity(report) {
  const { time, processing, ...stable } = report
  const body = {
    format: 'row-muster/result/1',
    formatVersion: '1.0.0',
    kind: 'pair',
    ...report,
    identity: fingerprint(stable)
  }
  return { ...body, checksum: fingerprint(body) }
}
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const origin = server.resolvedUrls.local[0]
let browser
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' })
  const p = await browser.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route('**/*', (route) => {
    const req = route.request()
    if (req.method() === 'GET' && req.url().startsWith(origin)) return route.continue()
    errors.push(req.url())
    return route.abort()
  })
  const el = (id) => p.locator('#' + id)
  const upload = async (id, data) => {
    const json = typeof data !== 'string'
    await el(id).setInputFiles({
      name: id + (json ? '.json' : '.csv'),
      mimeType: json ? 'application/json' : 'text/csv',
      buffer: Buffer.from(json ? JSON.stringify(data) : data)
    })
    await p.waitForSelector('#setup:enabled')
  }
  const run = async (rows, tolerance = 0) => {
    await el('approve').check()
    await el('run').click()
    await el('results').waitFor({ timeout: 90000 })
    const doc = JSON.parse(await downloadText(p, 'json'))
    for (const [key, n] of Object.entries(reference(rows, tolerance)))
      assert.equal(doc.counts[key], n, key)
    assert.deepEqual(doc.ledger.at(-1), ['Total', source.length, rows.length])
    assert.equal(doc.format, 'row-muster/result/1')
    assert.equal(doc.formatVersion, '1.0.0')
    assert.equal(doc.kind, 'pair')
    assert.equal(doc.version, '1.1.0')
    assert.equal(doc.inputs[1].sha256Of4MiBBlockDigests, hash(hash(csv(rows))).toString('hex'))
    return doc
  }
  await p.goto(origin)
  assert.equal(await p.locator('header small').innerText(), 'v1.1.0')
  const schema = 'row-muster-1.0.0.schema.json'
  const served = await p.request.get(origin + schema)
  assert.equal(served.status(), 200)
  assert.deepEqual(await served.body(), await readFile('public/' + schema))
  await upload('source', csv(source))
  await upload('target', csv(moved))
  await el('f0-1').check()
  await el('f1-2').selectOption('Decimal')
  await p.getByLabel('Absolute tolerance amount').fill('0')
  const project = JSON.parse(await downloadText(p, 'save'))
  const first = await run(moved)
  const { format, formatVersion, kind, identity, checksum, ...details } = first
  assert.deepEqual(withIntegrity(details), first)
  assert.throws(
    () => contract({ ...project, fields: [{ ...project.fields[0], op: 'Execute' }] }),
    assert.AssertionError
  )
  assert.throws(() => contract({ ...first, kind: 'lineage' }), assert.AssertionError)
  assert.throws(() => contract({ ...first, checksum: 'invalid' }), assert.AssertionError)
  assert.equal(first.outcome, 'Exceptions found')
  if (process.env.REVIEW_SCREENSHOTS) {
    await p.setViewportSize({ width: 1280, height: 900 })
  }
  console.log('Independent ledger and input fingerprint passed')
  const check = async (data, expected) => {
    await el('verifyPairFile').setInputFiles({
      name: 'earlier.json',
      mimeType: 'application/json',
      buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data))
    })
    await p.waitForFunction(() => !document.getElementById('verifyPair').disabled)
    assert.match(await el('verifyPairStatus').innerText(), expected)
  }
  await p.reload()
  await upload('project', project)
  await upload('source', csv(source))
  await upload('target', csv(moved))
  await p.locator('#processing summary').click()
  await el('storageMode').selectOption('rescan')
  const repeated = await run(moved)
  assert.notEqual(first.time, repeated.time)
  assert.notEqual(first.processing.storage, repeated.processing.storage)
  assert.equal(first.identity, repeated.identity)
  assert.notEqual(first.checksum, repeated.checksum)
  const chooser = p.waitForEvent('filechooser')
  await el('verifyPair').press('Enter')
  assert.equal(await (await chooser).element().getAttribute('id'), 'verifyPairFile')
  await check(Object.fromEntries(Object.entries(first).reverse()), /Run reproduced.*Exceptions found/)
  if (process.env.REVIEW_SCREENSHOTS) {
    await el('verifyPairStatus').evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await p.screenshot({ path: '../../work/rerun.png' })
  }
  await check(
    withIntegrity({ ...details, outcome: 'All compared fields match' }),
    /Reported results differ/
  )
  await check(withIntegrity({ ...details, version: '9.9.9' }), /version differs/)
  await check(withIntegrity({ ...details, version: '1.0.0' }), /version differs/)
  await check(
    withIntegrity({ ...details, processing: { ...details.processing, storage: 'other' } }),
    /Invalid processing/
  )
  await check({ ...first, counts: { ...first.counts, matched: 4 } }, /checksum mismatch/)
  await check({ ...first, formatVersion: '2.0.0' }, /Unsupported result format/)
  await check({ ...details, version: '0.9.0' }, /Unsupported result format/)
  await check(project, /Unsupported result format/)
  await check('{', /Unable to process/)
  assert.deepEqual(JSON.parse(await downloadText(p, 'json')), repeated)
  await check(first, /Run reproduced/)
  await upload('project', { ...project, format: 'row-muster/3' })
  assert.match(await el('status').innerText(), /Unsupported project format/)
  const unknown = structuredClone(project)
  unknown.fields[1].op = 'Unknown operation'
  await upload('project', unknown)
  assert.match(await el('status').innerText(), /unsupported transformation/)
  await upload('project', JSON.stringify(project).padEnd(2 ** 20 + 1))
  assert.match(await el('status').innerText(), /exceeds 1 MiB/)
  assert.deepEqual(JSON.parse(await downloadText(p, 'json')), repeated)
  console.log(
    'Fresh session and rescan reproduced the earlier exceptions. Invalid files left the run intact.'
  )

  await p.getByLabel('Absolute tolerance amount').fill('0.01')
  assert.ok(await el('results').isHidden())
  assert.equal(await el('verifyPairStatus').textContent(), '')
  const relaxed = await run(moved, 1)
  assert.notEqual(first.identity, relaxed.identity)
  await check(first, /Configuration or scope differs/)
  await p.getByLabel('Absolute tolerance amount').fill('0')
  const reordered = moved.toReversed()
  await upload('target', csv(reordered))
  const different = await run(reordered)
  assert.deepEqual(different.counts, first.counts)
  await check(first, /Inputs differ/)
  await upload('target', csv(source))
  const corrected = await run(source)
  assert.equal(corrected.outcome, 'All compared fields match')
  await check(first, /Inputs differ/)
  await check(corrected, /Run reproduced.*All compared fields match/)
  assert.deepEqual(errors, [])
  console.log('Changed tolerances, reordered records and corrected destination passed')
} finally {
  await browser?.close()
  await server.close()
}
