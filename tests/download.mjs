import { readFile } from 'node:fs/promises'
import { contract } from './contract.mjs'

const reviewed = new Set([
  'csv',
  'json',
  'html',
  'ruleCsv',
  'linkCsv',
  'register',
  'batchReport',
  'saveEvidence',
  'readyCsv',
  'readyReport',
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
  const file = await event
  const text = await readFile(await file.path(), 'utf8')
  if (file.suggestedFilename().endsWith('.json')) contract(JSON.parse(text))
  return text
}
