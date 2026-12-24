import { chromium } from 'playwright'
import { preview } from 'vite'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { contract } from './contract.mjs'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const origin = server.resolvedUrls.local[0]
let browser
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' })
  const page = await browser.newPage()
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.route('**/*', (route) => {
    const request = route.request()
    if (request.method() === 'GET' && request.url().startsWith(origin)) return route.continue()
    errors.push(request.url())
    return route.abort()
  })
  const el = (id) => page.locator('#' + id)
  const text = (id) => el(id).innerText()
  const click = (id) => el(id).click()
  async function importFile(name, value, id = 'catalogueFile') {
    await el(id).setInputFiles({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))
    })
    await page.waitForFunction(() => !document.querySelector('#inventory').inert)
  }
  async function save(id) {
    const ready = page.waitForEvent('download')
    await click(id)
    const file = await ready
    if (id === 'exportSchema') assert.match(file.suggestedFilename(), /\.rowmuster-schema\.json$/)
    return contract(JSON.parse(await readFile(await file.path(), 'utf8')))
  }
  await page.goto(origin)
  await click('showInventory')
  assert.match(await el('catalogueFile').getAttribute('accept'), /\.sql/)
  assert.ok(await el('exportSchema').isDisabled())
  await el('ddlDialect').selectOption('Db2')
  await importFile(
    'school.sql',
    `CREATE TABLE campus(id INT PRIMARY KEY);
CREATE TABLE learner(id INT PRIMARY KEY, campus_id INT REFERENCES campus(id), amount DECIMAL(9,2) DEFAULT 0);`
  )
  assert.match(await text('objects'), /LEARNER/)
  assert.match(await text('inventoryMessage'), /warning/i)
  assert.match(await text('schemaCoverage'), /2 typed/)
  const details = (name) =>
    el('objects')
      .locator('tr')
      .filter({ hasText: name })
      .first()
      .getByText('Details', { exact: true })
      .click()
  await details('LEARNER')
  assert.match(await text('schemaInfo'), /Db2/)
  assert.match(await text('warnings'), /omitted/)
  assert.match(await text('keyList'), /FOREIGN.*CAMPUS.*ID/)
  await page.keyboard.press('Escape')
  const data = await save('exportSchema')
  assert.equal(data.producer.version, '1.1.0')
  assert.equal(data.objects.length, 2)
  assert.equal(data.columns.length, 4)
  await importFile('bad.ddl', 'CREATE TABLE OK(X INT);\nDROP TABLE OK;')
  assert.match(await text('inventoryMessage'), /line 2.*Nothing imported/)
  assert.deepEqual(await save('exportSchema'), data)
  await el('side').selectOption('Destination')
  assert.ok(await el('exportSchema').isDisabled())
  data.objects[1].keys[1].evidence = 'inferred'
  await importFile('new.rowmuster-schema.json', data)
  assert.deepEqual(await save('exportSchema'), data)
  await el('bySide').selectOption('Destination')
  await details('LEARNER')
  assert.match(await text('warnings'), /Inferred/)
  await el('keyList')
    .getByRole('button', { name: /Confirm/ })
    .click()
  assert.match(await text('keyList'), /confirmed/i)
  assert.doesNotMatch(await text('warnings'), /Inferred/)
  await click('closeMeta')
  const saved = await save('save')
  assert.equal(saved.tables[3].metadata.keys[1].evidence, 'confirmed')
  await page.reload()
  await importFile('migration.json', saved, 'project')
  await el('objects').getByText('Details').first().waitFor()
  await el('side').selectOption('Destination')
  assert.equal((await save('exportSchema')).objects[1].keys[1].evidence, 'confirmed')
  await importFile('cart.json', {
    objects: [{ kind: 'VIEW', name: '<Example>' }],
    columns: [{ table: '<Example>', name: 'key' }]
  })
  assert.match(await text('objects'), /<Example>/)
  assert.equal(await el('objects').locator('example').count(), 0)
  // LOCAL exists only on Source for this import. Never resolve a link across sides.
  await el('side').selectOption('Source')
  await importFile('local.csv', 'table,column\nLOCAL,id')
  await el('side').selectOption('Destination')
  await importFile(
    'links.csv',
    'table,column,reference,reference_evidence\nCLAIMS,site,LOCAL.id,inferred'
  )
  await details('CLAIMS')
  await el('keyList')
    .getByRole('button', { name: /Confirm/ })
    .click()
  assert.match(await text('warnings'), /on this side/)
  await click('closeMeta')
  const claims = (await save('exportSchema')).objects.find((o) => o.name === 'CLAIMS')
  assert.equal(claims.keys[0].evidence, 'inferred')
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 980 })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'viewport ' + width
    )
    if (process.env.SCHEMA_SCREENSHOTS)
      await page.screenshot({ path: '../../work/schema-' + width + '.png' })
  }
  assert.deepEqual(errors, [])
  console.log('Schema import, atomic errors, relationship review, exports and reopen passed')
} finally {
  await browser?.close()
  await server.close()
}
