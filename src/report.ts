import { version } from './project'

const content = {
  evidence: 'Project, rehearsal and table names, counts, rule outcomes and input and configuration fingerprints.',
  readiness: 'Table names, coverage, statuses, counts and rehearsal changes, including filtered rows.',
  batch: 'Source and destination table names, pair statuses and counts.',
  pair: 'Project rules, literal settings, schema names and input fingerprints.',
  lineage: 'Table names, lineage checks, scope decisions and input fingerprints.',
  history: 'All findings, keys, evidence, fingerprints and reviewer notes, regardless of filters.',
  archive: 'Every saved rehearsal, including record identifiers, evidence and reviewer decisions.',
  exceptions: 'Keys and values from every exception group, regardless of filters.',
  rules: 'Rule settings and observed values for all failed checks.',
  crosswalk: 'Source and destination identifiers for every crosswalk issue.',
  trace: 'All record keys, links and checked values across this lineage plan.',
  register: 'All table names, scope decisions, owner names, reasons and exclusion values.'
}
type Choice = 'totals' | 'full' | 'cancel'

/** Consent belongs to a single download. Escape always cancels, even after an earlier full export. */
export async function reviewExport(
  kind: keyof typeof content,
  format: 'HTML' | 'JSON' | 'CSV'
): Promise<Choice> {
  const el = (id: string) => document.getElementById(id)!
  const dialog = el('exportReview') as HTMLDialogElement
  if (dialog.open) return 'cancel'
  const summary = format === 'HTML'
  el('exportTitle').textContent = 'Review ' + format + ' download'
  el('exportScope').textContent = summary
    ? 'The totals report omits names, keys, values, notes and fingerprints. Counts can still be sensitive.'
    : 'This file contains sensitive details. Share it only with authorised reviewers.'
  el('exportWarning').textContent =
    (summary ? 'Detailed report includes ' : 'Includes ') +
    content[kind].replace(/^./, (c) => c.toLowerCase())
  el('exportTotals').hidden = !summary
  el('exportFull').textContent = summary ? 'Download details' : 'Download ' + format
  dialog.returnValue = 'cancel'
  const closed = new Promise<void>((resolve) =>
    dialog.addEventListener('close', () => resolve(), { once: true })
  )
  dialog.showModal()
  el(summary ? 'exportTotals' : 'exportCancel').focus()
  await closed
  if (dialog.returnValue === 'full') return 'full'
  return summary && dialog.returnValue === 'totals' ? 'totals' : 'cancel'
}

export type ReportTable = { heading: string; columns: string[]; rows: (string | number)[][] }

// The summary accepts only separately selected counts and fixed labels. Never serialise a full report here.
export function totalsReport(title: string, outcome: string, sections: ReportTable[]) {
  return tableReport(title, outcome, sections, false)
}

export function tableReport(title: string, outcome: string, sections: ReportTable[], detailed: boolean) {
  const escape = (x: unknown) =>
    String(x).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const tables = sections
    .map(
      ({ heading, columns, rows }) =>
        '<table><caption>' +
        escape(heading) +
        '</caption><thead><tr>' +
        columns.map((c) => '<th scope="col">' + escape(c) + '</th>').join('') +
        '</tr></thead><tbody>' +
        rows
          .map(
            ([label, ...values]) =>
              '<tr><th scope="row">' +
              escape(label) +
              '</th>' +
              values.map((v) => '<td>' + escape(v) + '</td>').join('') +
              '</tr>'
          )
          .join('') +
        '</tbody></table>'
    )
    .join('')
  return new Blob(
    [
      `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>Row Muster · ${escape(title)} ${detailed ? 'details' : 'totals'}</title>
    <style>body{font:16px/1.5 system-ui;color:#162f42;margin:3% auto;padding:1rem;max-width:58rem}
    h1,caption{color:#055e55}caption{font-size:1.2rem;font-weight:700;text-align:left;margin:1em 0 .4em}
    table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{padding:.4rem;border:1px solid #acbbc6;overflow-wrap:anywhere;text-align:right}
    th:first-child{text-align:left}tr{break-inside:avoid}caption{break-after:avoid}@media print{body{font-size:10pt;margin:0}}</style></head>
    <body><main><p>Row Muster v${version} · ${detailed ? 'Includes table names' : 'Totals only'}</p><h1>${escape(title)}</h1>
    <p>${escape(outcome)}</p>${tables}<p>Only supplied data and configured checks are covered. Counts can be sensitive. ${detailed ? 'Keep table names private.' : 'This report omits identifying details and cannot reproduce the run.'}</p></main></body></html>`
    ],
    { type: 'text/html;charset=utf-8' }
  )
}
