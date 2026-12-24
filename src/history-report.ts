import { download } from './export'
import { findingId, type HistoryBook, type Snapshot, type Change } from './history'

const escape = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
function table(title: string, headings: string[], values: string[][]) {
  const head = headings.map((x) => '<th scope="col">' + escape(x) + '</th>').join('')
  const body = values
    .map((row) => '<tr>' + row.map((x) => '<td>' + escape(x) + '</td>').join('') + '</tr>')
    .join('')
  return (
    '<table><caption>' +
    title +
    '</caption><thead><tr>' +
    head +
    '</tr></thead><tbody>' +
    body +
    '</tbody></table>'
  )
}

/** Export the complete selection. Keep user text inside JSON strings in spreadsheet cells. */
export function exportComparison(
  format: 'Csv' | 'Html',
  book: HistoryBook,
  a: Snapshot | undefined,
  b: Snapshot,
  rows: Change[],
  evidence: string[][]
) {
  const decisions = new Map<string, string[]>()
  for (const d of book.decisions) {
    const run = book.runs[d.run]
    if (run.time > b.time) continue
    const log = decisions.get(d.id) ?? []
    log.push([run.name, d.at, d.owner, d.decision, d.reason].join(' · '))
    decisions.set(d.id, log)
  }
  const headers = [
    'Change',
    'Key',
    'Check',
    'Finding',
    'Reason',
    'Prior evidence',
    'Current evidence',
    'Decision history'
  ]
  const lines = rows.map(({ state, finding: f, reason, before, after }) => [
    state,
    JSON.stringify(f.key),
    f.check,
    f.category,
    reason,
    before?.evidence.join('\n') ?? '—',
    after?.evidence.join('\n') ?? '—',
    decisions.get(findingId(f))?.join('\n') ?? '—'
  ])
  if (format === 'Csv') {
    const quote = (v: string) => '"' + JSON.stringify(v).replaceAll('"', '""') + '"'
    const csv = [
      ['Series', 'Baseline', 'Current', ...headers].join(','),
      ...lines.map((line) => [book.series, a?.name ?? '', b.name, ...line].map(quote).join(','))
    ]
    download(
      'rehearsal-changes.csv',
      new Blob([csv.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' })
    )
    return
  }
  const summary = [a, b]
    .map((s) => (s ? '<p>' + escape(s.name + ' · ' + s.summary) + '</p>' : ''))
    .join('')
  const html =
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>Row Muster · Rehearsal comparison</title>' +
    '<style>body{font:14px/1.5 system-ui;color:#142f43}table{border-collapse:collapse;width:100%;table-layout:fixed}' +
    'caption{font-weight:bold;text-align:left;margin:1em 0}td,th{padding:.45em;text-align:left;vertical-align:top;' +
    'border:1px solid #adbec7;overflow-wrap:anywhere;white-space:pre-wrap}tr{break-inside:avoid}@page{size:landscape}' +
    '@media print{body{font-size:9pt}}</style><h1>' +
    escape(book.series) +
    '</h1>' +
    summary +
    '<p>All findings are shown. Prior evidence is the last observation up to the baseline. Decisions are self-reported and do not change results.</p>' +
    table('Findings and decisions', headers, lines) +
    table('Coverage and fingerprints', ['Check or input', 'Baseline', 'Current'], evidence) +
    '</html>'
  download('rehearsal-comparison.html', new Blob([html], { type: 'text/html;charset=utf-8' }))
}
