import { finding, identity, type Run } from './engine'
import { totalsReport } from './report'
import { sourceName, complex, args, mapped, type Project } from './project'
import { keys, values } from './plan'

export function download(name: string, content: Blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(content)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

export function json(name: string, value: unknown) {
  download(name, new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
}

export function profileRows({ project: p, profiles }: Run['report']) {
  return profiles.flatMap((row, j) =>
    mapped(p).map((i) => [
      j ? 'Destination' : 'Source',
      p.headers[j][j ? p.fields[i].target : (p.fields[i].source ?? i)],
      row['n' + i],
      row['e' + i],
      row['b' + i]
    ])
  )
}

export function rule(p: Project, i: number) {
  const f = p.fields[i]
  if (f.key) return p.crosswalk ? 'Crosswalk key' : 'Exact key'
  if (complex(f.op)) {
    const settings = args(p, f)
    if (f.op !== 'Split field') settings[0] = p.headers[0][Number(settings[0])]
    return f.op + ' · ' + JSON.stringify(settings)
  }
  if (f.op === 'Decimal') return 'Decimal ±' + f.option
  return [f.op, f.option].filter(Boolean).join(' · ')
}

export function html(r: Run['report'], detailed: boolean) {
  if (!detailed) {
    const sections = [
      { heading: 'Record accounting', columns: ['Disposition', 'Source', 'Destination'], rows: r.ledger }
    ]
    if (r.translation)
      sections.push({
        heading: 'Identifier crosswalk',
        columns: ['Measure', 'Count'],
        rows: [
          ['Records', r.translation.rows],
          ['Records with issues', r.translation.problems],
          ['Untranslated source records', r.counts.noTranslation]
        ]
      })
    if (r.checks.length)
      sections.push({
        heading: 'Business rules',
        columns: ['Result', 'Rules'],
        rows: [
          ...['Passed', 'Failed', 'Warning'].map((status) => [
            status,
            r.checks.filter((c) => c.status === status).length
          ]),
          ['Unevaluated', r.checks.filter((c) => !c.applicable).length]
        ]
      })
    download(
      'reconciliation-totals.html',
      totalsReport(
        'Reconciliation',
        r.outcome + ' · ' + r.counts.exceptions + ' exception groups',
        sections
      )
    )
    return
  }
  const escape = (v: unknown) =>
    String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const table = (title: string, names: string[], rows: unknown[][]) =>
    '<h2>' +
    title +
    '</h2><table><thead><tr>' +
    names.map((n) => '<th scope="col">' + n + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows
      .map((row) => '<tr>' + row.map((v) => '<td>' + escape(v) + '</td>').join('') + '</tr>')
      .join('') +
    '</tbody></table>'
  const p = r.project
  const body = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Row Muster reconciliation</title>
    <style>body{font:16px/1.5 system-ui;color:#16334a;max-width:64rem;margin:4% auto;padding:1rem}
    table{border-collapse:collapse;width:100%}td,th{border:1px solid #abc;padding:.4rem;text-align:left}
    h2{break-after:avoid}tr{break-inside:avoid}pre,td{white-space:pre-wrap;overflow-wrap:anywhere}
    @media print{body{font-size:10pt;margin:0}}</style>
    <h1>Row Muster · ${r.outcome}</h1><p>${r.time} · v${r.version} · DuckDB ${escape(r.engine)}</p>
    ${r.inventory ? '<p>' + escape(r.inventory.name) + ' · ' + escape(r.inventory.source) + ' → ' + escape(r.inventory.decision.target) + '</p>' : ''}
    ${r.translation ? '<h2>Identifier crosswalk</h2><p>' + r.translation.rows + ' crosswalk records · ' + r.translation.problems + ' records with issues. ' + r.counts.noTranslation + ' source records lacked translations. Ambiguous links affected ' + r.counts.ambiguousSource + ' source and ' + r.counts.ambiguousTarget + ' destination records. The third fingerprint identifies the crosswalk.</p>' : ''}
    <p>${r.counts.exceptions} exception groups. Row comparison covers supplied exports and mapped fields.
    Matching totals do not establish export completeness.</p>
    ${table('Record accounting', ['Disposition', 'Source', 'Destination'], r.ledger)}
    ${table(
      'Mapping',
      ['Source', 'Destination', 'Rule', 'Nullable'],
      p.fields.map((f, i) => [
        sourceName(p, i),
        p.headers[1][f.target] ?? 'Ignored',
        rule(p, i),
        f.nullable
      ])
    )}
    <p>Exclusion reason · ${escape(p.exclude?.reason ?? 'None')}</p>
    <p>Duplicate key groups · ${r.counts.sourceDuplicateKeys} source, ${r.counts.targetDuplicateKeys} destination.</p>
    ${table('Profile before exclusions', ['Side', 'Column', 'Null', 'Empty', 'Invalid'], profileRows(r))}
    ${
      r.checks.length
        ? table(
            'Business rules',
            ['Name', 'Expectation', 'Severity', 'Checked', 'Unit', 'Failed', 'Result', 'Related input'],
            r.checks.map((c) => [
              c.name,
              c.expectation,
              c.severity,
              c.applicable ?? '—',
              c.unit,
              c.failed ?? '—',
              c.status,
              c.referenceInput ?? '—'
            ])
          )
        : ''
    }
    ${
      r.advanced.length
        ? table(
            'Advanced profile before exclusions',
            ['Export', 'Column', 'Rows', 'Distinct', 'Null', 'Empty', 'Length', 'Findings'],
            r.advanced.map((f) => [
              f.side,
              f.column,
              f.rows,
              f.distinct,
              f.nulls,
              f.empty,
              f.shortest === null ? '—' : f.shortest + '–' + f.longest,
              f.findings.join(' ')
            ])
          ) +
          '<p>Findings are indicators for review. Changes in scope or transformations can explain differences. Local values omitted.</p>'
        : ''
    }
    <h2>Reproduction details</h2><p>Source and destination first, followed by any crosswalk and related files. Related input numbers start at 1 for the source. Each fingerprint hashes the concatenated binary SHA-256 digests of consecutive 4 MiB blocks.</p>
    <pre>${escape(JSON.stringify({ inputs: r.inputs, processing: r.processing, project: p, inventory: r.inventory }, null, 2))}</pre></html>`
  download('row-muster.html', new Blob([body], { type: 'text/html' }))
}

export async function csv(run: Run) {
  const p = run.report.project
  // JSON within CSV preserves text identifiers and prevents spreadsheet formulas.
  const line = (items: unknown[]) =>
    items.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(',') + '\r\n'
  const chunks: BlobPart[] = [
    line([
      'key_json',
      'finding',
      'source_count',
      'destination_count',
      'excluded_count',
      'comparison_json',
      ...(p.crosswalk ? ['source_key_json'] : [])
    ])
  ]
  let block = ''
  for await (const r of run.exceptions()) {
    const evidence =
      r.status === 'Matched' || r.status === 'Mismatch'
        ? values(p)
            .filter((i) => r['diff' + i])
            .map((i) => ({
              field: sourceName(p, i),
              source: r['a' + i],
              expected: r['e' + i],
              destination: r['b' + i]
            }))
        : []
    block += line([
      JSON.stringify(identity(p, r)),
      finding(p, r),
      Number(r.sc) + Number(r.ec),
      r.tc,
      r.ec,
      JSON.stringify(evidence),
      ...(p.crosswalk ? [JSON.stringify(keys(p).map((i) => r['original' + i]))] : [])
    ])
    if (block.length > 262144) {
      chunks.push(new Blob([block]))
      block = ''
    }
  }
  download('exceptions.csv', new Blob([...chunks, block], { type: 'text/csv;charset=utf-8' }))
}
export async function linkCsv(run: Run) {
  const ids = keys(run.report.project)
  const blocks: BlobPart[] = ['record,source_key_json,destination_key_json,issue\r\n']
  let block = ''
  for await (const r of run.badLinks()) {
    const tuple = (prefix: string) =>
      '"' + JSON.stringify(ids.map((i) => r[prefix + i])).replaceAll('"', '""') + '"'
    block += [r.ordinal, tuple('a'), tuple('b'), r.issue].join(',') + '\r\n'
    if (block.length > 262144) {
      blocks.push(new Blob([block]))
      block = ''
    }
  }
  download('crosswalk-issues.csv', new Blob([...blocks, block], { type: 'text/csv;charset=utf-8' }))
}

export async function ruleCsv(run: Run) {
  const blocks: BlobPart[] = [
    'rule_number,rule_json,severity,export,record,observed_json,detail_json,expectation_json\r\n'
  ]
  const quoted = (v: unknown) => '"' + JSON.stringify(v).replaceAll('"', '""') + '"'
  let block = ''
  for await (const row of run.failures()) {
    const i = Number(row.rule_id)
    const c = run.report.checks[i]
    const r = run.report.project.rules![i]
    block +=
      [
        i + 1,
        quoted(c.name),
        c.severity,
        row.ordinal === null ? 'Both' : r.side ? 'Destination' : 'Source',
        row.ordinal,
        quoted(row.observed),
        quoted(row.detail),
        quoted(c.expectation)
      ].join(',') + '\r\n'
    if (block.length > 262144) {
      blocks.push(new Blob([block]))
      block = ''
    }
  }
  download('rule-failures.csv', new Blob([...blocks, block], { type: 'text/csv;charset=utf-8' }))
}
