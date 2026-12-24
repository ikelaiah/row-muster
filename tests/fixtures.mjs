import { createServer } from 'vite'
import { join } from 'node:path'

// Make typed, multi-row-group files in a separate context. No private exports or native tools needed.
export async function fixtures(browser, dir, queries) {
  const server = await createServer({
    server: { host: '127.0.0.1', port: 0, hmr: false },
    logLevel: 'error'
  })
  const page = await browser.newPage()
  try {
    await server.listen()
    const origin = server.resolvedUrls.local[0]
    await page.route('**/*', (route) =>
      route.request().url().startsWith(origin) ? route.continue() : route.abort()
    )
    await page.goto(origin)
    await page.evaluate(async () => {
      const { database, openDatabase, loadParquet } = await import('/src/data.ts')
      const db = database()
      const con = await openDatabase(db)
      await loadParquet(con)
      window.writeFixture = async (name, select) => {
        const options = name.endsWith('.parquet')
          ? 'format parquet, row_group_size 8192'
          : 'format csv, header'
        await con.query('copy (' + select + ") to '" + name + "' (" + options + ')')
        const file = await db.copyFileToBuffer(name)
        await db.dropFile(name)
        const link = document.createElement('a')
        link.download = name
        link.href = URL.createObjectURL(new Blob([file]))
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 30000)
      }
    })
    for (const [name, sql] of Object.entries(queries)) {
      const ready = page.waitForEvent('download', { timeout: 180000 })
      const [download] = await Promise.all([
        ready,
        page.evaluate(([n, s]) => window.writeFixture(n, s), [name, sql])
      ])
      await download.saveAs(join(dir, name))
    }
  } finally {
    await page.close()
    await server.close()
  }
}
