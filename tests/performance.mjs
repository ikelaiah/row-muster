import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'

// Exercise the actual worker lifecycle without relying on timing thresholds.
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, hmr: false },
  logLevel: 'error'
})
let browser
try {
  await server.listen()
  const origin = server.resolvedUrls.local[0]
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' })
  const p = await browser.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route('**/*', (r) =>
    r.request().url().startsWith(origin) && r.request().method() === 'GET' ? r.continue() : r.abort()
  )
  await p.goto(origin)
  const result = await p.evaluate(async () => {
    const { acquireDatabase, openDatabase, releaseDatabase, clearIdleWorker, bindExport } =
      await import('/src/data.ts')
    const { defaults } = await import('/src/project.ts')
    const { reconcile } = await import('/src/engine.ts')
    const { stage } = await import('/src/plan.ts')
    const project = defaults([['id', 'name'], ['id', 'name']])
    project.fields[0].key = true
    const file = (value) => new File(['id,name\n1,' + value + '\n'], 'records.csv')
    const db = await acquireDatabase()
    const con = await openDatabase(db)
    const input = await bindExport(db, con, 'prior', file('old'))
    const repeated = structuredClone(project)
    repeated.profiling = 'all'
    for (const label of ['label', 'alias']) {
      const target = repeated.headers[1].push(label) - 1
      repeated.fields.push({ ...project.fields[1], source: 1, target, op: 'Uppercase' })
    }
    await con.query(stage(repeated, 'src', input.sql))
    const physical = (await con.query('select * from src_data')).schema.fields.map((f) => f.name)
    const logical = (await con.query('select c1,r1,v1,r2,v2,r3,v3 from src')).get(0).toJSON()
    const before = await db.globFiles('prior.csv')
    releaseDatabase(con)
    const next = await acquireDatabase()
    const fresh = await openDatabase(next)
    const after = await next.globFiles('prior.csv')
    const tables = (await fresh.query('show tables')).numRows
    releaseDatabase(fresh)
    const compare = (a, b, mode) =>
      reconcile(
        [file(a), file(b)], project, new AbortController().signal, () => {},
        undefined, undefined, { mode, target: 0 }
      )
    const first = await compare('left', 'right', 'staged')
    const [row] = await first.page('', '', 0)
    const [raw] = await first.evidence('src', row, 0)
    const exported = []
    for await (const record of first.exceptions()) exported.push([record.a1, record.e1, record.b1])
    first.close()
    const second = await compare('changed', 'changed', 'rescan')
    const matched = second.report.counts.matched
    const issues = await second.page('', '', 0)
    const stalePage = await first.page('', '', 0).catch((e) => e.message)
    const staleStream = await first.exceptions().next().catch((e) => e.message)
    second.close()
    const controller = new AbortController()
    const handoff = acquireDatabase(controller.signal)
    controller.abort()
    const cancelled = await handoff.then(() => 'unexpected success', (e) => e.name)
    clearIdleWorker()
    return {
      physical, logical, stalePage, staleStream, cancelled,
      reused: next === db, before: before.length, after: after.length, tables,
      slim: !('a1' in row) && !('b1' in row) && !('e1' in row) && row.diff1,
      raw: [raw.r1, raw.v1], exported, matched, issues
    }
  })
  assert.deepEqual(result, {
    physical: ['ordinal', 'c0', 'c1', 'omitted', 'v2'],
    logical: { c1: 'old', r1: 'old', v1: 'old', r2: 'old', v2: 'OLD', r3: 'old', v3: 'OLD' },
    stalePage: 'This comparison has closed.',
    staleStream: 'This comparison has closed.',
    cancelled: 'AbortError',
    reused: true, before: 1, after: 0, tables: 0,
    slim: true, raw: ['left', 'left'], exported: [['left', 'left', 'right']], matched: 1, issues: []
  })
  assert.deepEqual(errors, [])
  console.log('Worker isolation, compact pages, text evidence and changed inputs passed')
} finally {
  await browser?.close()
  await server.close()
}
