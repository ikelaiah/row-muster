import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { downloadText } from './download.mjs'
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const origin = server.resolvedUrls.local[0]
// ISO timestamps between 10:00 and 19:59 UTC also contain the demo identifier T1.
const withoutTimestamps = (text) => text.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, '')
assert.equal(withoutTimestamps('2026-12-24T10:00:00.000Z T1'), ' T1')
let browser
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' })
  const p = await browser.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) errors.push(m.text())
  })
  await p.context().route('**/*', (route) => {
    const req = route.request()
    if (req.url().startsWith(origin) && req.method() === 'GET') return route.continue()
    errors.push(req.url())
    return route.abort()
  })
  await p.goto(origin)
  const $ = (id) => p.locator('#' + id)
  const text = (id) => $(id).innerText()
  const click = (id) => $(id).click()
  const pick = (id, value) => $(id).selectOption(value)
  const file = (name, body) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(body) })
  const save = (id) => downloadText(p, id)
  async function run(state) {
    await $('approveLineage').check()
    await click('runLineage')
    await $('stopLineage').waitFor({ state: 'hidden', timeout: 90000 })
    const status = await text('lineageStatus')
    console.log(status)
    assert.equal(await $('lineageStatus').getAttribute('data-state'), state, status)
    await p.waitForFunction(() => !document.getElementById('traceCaption').innerText.includes('Loading'))
    return JSON.parse(await save('lineageJson'))
  }
  async function upload(side, data) {
    await pick('side', side)
    await $('exportsFile').setInputFiles(data)
    await p.waitForFunction(() => !document.getElementById('inventory').inert)
  }
  await click('showInventory')
  await $('lineageDemo').focus()
  await p.keyboard.press('Enter')
  await $('lineage').waitFor()
  for (const width of [320, 768, 1024, 1440]) {
    await p.setViewportSize({ width, height: 950 })
    assert.ok(
      await $('lineage').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      'dialog overflow at ' + width
    )
  }
  const split = await run('Exceptions')
  assert.equal(split.version, '1.1.0')
  assert.equal(split.format, 'row-muster/result/1')
  assert.equal(split.kind, 'lineage')
  const checkEarlierSplit = async () => {
    await $('verifyLineageFile').setInputFiles({
      name: 'split.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(split))
    })
    await p.waitForFunction(() => !document.getElementById('verifyLineage').disabled)
    return text('verifyLineageStatus')
  }
  const repeatSplit = await run('Exceptions')
  assert.notEqual(repeatSplit.time, split.time)
  assert.equal(repeatSplit.identity, split.identity)
  assert.match(await checkEarlierSplit(), /Run reproduced.*Exceptions/)
  assert.deepEqual(
    split.ledger.map((r) => r.total),
    [4, 3, 3]
  )
  assert.equal(split.summary.verified, 3)
  assert.equal(split.summary.failures, 6)
  assert.equal(split.ledger[0].counts.Excluded, 1)
  assert.match(await text('traceRows'), /Values differ/)
  assert.match(await text('traceRows'), /Below minimum/)
  assert.match(await text('traceRows'), /No anchor/)
  await $('traceRows').locator('button').first().click()
  await p.waitForFunction(() => document.querySelectorAll('#traceRows tr').length === 3)
  assert.match(await text('traceRows'), /F2/)
  await click('traceBack')
  for (const width of [320, 768, 1024, 1440]) {
    await p.setViewportSize({ width, height: 950 })
    assert.ok(
      await $('lineage').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      'results overflow at ' + width
    )
  }
  await $('traceSearch').fill('F3')
  await p.waitForFunction(() => document.querySelectorAll('#traceRows tr').length === 1)
  assert.match(await text('traceRows'), /Unexpected/)
  assert.equal((await save('lineageCsv')).trimEnd().split('\n').length, 11)
  const totals = await downloadText(p, 'lineageHtml', 'totals')
  assert.match(totals, /Record accounting/)
  assert.doesNotMatch(totals, /sha256|110\.00|F2|T1/)
  for (const table of split.ledger) assert.ok(!totals.includes(table.table))
  assert.doesNotMatch(
    withoutTimestamps((await save('lineageHtml')) + JSON.stringify(split)),
    /F2|T1|110\.00/
  )
  await pick('lineagePlans', '1')
  const merge = await run('Matched')
  assert.match(await checkEarlierSplit(), /Configuration or scope differs/)
  assert.deepEqual(
    merge.ledger.map((l) => l.counts.Verified),
    [2, 3, 2]
  )
  assert.equal(merge.summary.verified, 7)
  await $('part1-max').fill('1')
  assert.ok(await $('lineageResults').isHidden())
  assert.ok(await $('runLineage').isDisabled())
  const excess = await run('Exceptions')
  assert.equal(excess.summary.failures, 4)
  assert.match(await text('traceRows'), /Above maximum/)
  await $('part1-max').fill('2')
  for (const i of [0, 1, 2])
    for (const col of ['value', 'amount']) await pick('part' + i + '-' + col, '')
  assert.equal((await run('Incomplete')).summary.pending, 7)
  await click('closeLineage')
  assert.match(await text('objects'), /Incomplete/)
  const project = JSON.parse(await save('save'))
  assert.equal(project.lineage.length, 2)
  assert.doesNotMatch(withoutTimestamps(JSON.stringify(project)), /110\.00|T1|\.csv|Verified/)
  const bad = structuredClone(project)
  bad.lineage[0].members[0].via = ['missing']
  await $('project').setInputFiles(file('bad.json', JSON.stringify(bad)))
  await p.waitForSelector('#inventoryMessage.problem')
  assert.match(await text('inventoryMessage'), /parent column/)
  await p.reload()
  await $('project').setInputFiles(file('project.json', JSON.stringify(project)))
  await $('inventory').waitFor()
  await click('openLineage')
  assert.match(await text('lineageFields'), /Bind the export/)
  await $('approveLineage').check()
  await click('runLineage')
  await $('stopLineage').waitFor({ state: 'hidden', timeout: 60000 })
  assert.match(await text('lineageStatus'), /Bind the CSV/)
  await click('closeLineage')
  console.log('Lineage split, merge, accounting, paging controls, privacy and inventory checks passed')

  await p.reload()
  await click('showInventory')
  const source = file(
    'Bills.csv',
    'campus,bill,total,scope\nA,001,9000000000000000.01,New\nB,001,0.20,New\nB,003,0.05,Old'
  )
  const target = file(
    'Parts.csv',
    'entry,campus,bill,total\nP1,A,001,9000000000000000.00\nP2,B,001,0.15\nP3,B,001,0.05'
  )
  await upload('Source', [source])
  await upload('Destination', [target])
  const first = $('objects').locator('tr').first()
  await first.getByText('Scope', { exact: true }).click()
  await pick('classification', 'Partial')
  await pick('treatment', 'Split')
  await pick('destinationTable', 'Parts')
  await pick('omitColumn', 'scope')
  await $('omitValue').fill('Old')
  await $('rationale').fill('Historical bills')
  await click('applyScope')
  await first.getByText('Lineage', { exact: true }).click()
  await $('lineageName').fill('<script>Test</script>')
  await $('lineageFields').getByText('Add key column').first().click()
  await pick('part1-via0', 'campus')
  await pick('part1-via1', 'bill')
  await pick('part0-amount', 'total')
  await pick('part1-amount', 'total')
  await $('part1-max').fill('2')
  await $('lineageTolerance').fill('0.01')
  const clean = await run('Matched')
  assert.equal(clean.summary.verified, 5)
  assert.equal(clean.ledger[0].counts.Excluded, 1)
  assert.doesNotMatch(await save('lineageHtml'), /<script>/)
  await $('lineageTolerance').fill('0')
  assert.equal((await run('Exceptions')).summary.failures, 2)
  assert.match(await text('traceRows'), /Totals differ/)
  await $('lineageTolerance').fill('0.01')
  await pick('part1-mode', 'Link file')
  const bindLinks = (rows) =>
    $('part1-links').setInputFiles(file('links.csv', 'anchor_1,anchor_2,member_1\n' + rows))
  const valid = 'B,001,P3\nA,001,P1\nB,001,P2'
  await bindLinks(valid)
  assert.deepEqual((await run('Matched')).audit, { links: 3, invalid: 0 })
  await bindLinks(valid + '\nA,001,P1\nA,001,P2\nB,003,X\nZ,001,T\nA,001,')
  const broken = await run('Exceptions')
  assert.equal(broken.audit.links, 8)
  assert.equal(broken.audit.invalid, 7)
  assert.equal(
    broken.ledger.reduce((n, l) => n + l.total, 0),
    6
  )
  const csv = await save('lineageCsv')
  for (const reason of [
    'Blank link key',
    'Conflicting parents',
    'Repeated link',
    'Excluded record linked',
    'Unknown anchor',
    'Unknown member'
  ])
    assert.ok(csv.includes(reason), reason)
  assert.equal(csv.trim().split('\n').length, 15)
  await pick('part1-mode', 'Columns + file')
  await bindLinks('B,001,P3\nB,001,P1\nA,001,P2')
  const swapped = await run('Exceptions')
  assert.equal(swapped.audit.invalid, 2)
  assert.match(await text('traceRows'), /Parent differs from link file/)
  await bindLinks(valid)
  assert.equal((await run('Matched')).summary.verified, 5)
  await pick('part0-key0', 'total')
  assert.match(await text('lineageFields'), /Anchor key 1 · total/)
  assert.equal(await $('part1-links').evaluate((el) => el.files.length), 0)
  await pick('part0-key0', 'campus')
  await pick('part1-mode', 'Columns')
  await click('savePlan')
  await click('closeLineage')
  await upload('Destination', [
    file(
      'Parts.csv',
      'entry,campus,bill,total\nP1,A,001,1.005\nP1,B,001,0.15\nP3,B,003,0.05\n,B,001,0.05'
    )
  ])
  assert.match(await first.innerText(), /Not run/)
  await click('openLineage')
  const duplicates = await run('Exceptions')
  assert.equal(duplicates.summary.verified, 0)
  const failures = await save('lineageCsv')
  assert.match(failures, /Duplicate record key/)
  assert.match(failures, /Blank record key/)
  assert.match(failures, /Excluded present/)
  assert.match(failures, /Invalid decimal amount/)
  await click('closeLineage')
  await upload('Destination', [
    file(
      'Parts.csv',
      'entry,campus,bill,total\n' +
        Array.from({ length: 105 }, (_, i) => 'D' + i + ',A,001,1.00').join('\n')
    )
  ])
  await click('openLineage')
  await run('Exceptions')
  assert.equal(await $('traceRows').locator('tr').count(), 100)
  await click('traceNext')
  await p.waitForFunction(() => document.querySelectorAll('#traceRows tr').length === 7)
  await click('tracePrev')
  await $('approveLineage').check()
  await click('runLineage')
  await click('stopLineage')
  await $('stopLineage').waitFor({ state: 'hidden' })
  assert.match(await text('lineageStatus'), /Cancelled/)
  assert.ok(await $('lineageResults').isHidden())
  await click('closeLineage')
  assert.match(await first.innerText(), /Not run/)
  assert.deepEqual(errors, [])
  console.log(
    'Composite lineage, cent tolerance, explicit links, duplicated identities, paging and cancellation passed'
  )
} finally {
  await browser?.close()
  await server.close()
}
