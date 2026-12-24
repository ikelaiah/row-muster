import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const origin = server.resolvedUrls.local[0]
let browser
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' })
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) {
      console.error(m.text())
      errors.push(m.text())
    }
  })
  await page.context().route('**/*', (route) => {
    if (route.request().url().startsWith(origin) && route.request().method() === 'GET')
      return route.continue()
    errors.push(route.request().url())
    return route.abort()
  })
  await page.goto(origin)
  const click = (id) => page.click('#' + id)
  const text = (id) => page.innerText('#' + id)
  const pick = (id, val) => page.selectOption('#' + id, val)
  const upload = (id, content) =>
    page
      .locator('#' + id)
      .setInputFiles({ name: id + '.csv', mimeType: 'text/csv', buffer: Buffer.from(content) })
  const save = async (id) => {
    const event = page.waitForEvent('download')
    await click(id)
    return readFile(await (await event).path(), 'utf8')
  }
  async function check(expected) {
    await page.waitForSelector('#status:not([data-state=running])', { timeout: 60000 })
    const msg = await text('status')
    console.log(msg)
    assert.equal(await page.getAttribute('#status', 'data-state'), expected, msg)
  }
  async function run(expected) {
    await page.check('#approve')
    await click('run')
    await check(expected)
  }

  await page.focus('#ruleDemo')
  await page.keyboard.press('Enter')
  await check('failed')
  const report = JSON.parse(await save('json'))
  assert.equal(report.counts.matched, 4)
  assert.equal(report.counts.exceptions, 0)
  assert.deepEqual(
    report.checks.map((c) => [c.applicable, c.failed, c.status]),
    [
      [3, 1, 'Failed'],
      [4, 1, 'Warning'],
      [2, 0, 'Passed']
    ]
  )
  assert.equal(report.checks[0].referenceInput, 3)
  assert.equal(report.inputs.length, 3)
  assert.equal(report.advanced.length, 8)
  assert.equal(report.advanced[0].leadingZeros, 4)
  assert.equal(report.advanced[1].distinct, 2)
  await page.locator('#checks summary').first().click()
  assert.match(await text('checks'), /Record 2 · "002"/)
  await page.locator('#advanced summary').nth(1).click()
  assert.match(await text('advanced'), /"Active" × 3/)
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'viewport ' + width
    )
    if (process.env.SCREENSHOTS) {
      await page
        .locator('.quality')
        .first()
        .evaluate((e) => e.scrollIntoView())
      await page.screenshot({ path: '../../work/quality-' + width + '.png' })
    }
  }
  const html = await save('html')
  assert.match(html, /Active students/)
  assert.doesNotMatch(html + JSON.stringify(report), /002"|Expired|enrolments.csv/)
  const evidence = await save('ruleCsv')
  assert.equal(evidence.trim().split('\n').length, 3)
  assert.match(evidence, /002/)
  const saved = await save('save')
  const source = await save('sampleSource'),
    target = await save('sampleTarget')
  await upload('project', saved)
  await page.getByText('Project opened.', { exact: false }).waitFor()
  await upload('source', source)
  await upload('target', target)
  await run('incomplete')
  assert.match(await text('checks'), /Bind related CSV/)
  await upload('rule0-file', 'wrong,state\n001,Valid')
  await run('error')
  assert.match(await text('status'), /headers/)
  await upload('rule0-file', 'learner,state\n001,Valid\n002,Valid\n004,Valid')
  await run('warning')
  await page.fill('#rule1-min', '-1')
  assert.ok(await page.isHidden('#results'))
  await run('matched')
  await page.fill('#rule0-equals', 'Never')
  await run('incomplete')
  assert.match(await text('checks'), /No applicable records/)
  await click('rule0-remove')
  assert.equal(await page.locator('#rules fieldset').count(), 2)
  await click('promote')
  const pair = page.locator('#objects tr').first()
  await pair.getByRole('button', { name: 'Review', exact: true }).click()
  assert.equal(await page.locator('#rules fieldset').count(), 2)
  await page.fill('#rule0-min', '0')
  await run('warning')
  await click('returnToInventory')
  await pick('byState', 'Warnings')
  assert.match(await pair.innerText(), /Warnings/)
  const inventory = JSON.parse(await save('save'))
  assert.equal(inventory.tables[0].mapping.rules.length, 2)
  await page.reload()
  const names = 'id,code,begin,end,group_id,amount,comment,status'
  const a =
    names +
    '\n001,001,2024-01-01,2024-02-01,A,9000000000000000.10,SecretLabel,Active\n002,001,2024-02-30,2024-04-01,A,0.20,,Active\n003,002,2024-05-01,2024-04-01,B,1.234,"",Other\n004,003,2023-05-01,2024-04-01,C,2.00,�,Old\n'
  const b =
    names +
    '\n001,1,2024-01-01,2024-02-01,A,9000000000000000.11,X,Active\n002,1,2024-02-30,2024-04-01,A,0.20,,Active\n003,002,2024-05-01,2024-04-01,B,1.23,"",Other\n'
  await upload('source', a)
  await upload('target', b)
  await pick('profiling', 'all')
  await click('profileOnly')
  await check('idle')
  assert.ok(await page.isHidden('#results'))
  assert.match(await text('advanced'), /encoding damage/)
  assert.match(await text('advanced'), /lost padding/)
  assert.match(await text('advanced'), /truncation/)
  await page.check('#f0-1')
  await page.check('#omit')
  await pick('column', '7')
  await page.fill('#equals', 'Old')
  await page.fill('#reason', 'Archived')
  async function add(n, type, settings) {
    await pick('ruleKind', type)
    await click('addRule')
    const prefix = '#rule' + n + '-'
    assert.equal(await page.evaluate(() => document.activeElement.id), 'rule' + n + '-name')
    for (const [key, v] of Object.entries(settings)) {
      const id = prefix + key
      if (typeof v === 'number') await page.selectOption(id, String(v))
      else await page.fill(id, v)
    }
  }
  await add(0, 'Required', { column: 6, name: '<script>nonblank</script>' })
  await add(1, 'Allowed values', { column: 7, allowed: "Active,Old,x' OR true --" })
  await add(2, 'Unique', { column: 1 })
  await add(3, 'Date order', { column: 2, other: 3 })
  await add(4, 'Preserved relationship', { column: 0, other: 1, target: 0, related: 1 })
  await add(5, 'Group totals', { column: 4, other: 5, target: 4, related: 5, tolerance: '0.01' })
  await add(6, 'Exclusion cutoff', { column: 2, cutoff: '2023-05-01' })
  await add(7, 'Cardinality', {
    column: 0,
    reference: 'child',
    min: '1',
    max: '2',
    when: 8,
    equals: 'Active'
  })
  await upload('rule7-file', 'child\n001\n001\n002\n002\n002')
  await run('failed')
  const data = JSON.parse(await save('json'))
  assert.deepEqual(
    data.checks.map((c) => [c.applicable, c.failed]),
    [
      [3, 2],
      [3, 1],
      [3, 2],
      [3, 2],
      [5, 4],
      [2, 1],
      [1, 1],
      [2, 1]
    ]
  )
  assert.equal(data.advanced[2].invalidDates, 1)
  assert.equal(data.advanced[5].excessScale, 1)
  assert.equal(data.advanced[6].empty, 1)
  assert.equal(data.advanced[6].nulls, 1)
  const detail = await save('html')
  assert.match(detail, /&lt;script&gt;/)
  assert.doesNotMatch(detail, /<script>/)
  assert.equal(data.checks[0].name, '<script>nonblank</script>')
  assert.doesNotMatch(detail + JSON.stringify(data), /SecretLabel/)
  const all = await save('ruleCsv')
  assert.equal(all.trim().split('\n').length, 15)
  assert.match(all, /Related rows · 3/)
  await page.fill('#rule5-tolerance', '0')
  await page.fill('#rule6-cutoff', '2023-05-02')
  await run('failed')
  const exact = JSON.parse(await save('json'))
  assert.equal(exact.checks[5].failed, 2)
  assert.equal(exact.checks[6].failed, 0)
  const invalid = JSON.parse(await save('save'))
  invalid.rules[5].settings.other = '1 from src'
  await upload('project', JSON.stringify(invalid))
  await page.waitForSelector('#status[data-state=error]')
  assert.match(await text('status'), /different fields/)
  await click('profileOnly')
  await click('cancel')
  await check('error')
  assert.match(await text('status'), /Cancelled/)
  assert.ok(await page.isHidden('#advancedPanel'))
  await page.reload()
  await upload('source', 'id,unmapped\n1,one\n1,two')
  await upload('target', 'id,ignored\n1,item')
  await page.check('#f0-1')
  await pick('profiling', 'mapped')
  await click('profileOnly')
  await check('idle')
  assert.equal(await page.locator('#advanced tr').count(), 2)
  assert.match(await text('profileNote'), /1 source, 0 destination/)
  assert.deepEqual(errors, [])
  console.log('Advanced profiles and business rules passed')
} finally {
  await browser?.close()
  await server.close()
}
