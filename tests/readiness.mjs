import { timing } from './timing.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { downloadText } from './download.mjs'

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
  const text = id => el(id).innerText()
  const stress = process.argv.includes('--stress')
  const open = async id => {
    await click(id)
    await el('readinessBody').waitFor()
  }
  const run = async number => {
    await click('openBatch')
    await el('batchAll').check()
    assert.match(await text('batchProgress'), new RegExp(number + ' approved'))
    const start = performance.now()
    await click('batchRun')
    await el('batchProgress').getByText(/Batch finished/).waitFor({ timeout: 300000 })
    console.log('Batch', number, 'pairs in', Math.round(performance.now() - start), 'ms', await text('batchSummary'))
    await open('batchReadiness')
  }
  const file = (value, name = 'batch.json') => ({
    name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value))
  })
  const load = async (value, id = 'baselineFile', ok = true) => {
    const start = performance.now()
    await el(id).setInputFiles(file(value))
    await el('evidenceMessage').getByText(ok ? /read only/ : /checksum|Invalid|Unsupported/).waitFor()
    return Math.round(performance.now() - start)
  }
  const save = async () => JSON.parse(await downloadText(p, 'saveEvidence'))
  const sample = async round => {
    if (!await el('sisDemo').isVisible()) await p.click('#sisExamples summary')
    if (round > 1) p.once('dialog', d => d.accept())
    await el('sisRound').selectOption(String(round))
    await click('sisDemo')
    await el('inventoryMessage').getByText(/Fictional rehearsal/).waitFor()
  }
  await click('showInventory')
  if (stress) {
    const { runnerImport } = await import('vite')
    const { module: { sisDemo } } = await runnerImport('./src/sis-demo.ts')
    const demo = sisDemo(3)
    const tables = demo.project.tables.slice(2, 4)
    const inventory = n => ({
      ...demo.project, name: 'Volume test', tables: Array.from({ length: n }, (_, i) => {
        const [source, target] = structuredClone(tables)
        source.name += i
        target.name += i
        source.history[0].target = target.name
        return [source, target]
      }).flat()
    })
    const project = async n => {
      await el('project').setInputFiles(file(inventory(n), 'migration.json'))
      await el('inventoryMessage').getByText(/Bind data files/).waitFor()
    }
    await project(400)
    const started = performance.now()
    await open('openReadiness')
    assert.equal(await el('readyRows').locator('tr').count(), 50)
    const elapsed = Math.round(performance.now() - started)
    console.log('800 tables to readiness in', elapsed, 'ms')
    timing('Readiness for 800 tables', elapsed, 1000)
    await click('closeReadiness')
    const n = 100
    let active = 0, peak = 0
    p.on('worker', worker => {
      peak = Math.max(peak, ++active)
      worker.on('close', () => active--)
    })
    const execute = async () => {
      await project(n)
      for (const [side, t] of tables.entries()) {
        await el('side').selectOption(t.side)
        const files = Array.from({ length: n }, (_, i) => ({
          name: t.name + i + '.csv', mimeType: 'text/csv',
          buffer: Buffer.from(t.columns.map(c => c.name).join(',') + '\nG' + i + ',Example' + i + '\n')
        }))
        await el('exportsFile').setInputFiles(files)
        await el('inventoryMessage').getByText('Bound exports · ' + files.length, { exact: true }).waitFor()
      }
      await run(n)
      assert.equal(await text('readyMatches'), String(n))
      assert.equal(await text('readinessState'), 'Ready for review')
    }
    await execute()
    const saved = await save()
    assert.equal(saved.rows.length, n)
    assert.equal(new Set(saved.rows.map(r => r.result.inputs[0].sha256Of4MiBBlockDigests)).size, n)
    await p.reload()
    await click('showInventory')
    await execute()
    const imported = await load(saved)
    console.log('100 pairs imported in', imported, 'ms')
    timing('100-pair import', imported, 2000)
    await click('verifyBatch')
    assert.match(await text('verifySummary'), /^Batch reproduced/)
    console.log('Peak concurrent workers', peak)
    assert.ok(peak > 0 && peak <= 2)
    await p.reload()
    await p.waitForFunction(() => document.querySelector('#showInventory'))
    assert.equal(p.workers().length, 0)
  } else {
    await sample(1)
    await open('openReadiness')
    assert.equal(await text('readinessState'), 'Incomplete')
    assert.match(await text('coverageCount'), /^0 of 5/)
    await click('closeReadiness')
    await run(5)
    assert.equal(await text('readinessState'), 'Exceptions')
    assert.equal(await text('readyRules'), '2')
    assert.equal(await text('readyExceptions'), '3')
    await click('saveEvidence')
    assert.ok(await el('exportCancel').evaluate(e => e === document.activeElement))
    await p.keyboard.press('Escape')
    const a = await save()
    assert.equal(a.rows[0].result.inputs[2].role, 'crosswalk')
    assert.doesNotMatch(JSON.stringify(a), /Park|Reed|G01|V11|120\.00|2012-05-04|Guardian links|\.csv/)
    assert.equal(a.name, 'Rehearsal 1')
    await load(a)
    assert.ok(await el('saveEvidence').isHidden())
    await click('verifyBatch')
    assert.match(await text('verifySummary'), /not reproduced/)
    assert.match(await text('readyRows'), /Same run/)
    await click('closeReadiness')
    await run(5)
    assert.match(await text('verifySummary'), /^Batch reproduced/)
    assert.equal(await text('readinessState'), 'Exceptions')
    await click('closeReadiness')
    await sample(2)
    await open('openReadiness')
    await load(a)
    await click('verifyBatch')
    assert.match(await text('coverageCount'), /^0 of 5/)
    assert.match(await text('verifySummary'), /not reproduced/)
    await click('closeReadiness')
    await run(5)
    const b = await save()
    assert.equal(await text('readyExceptions'), '1')
    assert.match(await text('readyRows'), /Regression/)
    assert.match(await text('readyRows'), /Inputs changed/)
    assert.equal(await el('readyRows').getByText('Resolved', { exact: true }).count(), 3)
    if (process.env.READINESS_SCREENSHOT) {
      await p.setViewportSize({ width: 1390, height: 1250 })
      await el('readiness').screenshot({ path: process.env.READINESS_SCREENSHOT })
    }
    await el('readinessFilter').selectOption('Regression')
    assert.equal(await el('readyRows').locator('tr').count(), 1)
    assert.match(await text('readyRows'), /ENROLMENT/)
    const totals = await downloadText(p, 'readyReport', 'totals')
    assert.doesNotMatch(totals, /Edumate|BALANCE|ENROLMENT|registrations|Rehearsal 1/)
    assert.match(totals, /Regression/)
    const report = await downloadText(p, 'readyReport')
    assert.match(report, /ENROLMENT/)
    assert.match(report, /STUDENT_GUARDIAN/)
    const csv = await downloadText(p, 'readyCsv')
    assert.match(csv, /ENROLMENT/)
    assert.equal(csv.trim().split('\n').length, 6)
    await load(b, 'otherFile')
    assert.match(await text('verifySummary'), /two saved batches/)
    assert.match(await text('readyRows'), /Regression/)
    await load({ ...a, name: 'Changed' }, 'baselineFile', false)
    assert.equal(await el('batchView').inputValue(), 'other')
    for (const width of [320, 768, 1280]) {
      await p.setViewportSize({ width, height: 880 })
      assert.ok(await el('readiness').evaluate(d => d.scrollWidth <= d.clientWidth + 1))
    }
    await click('verifyBatch')
    await el('readinessSearch').fill('ENROLMENT')
    await el('readyRows').getByRole('button', { name: 'Investigate ENROLMENT' }).click()
    assert.match(await text('projectName'), /ENROLMENT/)
    await click('returnToInventory')
    await sample(3)
    await run(5)
    assert.equal(await text('readinessState'), 'Ready for review')
    assert.equal(await text('readyMatches'), '5')
    await click('closeReadiness')
    await el('side').selectOption('Destination')
    await el('exportsFile').setInputFiles({
      name: 'accounts.csv', mimeType: 'text/csv', buffer: Buffer.from('invoice,household,balance\nI1,H1,9.00\n')
    })
    await el('inventoryMessage').getByText('Bound exports · 1', { exact: true }).waitFor()
    await open('openReadiness')
    assert.equal(await text('readinessState'), 'Incomplete')
    assert.match(await text('coverageCount'), /^4 of 5/)
  }
  assert.deepEqual(errors, [])
  console.log('Readiness, batch evidence and rehearsal assertions passed')
} finally {
  await browser?.close()
  await server.close()
}
