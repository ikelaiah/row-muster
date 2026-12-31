import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { downloadText } from './download.mjs'

const table = (side, name) => ({
  name, side, rows: null, history: [], mapping: null,
  columns: ['id', 'value'].map(name => ({ name, type: '', key: '', constraint: '', reference: '' }))
})
const pairs = ['People', 'Broken', 'Partial', 'Missing', 'Draft', 'Lookup', 'Excluded']
const tables = []
for (const name of pairs) {
  const src = table('Source', name)
  const dst = table('Destination', name + '_copy')
  tables.push(src, dst)
  const partial = name === 'Partial'
  const excluded = name === 'Excluded'
  src.history.push({
    at: new Date().toISOString(), owner: '', reason: 'PRIVATE decision',
    scope: excluded ? 'Out of scope' : partial ? 'Partial' : 'In scope',
    treatment: excluded ? 'Archived' : partial ? 'Transformed' : 'Direct',
    target: excluded ? '' : dst.name, column: partial ? 'value' : '', equals: partial ? 'skip' : ''
  })
  if (excluded) continue
  src.mapping = {
    format: 'row-muster/1', headers: [['id', 'value'], ['id', 'value']], empty: 'distinct',
    fields: [0, 1].map(target => ({
      target, key: !target && name !== 'Draft', op: 'Text', option: '', nullable: false
    })),
    exclude: partial ? { column: 1, equals: 'skip', reason: 'PRIVATE decision' } : null
  }
  if (name === 'Lookup') {
    src.mapping.crosswalk = { headers: ['old', 'new'], source: [0], target: [1] }
    src.mapping.rules = [{
      name: 'Check', kind: 'Reference exists', severity: 'Blocking', side: 0, column: 0,
      when: -1, equals: '', settings: { reference: 'id', filter: '', value: '' }
    }]
  }
}
const project = { format: 'row-muster/2', name: 'PRIVATE migration', views: [], tables }
const file = (name, rows = '1,PRIVATE') => ({
  name: name + '.csv', mimeType: 'text/csv', buffer: Buffer.from('id,value\n' + rows + '\n')
})
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const origin = server.resolvedUrls.local[0]
let browser
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' })
  const p = await browser.newPage()
  const errors = []
  p.on('pageerror', e => errors.push(e.message))
  await p.route('**/*', r => {
    if (r.request().url().startsWith(origin) && r.request().method() === 'GET') return r.continue()
    errors.push(r.request().url())
    return r.abort()
  })
  await p.goto(origin)
  const el = id => p.locator('#' + id)
  const click = id => el(id).click()
  const row = name => el('batchRows').locator('tr').filter({ hasText: name + ' →' })
  const approve = name => row(name).getByRole('checkbox')
  const text = id => el(id).innerText()
  const open = async () => {
    await el('project').setInputFiles({
      name: 'migration.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project))
    })
    await el('inventoryMessage').getByText(/Bind data files/).waitFor()
  }
  const bind = async (side, files) => {
    await el('side').selectOption(side)
    await el('exportsFile').setInputFiles(files)
    await el('inventoryMessage').getByText('Bound exports · ' + files.length, { exact: true }).waitFor()
  }
  const finish = async () => {
    await click('batchRun')
    await el('batchProgress').getByText(/Batch finished/).waitFor({ timeout: 120000 })
  }
  await open()
  await bind('Source', [
    file('People'), file('Broken', '2,wrong,width'), file('Partial', '1,X\n2,skip'),
    file('Draft'), file('Lookup')
  ])
  await bind('Destination', [
    file('People_copy'), file('Broken_copy'), file('Partial_copy', '1,Y'),
    file('Draft_copy'), file('Lookup_copy')
  ])
  await el('findTable').fill('People')
  await click('openBatch')
  assert.equal(await el('batchRows').locator('tr').count(), 6)
  assert.equal(await row('Excluded').count(), 0)
  assert.ok(await el('batchRun').isDisabled())
  assert.ok(await approve('Missing').isDisabled())
  assert.match(await row('Missing').innerText(), /Missing source export, destination export/)
  assert.match(await row('Draft').innerText(), /mapped key/)
  assert.match(await row('Lookup').innerText(), /crosswalk, related file/)
  await p.setViewportSize({ width: 320, height: 800 })
  assert.ok(await el('batch').evaluate(d => d.scrollWidth <= d.clientWidth + 1))
  await p.setViewportSize({ width: 1280, height: 900 })
  await el('batchAll').check()
  assert.match(await text('batchProgress'), /3 approved · 3 ready · 3 blocked/)
  await click('batchRun')
  await el('batchProgress').getByText(/Pair 1 of 3/).waitFor()
  await p.keyboard.press('Escape')
  assert.ok(await el('batch').isVisible())
  await click('batchCancel')
  await el('batchProgress').getByText(/Batch cancelled/).waitFor()
  assert.match(await row('People').innerText(), /Cancelled/)
  assert.match(await row('Broken').innerText(), /Not run/)
  assert.match(await text('batchSummary'), /0 of 6 compared/)
  await click('batchRetry')
  // A reset worker can finish this tiny pair between Playwright polls. Click
  // Skip on the first source read, before the malformed CSV can fail the job.
  await el('batchProgress').evaluate(progress => {
    const observer = new MutationObserver(() => {
      if (!progress.textContent.includes('Pair 2 of 3 · Broken · Reading source')) return
      observer.disconnect()
      const skip = document.getElementById('batchSkip')
      if (skip.checkVisibility()) skip.click()
    })
    observer.observe(progress, { childList: true })
  })
  await click('batchRun')
  await el('batchProgress').getByText(/Batch finished/).waitFor({ timeout: 60000 })
  assert.match(await row('Broken').innerText(), /Cancelled/)
  assert.match(await row('Partial').innerText(), /Exceptions/)
  await approve('Broken').check()
  await approve('Partial').check()
  await finish()
  assert.match(await row('People').innerText(), /Matched/)
  assert.match(await row('Broken').innerText(), /Error/)
  assert.match(await row('Partial').innerText(), /Exceptions/)
  assert.match(await text('batchSummary'), /2 of 6 compared.*3 source rows · 2 destination rows · 1 exception group/)
  assert.ok(await el('batchRun').isDisabled())
  await click('batchReport')
  assert.ok(await el('exportTotals').evaluate(e => e === document.activeElement))
  await p.keyboard.press('Escape')
  const totals = await downloadText(p, 'batchReport', 'totals')
  assert.match(totals, /2 of 6 compared/)
  assert.doesNotMatch(totals, /PRIVATE|People|Broken|_copy|\.csv/)
  const detail = await downloadText(p, 'batchReport')
  assert.match(detail, /People_copy/)
  assert.match(detail, /Broken_copy<\/td><td>Error/)
  assert.doesNotMatch(detail, /PRIVATE|\.csv/)
  await click('batchReadiness')
  await el('readinessBody').waitFor()
  assert.equal(await text('readinessState'), 'Incomplete')
  assert.match(await text('readyScope'), /3 blocked.*1 unfinished.*1 excluded/)
  assert.match(await text('coverageCount'), /2 of 6/)
  const incomplete = await downloadText(p, 'saveEvidence')
  assert.doesNotMatch(incomplete, /PRIVATE decision|wrong,width|skip|People.csv/)
  assert.deepEqual(JSON.parse(incomplete).rows.map(row => row.status),
    ['Matched', 'Error', 'Exceptions', 'Blocked', 'Blocked', 'Blocked', 'Excluded'])
  await click('closeReadiness')
  assert.match(await text('objects'), /Matched/)
  await bind('Source', [file('Broken')])
  await click('openBatch')
  await click('batchRetry')
  assert.ok(await approve('Broken').isChecked())
  assert.ok(!await approve('People').isChecked())
  assert.ok(!await approve('Partial').isChecked())
  await finish()
  assert.match(await text('batchSummary'), /3 of 6 compared.*2 matched.*4 source rows · 3 destination rows/)
  await click('closeBatch')
  await bind('Destination', [file('People_copy', '1,changed')])
  await click('openBatch')
  assert.match(await row('People').innerText(), /Not run/)
  assert.match(await text('batchSummary'), /2 of 6 compared/)
  await click('closeBatch')
  assert.deepEqual(JSON.parse(await downloadText(p, 'save')), project)
  await open()
  await click('openBatch')
  assert.match(await text('batchSummary'), /0 of 6 compared · 6 blocked/)
  await click('closeBatch')

  // A promoted pair must carry its session-only related file. Equal rows can still fail a rule.
  await click('showQuick')
  await click('ruleDemo')
  await p.waitForSelector('#status[data-state=failed]', { timeout: 60000 })
  await click('promote')
  await click('openBatch')
  await approve('Source').check()
  await finish()
  assert.match(await row('Source').innerText(), /Business rules failed/)
  assert.match(await text('batchSummary'), /1 of 1 compared.*0 exception groups/)
  await click('closeBatch')
  assert.match(await text('objects'), /Exceptions/)
  assert.deepEqual(errors, [])
  console.log('Batch approval, cancellation, failure isolation, retry, privacy and invalidation passed')
} finally {
  await browser?.close()
  await server.close()
}
