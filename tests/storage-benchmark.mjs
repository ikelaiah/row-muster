import { timing } from './timing.mjs'
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { downloadText } from './download.mjs'
import { cpus, platform, release, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { fixtures } from './fixtures.mjs'

const count = Number(process.argv[2] ?? 1000000)
const rounds = Number(process.argv[3] ?? 2)
assert.ok(Number.isSafeInteger(count) && count >= 1000 && count <= 1000000)
assert.ok(Number.isSafeInteger(rounds) && rounds >= 1 && rounds <= 10)
const format = process.argv[4] ?? 'parquet'
const selection = process.argv[5] ?? 'both'
const target = process.argv[6] ?? '0'
const width = Number(process.argv[7] ?? 12)
const checks = process.argv[8] ?? 'pair'
assert.ok(['pair', 'grouped'].includes(checks))
assert.ok([10, 12].includes(width))
assert.ok(['both', 'rescan', 'staged'].includes(selection))
assert.ok(['0', '25000', '125000', '250000'].includes(target))
assert.ok(['csv', 'parquet'].includes(format))
const dir = await mkdtemp(join(tmpdir(), 'muster-bench-'))
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const origin = server.resolvedUrls.local[0]
const launch = () => chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' })

// Fixture 1 is deterministic. Reverse the target, replace key 1 by another 2 and alter every 1000th amount.
function select(target) {
  const source = target ? 'range(' + count + ',0,-1)' : 'range(1,' + (count + 1) + ')'
  const id = target ? 'if(i=1,2,i)' : 'i'
  const change = target ? 'if(k%1000=0,0.01,0.00)' : '0.00'
  const other = Array.from({ length: width - 2 }, (_, i) => '(k%' + (i + 3) + ')::integer as f' + i)
  return (
    "select lpad(k::varchar,8,'0') as id, (k%300+" +
    change +
    ')::decimal(18,2) as amount,' +
    other.join(',') +
    ' from (select ' +
    id +
    ' as k from ' +
    source +
    ' t(i))'
  )
}

// Sum working sets for this isolated browser only. Shared pages may be counted more than once.
async function sampler(browser) {
  if (platform() !== 'win32') return () => null
  const client = await browser.newBrowserCDPSession()
  const { processInfo } = await client.send('SystemInfo.getProcessInfo')
  await client.detach()
  const ids = processInfo.map((p) => p.id).filter(Number.isSafeInteger)
  const samples = []
  const child = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'while ($true) { (Get-Process -Id ' +
        ids.join(',') +
        ' -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum; Start-Sleep -Milliseconds 250 }'
    ],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] }
  )
  child.stdout.setEncoding('utf8')
  let buffer = ''
  child.stdout.on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    for (const line of lines) if (Number(line) > 0) samples.push(Number(line))
  })
  try {
    await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', () => reject(new Error('Memory sampling stopped')))
      child.stdout.once('data', resolve)
    })
  } catch (e) {
    child.kill()
    throw e
  }
  return () => {
    child.kill()
    return { samples: samples.length, baseline: samples[0], peak: Math.max(...samples) }
  }
}

const names = ['source.' + format, 'target.' + format]
// Wait for a real worker read before cancelling. Measure until the interface returns to idle.
async function cancellation(page) {
  const elapsed = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const status = document.getElementById('status')
        let start
        const observer = new MutationObserver(() => {
          if (start === undefined && status.textContent.startsWith('Reading source')) {
            start = performance.now()
            document.getElementById('cancel').click()
          } else if (status.dataset.state !== 'running') {
            observer.disconnect()
            clearTimeout(timer)
            if (start === undefined || !status.textContent.startsWith('Cancelled'))
              reject(new Error('Unexpected cancellation state'))
            else resolve(Math.round(performance.now() - start))
          }
        })
        const timer = setTimeout(() => {
          observer.disconnect()
          reject(new Error('Cancellation timed out'))
        }, 60000)
        observer.observe(status, { childList: true })
        document.getElementById('run').click()
      })
  )
  assert.ok(await page.isHidden('#results'))
  assert.ok(await page.isEnabled('#setup'))
  return elapsed
}

async function measure(mode) {
  const browser = await launch()
  try {
    const p = await browser.newPage()
    p.setDefaultTimeout(300000)
    const unexpected = []
    p.on('pageerror', (e) => unexpected.push(e.message))
    await p.route('**/*', (route) => {
      if (route.request().url().startsWith(origin) && route.request().method() === 'GET')
        return route.continue()
      unexpected.push(route.request().url())
      return route.abort()
    })
    await p.goto(origin)
    console.log('Browser', browser.version(), 'storage', mode)
    for (const [i, slot] of ['source', 'target'].entries()) {
      await p.setInputFiles('#' + slot, join(dir, names[i]))
      await p.waitForSelector('#setup:enabled')
      assert.notEqual(
        await p.getAttribute('#status', 'data-state'),
        'error',
        await p.innerText('#status')
      )
    }
    await p.check('#f0-1')
    await p.selectOption('#f1-2', 'Decimal')
    if (checks === 'grouped') {
      await p.selectOption('#ruleKind', 'Group totals')
      await p.click('#addRule')
      // f1 is key modulo four. Compare the two-place amounts exactly in each group.
      for (const [name, index] of Object.entries({ column: 3, other: 1, target: 3, related: 1 }))
        await p.selectOption('#rule0-' + name, String(index))
      await p.fill('#rule0-tolerance', '0')
    }
    await p.click('#processing summary')
    await p.selectOption('#storageMode', mode)
    await p.selectOption('#partitionSize', target)
    await p.check('#approve')
    const times = []
    for (let trial = 1; trial <= rounds; trial++) {
      const stop = await sampler(browser)
      let workingSet
      await p.evaluate(() => {
        let last = performance.now(),
          gap = 0,
          id
        function tick() {
          const now = performance.now()
          gap = Math.max(gap, now - last)
          last = now
          id = requestAnimationFrame(tick)
        }
        tick()
        window.stopFrames = () => {
          cancelAnimationFrame(id)
          return Math.round(Math.max(gap, performance.now() - last))
        }
      })
      const begin = performance.now()
      try {
        await p.click('#run')
        await p.waitForSelector('#status:not([data-state=running])')
      } finally {
        workingSet = stop()
      }
      const elapsed = Math.round(performance.now() - begin)
      const maxFrameGapMs = await p.evaluate(() => window.stopFrames())
      times.push(elapsed)
      assert.equal(await p.getAttribute('#status', 'data-state'), 'failed', await p.innerText('#status'))
      const r = JSON.parse(await downloadText(p, 'json'))
      const expected = {
        matched: count - 1 - Math.floor(count / 1000),
        mismatch: Math.floor(count / 1000),
        missing: 1,
        excess: 1,
        exceptions: 2 + Math.floor(count / 1000),
        unresolvedSource: 0,
        unresolvedTarget: 0,
        unexpected: 0
      }
      for (const [key, value] of Object.entries(expected)) assert.equal(r.counts[key], value, key)
      assert.deepEqual(r.ledger.at(-1), ['Total', count, count])
      assert.equal(r.processing.storage, mode)
      assert.equal(r.processing.width, width)
      if (checks === 'grouped') {
        // The changed cents fall in group 0. The missing and extra copies affect groups 1 and 2.
        assert.equal(r.checks[0].applicable, 4)
        assert.equal(r.checks[0].failed, 3)
        assert.equal(r.checks[0].status, 'Failed')
      }
      const filterStart = performance.now()
      await p.selectOption('#filter', 'Mismatch')
      await p.waitForFunction(() =>
        document.getElementById('caption').textContent.startsWith('Showing groups')
      )
      const filteredPageMs = Math.round(performance.now() - filterStart)
      const shown = await p.locator('#issues tr').allTextContents()
      assert.equal(shown.length, Math.min(100, expected.mismatch))
      assert.ok(shown.every((line) => line.includes('Mismatch')))
      assert.deepEqual(unexpected, [])
      console.log(
        JSON.stringify({
          trial,
          groupFailures: r.checks[0]?.failed,
          elapsed,
          maxFrameGapMs,
          filteredPageMs,
          filteredRows: shown.length,
          engine: r.engine,
          version: r.version,
          processing: r.processing,
          expected,
          observed: r.counts,
          workingSet
        })
      )
    }
    console.log('Cancellation ms', await cancellation(p))
    assert.deepEqual(unexpected, [])
    times.sort((a, b) => a - b)
    const median = (times[Math.floor((rounds - 1) / 2)] + times[Math.floor(rounds / 2)]) / 2
    if (format === 'parquet' && target === '0') {
      const budget = checks === 'grouped' ? 180000 : 120000
      if (count === 1000000 && mode === 'rescan') timing('Million-row ' + checks, median, budget)
      if (count === 10000 && width === 10 && mode === 'staged') timing('10k staged', median, 3000)
      if (count === 100000 && mode === 'staged') timing('100k staged', median, 15000)
    }
    console.log(
      'Median ms',
      median,
      'worst ms',
      times.at(-1)
    )
  } finally {
    await browser.close()
  }
}
try {
  const b = await launch()
  try {
    await fixtures(b, dir, { [names[0]]: select(false), [names[1]]: select(true) })
  } finally {
    await b.close()
  }
  const bytes = await Promise.all(names.map(async (name) => (await stat(join(dir, name))).size))
  console.log({
    fixture: 1,
    checks,
    width,
    format,
    count,
    bytes,
    platform: platform() + ' ' + release(),
    cpu: cpus()[0].model,
    logicalCpus: cpus().length,
    ram: totalmem()
  })
  for (const mode of selection === 'both' ? ['staged', 'rescan'] : [selection]) await measure(mode)
} finally {
  await server.close()
  await rm(dir, { recursive: true, force: true })
}
