import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fixtures } from './fixtures.mjs'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const origin = server.resolvedUrls.local[0]
const dir = await mkdtemp(join(tmpdir(), 'row-muster-large-'))
let browser
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' })
  const p = await browser.newPage()
  p.setDefaultTimeout(90000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await p.context().route('**/*', (route) => {
    const r = route.request()
    if (r.method() === 'GET' && r.url().startsWith(origin)) return route.continue()
    errors.push(r.url())
    return route.abort()
  })
  await p.goto(origin)
  const el = (id) => p.locator('#' + id)
  const click = (id) => el(id).click()
  const text = (id) => el(id).innerText()
  async function save(id) {
    const ready = p.waitForEvent('download')
    await click(id)
    return readFile(await (await ready).path(), 'utf8')
  }
  assert.match(await el('source').getAttribute('accept'), /parquet/)
  assert.match(await el('target').getAttribute('accept'), /parquet/)
  await el('source').setInputFiles({
    name: 'broken.parquet',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('PAR1bad')
  })
  await p.waitForSelector('#status[data-state=error]')
  assert.match(await text('status'), /Parquet/)
  assert.ok(await el('run').isDisabled())
  await fixtures(browser, dir, {
    'links.parquet': "select '00'||i as anchor_1, '00'||i as member_1 from range(1,3) t(i)",
    'lookup.parquet': "select '00'||i as old_id,'00'||i as new_id from range(1,3) t(i)",
    'duplicates.parquet':
      "select 'A' as id, 'East' as campus from range(26000) union all select 'B','West'",
    'nested.parquet': 'select [1,2] as items',
    'students.parquet':
      "select '00'||i as id, 9000000000000000.01::decimal(18,2) as amount,date '2025-01-01' as day,if(i=1,null,'yes') as comment from range(1,3) t(i)",
    'learners.parquet':
      "select '00'||i as id, if(i=1,9000000000000000.01,9000000000000000.02)::decimal(18,2) as amount,date '2025-01-01' as day,if(i=1,null,'yes') as comment from range(2,0,-1) t(i)"
  })
  const upload = async (id, name) => {
    await el(id).setInputFiles(typeof name === 'string' ? join(dir, name) : name)
    await p.waitForSelector('#setup:enabled')
  }
  await upload('source', 'nested.parquet')
  assert.match(await text('status'), /flat Parquet/)
  await upload('source', 'students.parquet')
  await upload('target', 'learners.parquet')
  assert.match(await text('sname'), /Parquet.*2 rows/)
  await el('f0-1').check()
  await el('f1-2').selectOption('Decimal')
  await el('f3-3').check()
  await click('preview')
  await el('previewDialog').waitFor()
  assert.match(await text('previewRows'), /9000000000000000\.01/)
  await p.keyboard.press('Escape')
  await el('profiling').selectOption('mapped')
  await click('profileOnly')
  await el('advancedPanel').waitFor()
  assert.match(await text('advanced'), /amount/)
  assert.ok(await el('results').isHidden())
  async function compare() {
    await el('approve').check()
    await click('run')
    await p.waitForSelector('#status:not([data-state=running])', { timeout: 120000 })
    assert.equal(await el('status').getAttribute('data-state'), 'failed', await text('status'))
    return JSON.parse(await save('json'))
  }
  const report = await compare()
  assert.equal(report.counts.matched, 1)
  assert.equal(report.counts.mismatch, 1)
  assert.equal(report.inputs[0].format, 'Parquet')
  assert.match(await text('issues'), /002/)
  assert.match(await save('csv'), /9000000000000000\.02/)
  const csv = (data) => ({ name: 'input.csv', mimeType: 'text/csv', buffer: Buffer.from(data) })
  await upload(
    'source',
    csv(
      'id,amount,day,comment\n001,9000000000000000.01,2025-01-01,\n002,9000000000000000.01,2025-01-01,yes\n'
    )
  )
  assert.deepEqual((await compare()).counts, report.counts)
  console.log('Parquet validation, mixed inputs, exact decimals and nulls passed')
  await el('translate').check()
  await upload('walkFile', 'lookup.parquet')
  await p.waitForSelector('#walkFile:enabled')
  await p.locator('#walkKeys select').nth(0).selectOption('0')
  await p.locator('#walkKeys select').nth(1).selectOption('1')
  await el('ruleKind').selectOption('Reference exists')
  await click('addRule')
  await el('rule0-reference').fill('old_id')
  await upload('rule0-file', 'lookup.parquet')
  await p.locator('#processing summary').click()
  await el('storageMode').selectOption('rescan')
  const linked = await compare()
  assert.deepEqual(linked.counts, report.counts)
  assert.equal(linked.checks[0].status, 'Passed')
  assert.equal(linked.translation.problems, 0)
  await p.locator('#issues button').first().click()
  await el('evidence').locator('tr').nth(7).waitFor()
  assert.match(await text('evidence'), /9000000000000000\.02/)
  await p.reload()
  await click('showInventory')
  await el('exportsFile').setInputFiles(join(dir, 'students.parquet'))
  await p.waitForFunction(() => !document.getElementById('inventory').inert)
  assert.match(await text('objects'), /students/)
  assert.doesNotMatch(await text('objects'), /students\.parquet/)
  const inventory = JSON.parse(await save('save'))
  assert.equal(inventory.tables[0].rows, 2)
  assert.equal(inventory.tables[0].columns[1].type, 'DECIMAL(18,2)')
  await el('side').selectOption('Destination')
  await el('exportsFile').setInputFiles(join(dir, 'learners.parquet'))
  await p.waitForFunction(() => !document.getElementById('inventory').inert)
  const first = el('objects').locator('tr').first()
  await first.getByText('Scope', { exact: true }).click()
  await el('classification').selectOption('In scope')
  await el('treatment').selectOption('Split')
  await el('destinationTable').selectOption('learners')
  await el('rationale').fill('Check payment links')
  await click('applyScope')
  await first.getByText('Lineage', { exact: true }).click()
  await el('lineageName').fill('Parquet links')
  await el('part1-mode').selectOption('Link file')
  await el('part1-links').setInputFiles(join(dir, 'links.parquet'))
  await el('part0-amount').selectOption('amount')
  await el('part1-amount').selectOption('amount')
  await el('approveLineage').check()
  await click('runLineage')
  await el('stopLineage').waitFor({ state: 'hidden' })
  assert.match(await text('lineageStatus'), /2 records with exceptions/)
  const split = JSON.parse(await save('lineageJson'))
  assert.deepEqual(split.audit, { links: 2, invalid: 0 })
  assert.equal(split.inputs.filter((f) => f.format === 'Parquet').length, 3)
  console.log('Parquet lineage files, explicit links and exact totals passed')
  await p.reload()
  await upload('source', 'duplicates.parquet')
  await upload('target', 'duplicates.parquet')
  await el('f0-1').check()
  await p.locator('#processing summary').click()
  await el('partitionSize').selectOption('25000')
  await el('storageMode').selectOption('rescan')
  assert.match(await text('processingPlan'), /bytes of inputs/)
  assert.match(await text('processingPlan'), /2 partitions/)
  for (const width of [320, 768, 1280]) {
    await p.setViewportSize({ width, height: 960 })
    assert.ok(await el('processing').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    if (process.env.LARGE_SCREENSHOTS)
      await el('processing').screenshot({ path: '../../work/processing-' + width + '.png' })
  }
  const skew = await compare()
  assert.equal(skew.processing.partitions, 2)
  assert.equal(skew.processing.largestKey, 26000)
  assert.equal(skew.processing.storage, 'rescan')
  assert.equal(skew.counts.unresolvedSource, 26000)
  assert.equal(skew.counts.matched, 1)
  assert.match(await text('processingSummary'), /skew/i)
  await el('partitionSize').selectOption('125000')
  await el('storageMode').selectOption('staged')
  assert.ok(await el('results').isHidden())
  const staged = await compare()
  assert.deepEqual(staged.counts, skew.counts)
  assert.equal(staged.processing.partitions, 1)
  assert.equal(staged.processing.storage, 'staged')
  await click('run')
  await click('cancel')
  await p.waitForSelector('#status[data-state=error]')
  assert.match(await text('status'), /Cancelled/)
  assert.ok(await el('results').isHidden())
  assert.equal(await p.evaluate(async () => (await navigator.storage.estimate()).usage), 0)
  console.log('Parquet crosswalk, inventory, key skew and storage invariance passed')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
  await rm(dir, { recursive: true, force: true })
}
