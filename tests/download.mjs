import { readFile } from 'node:fs/promises'

const reviewed = new Set([
  'csv',
  'json',
  'html',
  'ruleCsv',
  'linkCsv',
  'register',
  'lineageHtml',
  'lineageJson',
  'lineageCsv',
  'changesCsv',
  'changesHtml',
  'saveHistory'
])

// Choose the detailed path explicitly so all existing evidence assertions exercise the same formats.
export async function downloadText(page, id, choice = 'full') {
  const event = page.waitForEvent('download')
  await page.click('#' + id)
  if (reviewed.has(id)) await page.click(choice === 'totals' ? '#exportTotals' : '#exportFull')
  return readFile(await (await event).path(), 'utf8')
}
