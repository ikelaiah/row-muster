import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const origin = server.resolvedUrls.local[0]
let browser
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' })
  const p = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1100, height: 840 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route('**/*', (r) =>
    r.request().method() === 'GET' && r.request().url().startsWith(origin) ? r.continue() : r.abort()
  )
  await p.addInitScript({ path: 'node_modules/axe-core/axe.min.js' })
  await p.goto(origin)
  const el = (id) => p.locator('#' + id)
  const enter = async (id) => {
    await el(id).focus()
    await p.keyboard.press('Enter')
  }
  async function scan(name) {
    const violations = await p.evaluate(async () => {
      const { violations } = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
        resultTypes: ['violations']
      })
      return violations.map((v) => [
        v.id,
        v.nodes.length,
        v.nodes.slice(0, 4).map((n) => n.target),
        v.nodes[0].failureSummary.slice(0, 180)
      ])
    })
    console.log(name, JSON.stringify(violations))
    if (violations.length) errors.push(name)
  }
  await scan('Quick compare')
  await p.keyboard.press('Tab')
  assert.equal(await p.evaluate(() => document.activeElement.textContent), 'Skip to workspace')
  await p.keyboard.press('Enter')
  await p.keyboard.press('Tab')
  assert.ok(
    await el('showQuick').evaluate(
      (e) => document.activeElement === e && getComputedStyle(e).outlineStyle !== 'none'
    )
  )
  await enter('privacy')
  await el('privacyDialog').waitFor()
  await scan('Data privacy')
  for (const width of [320, 390, 768, 1024, 1440]) {
    await p.setViewportSize({ width, height: 800 })
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'workspace ' + width)
    assert.ok(await el('privacyDialog').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
  }
  await p.keyboard.press('Escape')
  assert.ok(await el('privacy').evaluate((e) => document.activeElement === e))
  await enter('requirements')
  assert.equal(await el('requirements').getAttribute('aria-expanded'), 'true')
  assert.ok(await el('fileHelp').isVisible())
  await enter('requirements')
  assert.ok(await el('fileHelp').isHidden())
  await enter('demo')
  await el('results').waitFor({ timeout: 90000 })
  assert.match(await p.locator('.steps [aria-current="step"]').innerText(), /Reconcile/)
  await scan('Results')
  if (!(await el('status').evaluate((e) => e === document.activeElement)))
    errors.push('Lost focus after comparison')
  const unnamed = await p
    .locator('.scroll')
    .evaluateAll(
      (nodes) => nodes.filter((e) => e.tabIndex !== 0 || !e.getAttribute('aria-label')).length
    )
  if (unnamed) errors.push(unnamed + ' unnamed or inaccessible scrolling areas')
  await el('issues').locator('button').first().press('Enter')
  await el('evidence').locator('tr').first().waitFor()
  await scan('Record evidence')
  await p.keyboard.press('Escape')
  assert.ok(
    await el('issues')
      .locator('button')
      .first()
      .evaluate((e) => document.activeElement === e)
  )
  await enter('html')
  await scan('Download review')
  for (const width of [320, 768, 1280]) {
    await p.setViewportSize({ width, height: 900 })
    assert.ok(await el('exportReview').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    if (process.env.REVIEW_SCREENSHOTS)
      await p.screenshot({ path: '../../work/review-' + width + '.png' })
  }
  await p.keyboard.press('Escape')
  assert.ok(await el('html').evaluate((e) => document.activeElement === e))
  await enter('showInventory')
  await enter('school')
  await scan('Inventory')
  await enter('openReadiness')
  await el('readinessBody').waitFor()
  await scan('Migration readiness')
  await p.keyboard.press('Escape')
  await enter('openBatch')
  await scan('Batch reconciliation')
  await p.keyboard.press('Escape')
  assert.ok(await el('openBatch').evaluate((e) => document.activeElement === e))
  p.once('dialog', (d) => d.accept())
  await enter('lineageDemo')
  await el('lineage').waitFor()
  await scan('Lineage')
  await p.keyboard.press('Escape')
  await enter('showHistory')
  await scan('Rehearsals')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
