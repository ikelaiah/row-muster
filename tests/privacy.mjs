import { chromium } from 'playwright'
import { preview } from 'vite'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const origin = server.resolvedUrls.local[0]
let browser
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' })
  const context = await browser.newContext()
  const p = await context.newPage()
  p.setDefaultTimeout(15000)
  const errors = [],
    downloads = []
  p.on('console', (m) => {
    if (m.text().includes('PRIVATE')) errors.push('Sensitive data in console')
  })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('download', (d) => downloads.push(d))
  await p.context().route('**/*', (route) => {
    const req = route.request()
    if (req.url().startsWith(origin) && req.method() === 'GET' && !req.url().includes('PRIVATE'))
      return route.continue()
    errors.push('Unexpected request')
    return route.abort()
  })
  await p.goto(origin)
  const el = (id) => p.locator('#' + id)
  const click = (id) => el(id).click()
  const upload = async (id, value) => {
    const chooser = p.waitForEvent('filechooser')
    await click(id)
    await (await chooser).setFiles({
      name: 'PRIVATE-' + id + '.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,PRIVATE_FIELD\nPRIVATE_KEY,' + value)
    })
    await p.waitForSelector('#setup:enabled')
  }
  await click('privacy')
  const notice = await el('privacyDialog').innerText()
  assert.match(notice, /no login or registration/i)
  assert.match(notice, /does not upload/i)
  assert.match(notice, /unencrypted/i)
  await click('closePrivacy')
  assert.ok(await el('privacyDialog').isHidden())
  await upload('source', 'PRIVATE_SOURCE')
  assert.match(await el('sourceName').innerText(), /PRIVATE-source.csv/)
  await click('privacy')
  assert.doesNotMatch(await el('privacyDialog').innerText(), /PRIVATE/)
  await p.keyboard.press('Escape')
  await upload('target', 'PRIVATE_DEST')
  assert.match(await p.locator('.steps [aria-current="step"]').innerText(), /Map fields/)
  await el('f0-1').check()
  await p.evaluate(() => {
    document.getElementById('preview').click()
    document.getElementById('cancel').click()
  })
  await p.waitForSelector('#status[data-state=error]')
  assert.match(await el('status').innerText(), /Cancelled/)
  assert.ok(await el('previewDialog').isHidden())
  await el('approve').check()
  await click('run')
  await el('results').waitFor({ timeout: 90000 })
  await click('html')
  assert.ok(await el('exportReview').isVisible(), 'Review the contents before downloading')
  assert.equal(downloads.length, 0)
  await p.keyboard.press('Escape')
  assert.ok(await el('html').evaluate((e) => document.activeElement === e))
  assert.equal(downloads.length, 0)
  async function save(id, full = false) {
    await click(id)
    const choice = full ? 'exportFull' : 'exportTotals'
    if (!full) assert.ok(await el(choice).evaluate((e) => e === document.activeElement))
    const ready = p.waitForEvent('download')
    await click(choice)
    const file = await ready
    return readFile(await file.path(), 'utf8')
  }
  const totals = await save('html')
  assert.match(totals, /Mismatched/)
  assert.match(totals, /Exceptions found/)
  assert.doesNotMatch(totals, /PRIVATE|sha256|<script|[a-f0-9]{64}/i)
  const report = await context.newPage()
  await report.setViewportSize({ width: 320, height: 800 })
  await report.setContent(totals)
  assert.ok(await report.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.equal(await report.getByRole('table', { name: 'Record accounting' }).count(), 1)
  assert.equal(await report.getByRole('columnheader').count(), 3)
  assert.equal(await report.getByRole('rowheader', { name: 'Mismatched' }).count(), 1)
  await report.emulateMedia({ media: 'print' })
  assert.ok(await report.getByRole('heading', { name: 'Reconciliation' }).isVisible())
  assert.ok((await report.pdf({ format: 'A4' })).length > 0)
  await report.close()
  const full = await save('html', true)
  assert.match(full, /PRIVATE_FIELD/)
  assert.doesNotMatch(full, /PRIVATE_SOURCE/)
  assert.equal(await save('html'), totals)
  for (const id of ['json', 'csv']) {
    await click(id)
    assert.ok(await el('exportTotals').isHidden())
    assert.ok(await el('exportCancel').evaluate((e) => e === document.activeElement))
    await p.keyboard.press('Enter')
    await el('exportReview').waitFor({ state: 'hidden' })
  }
  assert.equal(downloads.length, 3)
  const csv = await save('csv', true)
  assert.match(csv, /PRIVATE_SOURCE/)
  assert.equal(downloads.length, 4)
  const snapshot = async () => p.evaluate(async () => [
    localStorage.length,
    sessionStorage.length,
    (await indexedDB.databases()).length,
    (await caches.keys()).length,
    (await navigator.storage.estimate()).usage
  ])
  assert.deepEqual(await snapshot(), [0, 0, 0, 0, 0])
  await click('clear')
  await p.waitForFunction(() => !document.querySelector('#source').files.length)
  assert.doesNotMatch(await p.locator('body').textContent(), /PRIVATE/)
  assert.equal(await el('source').inputValue(), '')
  assert.ok(await el('results').isHidden())
  assert.deepEqual(await snapshot(), [0, 0, 0, 0, 0])
  assert.deepEqual(errors, [])
  console.log('Export consent, default omission, session clearing and browser storage passed')
} finally {
  await browser?.close()
  await server.close()
}
