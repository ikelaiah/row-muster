import { checkWorkspace } from './mvp.mjs'
import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const headers = ['STUDENT_NO,SURNAME,DOB,BALANCE', 'learner_id,family_name,birth_date,balance']
const dir = await mkdtemp(join(tmpdir(), 'row-muster-'))
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const origin = server.resolvedUrls.local[0]
let browser
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' })
  console.log('Browser', browser.version())
  const page = await browser.newPage()
  const unexpected = []
  page.on('pageerror', (e) => unexpected.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') unexpected.push(msg.text().slice(0, 500))
  })
  await page.context().route('**/*', (route) => {
    const req = route.request()
    if (req.url().startsWith(origin) && req.method() === 'GET') return route.continue()
    unexpected.push(req.url())
    return route.abort()
  })
  await page.goto(origin)
  const status = page.locator('#status')
  async function result(expected = 'failed') {
    await page.waitForFunction(
      () => ['error', 'failed', 'matched'].includes(document.querySelector('#status').dataset.state),
      null,
      { timeout: 180000 }
    )
    const text = await status.innerText()
    console.log(text)
    assert.equal(await status.getAttribute('data-state'), expected, text)
    return page
      .locator('#ledger tr')
      .evaluateAll((rows) =>
        rows.map((row) => [...row.cells].slice(1).map((c) => Number(c.textContent) || 0))
      )
  }
  async function load(pair) {
    for (const [i, id] of ['source', 'target'].entries()) {
      const data = pair[i]
      await page.locator('#' + id).setInputFiles(
        typeof data === 'string'
          ? data
          : {
              name: id + '.csv',
              mimeType: 'text/csv',
              buffer: Buffer.from([headers[i], ...data].join('\n') + '\n')
            }
      )
    }
    await page.check('#approve')
    await page.click('#run')
  }
  await page.click('#demo')
  assert.deepEqual(await result(), [
    [9947, 9947],
    [41, 41],
    [12, 0],
    [0, 0],
    [0, 12],
    [0, 0],
    [10000, 10000]
  ])
  assert.equal(await page.locator('#issues tr').count(), 65)
  assert.match(await page.locator('#issues tr').last().innerText(), /Birth date/)
  assert.ok(await page.locator('#sampleSource').isVisible())
  const s = '001,"Lee, A",04/05/2012,12.50'
  const t = '001,"Lee, A",2012-05-04,12.5'
  const second = (x) => x.replace('001', '002')
  await load([
    [s, second(s)],
    [second(t), t]
  ])
  assert.deepEqual((await result('matched'))[0], [2, 2])
  await load([[s], [t.slice(2)]])
  assert.deepEqual((await result()).slice(2, 4), [
    [1, 0],
    [0, 1]
  ])
  await load([
    [s, s, second(s)],
    [t, second(t), second(t).replace('Lee', 'Li')]
  ])
  assert.deepEqual((await result())[5], [3, 3])
  await load([
    [s.replace('04/05', '31/02'), second(s) + '1'],
    [t, second(t)]
  ])
  assert.deepEqual((await result())[5], [2, 2])
  await load([[s], [t.replace('12.5', '12.51')]])
  assert.deepEqual((await result())[1], [1, 1])
  await load([[s], [s]])
  assert.deepEqual((await result())[5], [1, 1])
  await load([[s], [t.replace('001', '<b>')]])
  assert.deepEqual((await result()).slice(2, 4), [
    [1, 0],
    [0, 1]
  ])
  assert.equal(await page.locator('#issues b').count(), 0)
  await load([[s], ['bad,row']])
  await result('error')
  assert.ok(await page.locator('#results').isHidden())
  await page.evaluate(() => {
    document.querySelector('#demo').click()
    document.querySelector('#cancel').click()
  })
  await result('error')
  assert.match(await status.innerText(), /Cancelled/)
  assert.equal(await page.evaluate(async () => (await indexedDB.databases()).length), 0)
  assert.equal(await page.evaluate(async () => (await navigator.storage.estimate()).usage), 0)
  if (process.argv.includes('--benchmark')) {
    for (const count of [100000, 1000000]) {
      const paths = []
      for (let side = 0; side < 2; side++) {
        // Edge retains a snapshot of each selected file for the lifetime of the run.
        const path = join(dir, count + '-' + side + '.csv')
        paths.push(path)
        const stream = createWriteStream(path)
        stream.write(headers[side] + '\n')
        for (let j = 0; j < count; j++) {
          const i = side ? count - j : j + 1
          const date = side ? '2012-05-04' : '04/05/2012'
          if (
            !stream.write(
              String(i).padStart(7, '0') + ',Family ' + i + ',' + date + ',' + (i % 300) + '.05\n'
            )
          )
            await once(stream, 'drain')
        }
        stream.end()
        await once(stream, 'close')
      }
      console.log(count, 'rows per side, four columns, reverse order')
      await load(paths)
      assert.deepEqual((await result('matched'))[0], [count, count])
    }
  }
  await checkWorkspace(page, result)
  assert.deepEqual(unexpected, [])
  console.log('All assertions passed')
} finally {
  await browser?.close()
  await server.close()
  await rm(dir, { recursive: true, force: true })
}
