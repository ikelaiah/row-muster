import { openHistory } from './history-view'
import { reviewExport, totalsReport } from './report'
import { csvLine } from './project'
import { download, json } from './export'
import { limit, type Row } from './engine'
import { evidenceColumns, type LineageRun } from './lineage'

const get = (id: string) => document.getElementById(id)!
const control = (id: string) => get(id) as HTMLInputElement
const accounting = ['Export', 'Table', 'Verified', 'Excluded', 'Pending', 'Exceptions', 'Total']
function ledgerRows(run: LineageRun) {
  return (['Source', 'Destination'] as const).flatMap((side) => {
    const rows = run.report.ledger
      .filter((l) => l.side === side)
      .map((l) => {
        const good = l.counts.Verified ?? 0,
          excluded = l.counts.Excluded ?? 0,
          pending = l.counts['Pending verification'] ?? 0
        return [side, l.table, good, excluded, pending, l.total - good - excluded - pending, l.total]
      })
    return [
      ...rows,
      [
        side,
        'Total',
        ...accounting.slice(2).map((_, i) => rows.reduce((sum, row) => sum + Number(row[i + 2]), 0))
      ]
    ]
  })
}
function html(run: LineageRun, detailed: boolean) {
  const r = run.report
  if (!detailed) {
    const rows = ledgerRows(run)
    const totals = ['Source', 'Destination'].map((side) => rows.filter((row) => row[0] === side).at(-1)!)
    download(
      'lineage-totals.html',
      totalsReport('Record lineage', r.state, [
        {
          heading: 'Record accounting',
          columns: ['Disposition', 'Source', 'Destination'],
          rows: accounting.slice(2).map((label, i) => [label, ...totals.map((row) => row[i + 2])])
        },
        {
          heading: 'Link file entries',
          columns: ['Measure', 'Count'],
          rows: [
            ['Entries', Number(r.audit.links)],
            ['Invalid', Number(r.audit.invalid)]
          ]
        }
      ])
    )
    return
  }
  const safe = (x: unknown) =>
    String(x).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const cells = (row: unknown[], tag = 'td') =>
    '<tr>' + row.map((v) => '<' + tag + '>' + safe(v) + '</' + tag + '>').join('') + '</tr>'
  const body = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Row Muster lineage</title>
 <style>body{font:16px/1.5 system-ui;color:#16334a;max-width:70rem;margin:4% auto;padding:1rem}table{border-collapse:collapse;width:100%}td,th{border:1px solid #abc;padding:.4rem;text-align:left}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
 <h1>Row Muster · ${safe(r.state)}</h1><p>${safe(r.inventory)} · ${safe(r.plan.name)} · ${r.time}</p>
 <h2>Record accounting</h2><table><thead>${cells(accounting, 'th')}</thead><tbody>${ledgerRows(run)
   .map((row) => cells(row))
   .join('')}</tbody></table>
 <p>${r.audit.invalid} invalid entries in ${r.audit.links} link rows. Link evidence is counted separately from exported records. Only selected fields and groups are checked.</p>
 <h2>Checks, counts and input fingerprints</h2><pre>${safe(JSON.stringify(r, null, 2))}</pre></html>`
  download('lineage.html', new Blob([body], { type: 'text/html' }))
}

async function csv(run: LineageRun) {
  const chunks: BlobPart[] = [
    'kind,side,table_json,table_number,record,key_json,anchor_key_json,value_json,amount_json,anchor_total_json,member_total_json,status_json,reason_json\r\n'
  ]
  let block = ''
  const quote = (v: unknown) => '"' + JSON.stringify(v).replaceAll('"', '""') + '"'
  for await (const row of run.rows()) {
    const part = Number(row.part)
    const table = run.report.ledger[part]
    block +=
      [
        row.link ? 'Link' : 'Record',
        table.side,
        quote(table.table),
        part,
        row.ordinal,
        ...evidenceColumns.slice(2).map((c) => {
          const v = row[c]
          return quote((c === 'rid' || c === 'parent') && typeof v === 'string' ? csvLine(v) : v)
        })
      ].join(',') + '\r\n'
    if (block.length > 262144) {
      chunks.push(new Blob([block]))
      block = ''
    }
  }
  download('lineage-evidence.csv', new Blob([...chunks, block], { type: 'text/csv;charset=utf-8' }))
}

export function clearResults() {
  get('rememberLineage').onclick = null
  get('lineageResults').hidden = true
  get('traceCaption').textContent = ''
  for (const id of ['traceRows', 'lineageLedger']) get(id).replaceChildren()
  for (const id of ['tracePrev', 'traceNext', 'traceBack', 'lineageCsv', 'lineageJson', 'lineageHtml'])
    get(id).onclick = null
  control('traceFilter').onchange = control('traceSearch').oninput = null
  control('traceSearch').value = ''
}

export function showLineage(run: LineageRun, alive: () => boolean, lock: (on: boolean) => void) {
  const add = (id: string, values: unknown[]) => {
    const tr = document.createElement('tr')
    for (const v of values) tr.insertCell().append(v instanceof Node ? v : String(v ?? '—'))
    get(id).append(tr)
    return tr
  }
  const r = run.report
  for (const row of ledgerRows(run)) {
    const tr = add('lineageLedger', row)
    if (row[1] === 'Total') tr.className = 'total'
  }
  get('lineageResults').hidden = false
  const filter = control('traceFilter'),
    search = control('traceSearch')
  const statuses = new Set(r.ledger.flatMap((l) => Object.keys(l.counts)))
  filter.replaceChildren(
    new Option('All records and links', ''),
    new Option('Exceptions', 'Exceptions'),
    ...[...statuses].map((s) => new Option(s, s)),
    ...(r.audit.links ? [new Option('Link file entries', 'Links')] : [])
  )
  filter.value = r.state === 'Exceptions' ? 'Exceptions' : ''
  let request = 0,
    offset = 0,
    previous = 0,
    parent: string | undefined
  function trace(row: Row) {
    if (row.parent === null || parent !== undefined) return '—'
    const button = document.createElement('button')
    button.textContent = 'Trace'
    button.setAttribute('aria-label', 'Trace group ' + row.parent)
    button.onclick = () => {
      parent = String(row.parent)
      previous = offset
      void page(0)
      get('traceBack').focus()
    }
    return button
  }
  async function page(start: number) {
    const ticket = ++request
    const caption = get('traceCaption')
    get('traceRows').replaceChildren()
    get('traceBack').hidden = parent === undefined
    filter.disabled = search.disabled = parent !== undefined
    control('traceNext').disabled = control('tracePrev').disabled = true
    caption.textContent = 'Loading evidence…'
    try {
      const rows = await run.page(filter.value, search.value, start, parent)
      if (!alive() || ticket !== request) return
      offset = start
      const shown = rows.slice(0, limit)
      for (const row of shown) {
        const t = r.ledger[Number(row.part)]
        const item = add('traceRows', [
          (row.link ? 'Link file' : t.side) + ' · ' + t.table + ' · ' + row.ordinal,
          row.rid,
          row.parent,
          row.status + (row.reason ? ' · ' + row.reason : ''),
          row.attr,
          row.amount,
          row.link || !r.plan.anchor.amount
            ? '—'
            : (row.anchor_total ?? '—') + ' / ' + (row.member_total ?? '—'),
          trace(row)
        ])
        item.cells[3].className = ['Verified', 'Excluded', 'Linked'].includes(String(row.status))
          ? ''
          : 'problem'
      }
      control('tracePrev').disabled = !start
      control('traceNext').disabled = rows.length <= limit
      caption.textContent =
        (parent !== undefined ? 'Group ' + parent + ' · ' : '') +
        (shown.length
          ? 'Showing ' + (start + 1) + '–' + (start + shown.length)
          : 'No records in this view.')
    } catch {
      if (alive() && ticket === request)
        caption.textContent = 'Evidence unavailable. Run the plan again.'
    }
  }
  filter.onchange = search.oninput = () => page(0)
  get('traceBack').onclick = () => {
    parent = undefined
    void page(previous)
    filter.focus()
  }
  get('tracePrev').onclick = () => page(offset - limit)
  get('traceNext').onclick = () => page(offset + limit)
  get('lineageJson').onclick = async () => {
    if ((await reviewExport('lineage', 'JSON')) === 'full' && alive()) json('lineage-results.json', r)
  }
  get('rememberLineage').onclick = () => openHistory(run)
  get('lineageHtml').onclick = async () => {
    const choice = await reviewExport('lineage', 'HTML')
    if (choice !== 'cancel' && alive()) html(run, choice === 'full')
  }
  get('lineageCsv').onclick = async () => {
    if ((await reviewExport('trace', 'CSV')) !== 'full' || !alive()) return
    lock(true)
    get('lineageResults').inert = true
    try {
      await csv(run)
    } catch {
      get('traceCaption').textContent = 'Evidence export failed. No complete file was produced.'
    } finally {
      get('lineageResults').inert = false
      lock(false)
    }
  }
  void page(0)
}
