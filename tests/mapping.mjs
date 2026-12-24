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
    if (['error', 'warning'].includes(m.type())) errors.push(m.text())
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
  const select = (i, val) => page.selectOption('#f' + i + '-2', val)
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
  await click('walkDemo')
  await check('failed')
  const demo = JSON.parse(await save('json'))
  assert.deepEqual(demo.translation, { rows: 8, problems: 7 })
  assert.equal(demo.inputs.length, 3)
  assert.equal(demo.counts.matched, 1)
  assert.equal(demo.counts.unresolvedSource, 4)
  assert.equal(demo.counts.unresolvedTarget, 3)
  assert.equal(demo.counts.missing, 1)
  assert.equal(demo.counts.unexpected, 1)
  assert.match(await text('issues'), /No translation/)
  const csv = await save('linkCsv')
  for (const reason of [
    'Duplicate pair',
    'Conflicting destinations',
    'Reused destination',
    'Unknown source',
    'Unknown destination'
  ])
    assert.ok(csv.includes(reason))
  await page.fill('#search', '005')
  await page.locator('#issues button').first().click()
  await page.getByText('"L9"', { exact: true }).first().waitFor()
  await page.keyboard.press('Escape')
  assert.match(await save('html'), /7 records with issues/)
  assert.match(await save('csv'), /005/)
  await page.reload()
  const source =
    'id,site,surname,full,n,stamp,blank,code,tag,first\n001,N,Li,Li|Bo,00012,2024-03-20T02:00:00+02:00,,A,HELLO,Bo\n001,S,Vu,Vu|Al,-002,2024-03-20T01:00:00Z,,B,WORLD,Al'
  const target =
    'id,site,family_name,full,n,stamp,blank,code,tag,first,last,combined,marker\n9,B,VU,Al,-2,2024-03-20T01:00:00Z,empty,B,world,Al,Vu,Vu-Al,fixed\n8,A,LI,Bo,12,2024-03-20T00:00:00Z,empty,yes,hello,Bo,Li,Li-Bo,fixed'
  const cross = 'old,branch,new,office\n001,N,8,A\n001,S,9,B'
  async function bind() {
    await upload('source', source)
    await upload('target', target)
  }
  await bind()
  await page.check('#f0-1')
  await page.check('#f1-1')
  await page.click('#suggestions summary')
  assert.match(await text('candidates'), /Known name pair/)
  assert.equal(await page.inputValue('#f2-0'), '-1')
  await page.getByLabel('Use family_name for surname').click()
  await select(2, 'Uppercase')
  await select(3, 'Split field')
  await page.getByLabel('Delimiter full').fill('|')
  await page.getByLabel('Part number full').fill('2')
  await select(4, 'Integer')
  await select(5, 'UTC timestamp')
  await select(6, 'Default')
  await page.getByLabel('Null fallback blank').fill('empty')
  await select(7, 'If equal')
  await page.getByLabel('When field code').selectOption('1')
  await page.getByLabel('Equals code').fill('N')
  await page.getByLabel('Then use code').fill('yes')
  await select(8, 'Lowercase')
  async function extra(index, i, op) {
    await page.selectOption('#reuse', String(index))
    await click('addField')
    await page.selectOption('#f' + i + '-0', String(i))
    await select(i, op)
  }
  await extra(3, 10, 'Split field')
  await page.getByLabel('Delimiter full').last().fill('|')
  await extra(2, 11, 'Join fields')
  await page.getByLabel('Append field surname').selectOption('9')
  await page.getByLabel('Separator surname').fill('-')
  await extra(0, 12, 'Constant')
  await page.getByLabel('Constant id').fill('fixed')
  await click('preview')
  await check('idle')
  assert.match(await text('previewRows'), /Li-Bo/)
  await page.keyboard.press('Escape')
  await page.check('#translate')
  await upload('walkFile', cross)
  for (const [i, idx] of [0, 2, 1, 3].entries())
    await page.locator('#walkKeys select').nth(i).selectOption(String(idx))
  const config = await save('save')
  assert.ok(!config.includes('001,N'))
  await run('matched')
  const matched = JSON.parse(await save('json'))
  assert.equal(matched.counts.matched, 2)
  assert.equal(matched.translation.problems, 0)
  await page.reload()
  await upload('project', config)
  await page.waitForSelector('#mapping')
  await bind()
  await run('error')
  assert.match(await text('status'), /crosswalk CSV/)
  await upload('walkFile', cross + '\n,other,X,Y')
  await run('failed')
  assert.match(await text('linkRows'), /Blank identifier/)
  assert.equal(JSON.parse(await save('json')).counts.matched, 2)
  await upload('walkFile', cross)
  await run('matched')
  await upload('walkFile', cross.replace('001,S,9,B', '001,S,8,A'))
  await run('failed')
  const conflict = JSON.parse(await save('json'))
  assert.equal(conflict.counts.unresolvedSource, 2)
  assert.equal(conflict.counts.matched, 0)
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.reload()
  await upload('source', 'id,status\n001,active\n002,old')
  await upload('target', 'id,status\n001,active')
  await page.check('#f0-1')
  await page.check('#omit')
  await page.selectOption('#column', '1')
  await page.fill('#equals', 'old')
  await page.fill('#reason', 'Historical')
  await page.check('#translate')
  await upload('walkFile', 'a,b\n002,002')
  await page.locator('#walkKeys select').first().selectOption('0')
  await page.locator('#walkKeys select').last().selectOption('1')
  await run('failed')
  assert.match(await text('linkRows'), /Excluded source/)
  const fallback = JSON.parse(await save('json'))
  assert.equal(fallback.counts.excluded, 1)
  assert.equal(fallback.counts.matched, 0)
  assert.equal(fallback.counts.unresolvedSource, 1)
  assert.match(await text('issues'), /No translation/)
  await upload('walkFile', 'a,b\n001,001')
  await run('matched')
  await click('promote')
  const saved = JSON.parse(await save('save'))
  assert.deepEqual(saved.tables[0].mapping.crosswalk, { headers: ['a', 'b'], source: [0], target: [1] })
  await page.locator('#objects tr').first().getByText('Review').click()
  await upload('walkFile', 'a,b\n001,001')
  await click('returnToInventory')
  await page.locator('#objects tr').first().getByText('Review').click()
  assert.match(await text('walkNote'), /Bound/)
  assert.deepEqual(errors, [])
  console.log(
    'Suggestions, transformations, preview, composite crosswalk, exports and project reopening passed'
  )
} finally {
  await browser?.close()
  await server.close()
}
