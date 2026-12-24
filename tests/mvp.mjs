import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

export async function checkWorkspace(page, result) {
  const set = (id, text) =>
    page.locator('#' + id).setInputFiles({
      name: id + '.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(text)
    })
  async function download(id) {
    const event = page.waitForEvent('download')
    await page.click('#' + id)
    const file = await event
    return readFile(await file.path(), 'utf8')
  }
  async function compare(state) {
    await page.check('#approve')
    await page.click('#run')
    return result(state)
  }
  const source =
    'ID,Campus,Name,Status,Amount,Comment\n001,N, Lee ,A,1.00,\n001,S,Bo,B,0.01,""\n002,N,Fox,H,2.40,old\n003,N,Pat,H,2.40,old\n'
  const target =
    'Campus,ID,Name,Status,Amount,Comment\nS,001,Bo,Blocked,0.02,\nN,001,Lee,Active,1.01,\nN,003,Pat,Historic,2.40,old\n'
  async function bind() {
    await set('source', source)
    await set('target', target)
  }
  await page.reload()
  await bind()
  await page.check('#f0-1')
  await page.check('#f1-1')
  await page.selectOption('#f2-2', 'Trim')
  await page.selectOption('#f3-2', 'Code map')
  await page.locator('textarea').fill('A=Active\nB=Blocked\nH=Historic')
  await page.selectOption('#f4-2', 'Decimal')
  await page.getByLabel('Absolute tolerance Amount').fill('0.01')
  await page.check('#f5-3')
  await page.check('#omit')
  await page.selectOption('#column', '3')
  await page.fill('#equals', 'H')
  await compare('error')
  await page.fill('#reason', 'Archived <script>alert(1)</script>')
  const project = await download('save')
  const expected = [
    [1, 1],
    [1, 1],
    [0, 0],
    [0, 1],
    [0, 0],
    [0, 0],
    [2, 0],
    [4, 3]
  ]
  assert.deepEqual(await compare(), expected)
  assert.match(await page.locator('#issues').innerText(), /Excluded present/)
  await page.selectOption('#filter', 'Mismatch')
  await page.fill('#search', '001')
  await page.locator('#issues button').first().click()
  await page.locator('#evidence tr').nth(11).waitFor()
  const detail = await page.locator('#evidence').innerText()
  assert.match(detail, /Blocked/)
  assert.match(detail, /null/)
  await page.keyboard.press('Escape')
  const report = JSON.parse(await download('json'))
  assert.deepEqual(report.project, JSON.parse(project))
  assert.equal(report.profiles[0].n5, 1)
  assert.equal(report.profiles[0].e5, 1)
  assert.equal(report.inputs[0].sha256Of4MiBBlockDigests.length, 64)
  const html = await download('html')
  assert.ok(!html.includes('<script>'))
  assert.match(html, /&lt;script&gt;/)
  const csv = await download('csv')
  assert.equal(csv.trimEnd().split('\n').length, 3)
  assert.match(csv, /Excluded present/)
  await page
    .locator('#project')
    .setInputFiles({ name: 'saved.json', mimeType: 'application/json', buffer: Buffer.from(project) })
  await page.getByText('Project opened.', { exact: false }).waitFor()
  await bind()
  assert.deepEqual(await compare(), expected)
  assert.deepEqual(JSON.parse(await download('json')).inputs, report.inputs)
  await page.selectOption('#empty', 'null')
  assert.ok(await page.locator('#results').isHidden())
  assert.deepEqual((await compare())[0], [2, 2])
  await page.selectOption('#empty', 'text')
  assert.deepEqual((await compare())[0], [2, 2])
  await page.reload()
  await set('source', 'a,b\n' + Array.from({ length: 103 }, (_, i) => i + ',a').join('\n'))
  await set('target', 'key,b\n0,b')
  await page.selectOption('#f0-0', '0')
  await page.check('#f0-1')
  assert.deepEqual((await compare())[2], [102, 0])
  await page.click('#next')
  await page.locator('#issues button').first().waitFor()
  assert.equal(await page.locator('#issues tr').count(), 3)
  assert.equal((await download('csv')).trimEnd().split('\n').length, 104)
  await page.reload()
  const keyRows = Array.from({ length: 125001 }, (_, i) => String(i))
  await set('source', 'id\n' + keyRows.join('\n'))
  keyRows[125000] = '3'
  await set('target', 'id\n' + keyRows.reverse().join('\n'))
  await page.check('#f0-1')
  const ledger = await compare()
  assert.deepEqual(ledger[0], [125000, 125000])
  assert.deepEqual(ledger[2], [1, 0])
  assert.deepEqual(ledger[4], [0, 1])
  assert.equal(await page.locator('#issues tr').count(), 2)
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1280, height: 900 })
  console.log('Mapping, evidence, reports, paging and project round-trip passed')
}
