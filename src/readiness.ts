import {
  checkTotals, compareBatches, readBatch, readiness, saveBatch, snapshot,
  type Batch, type BatchOutcome, type BatchRow
} from './batch-evidence'
import { download } from './export'
import type { Inventory, Table } from './inventory'
import { InputError } from './project'
import { reviewExport, tableReport, type ReportTable } from './report'

const el = (id: string) => document.getElementById(id)!
const input = (id: string) => el(id) as HTMLInputElement
const text = (id: string, value: string | number) => { el(id).textContent = String(value) }
type Review = ReturnType<typeof compareBatches>['rows'][number]
const count = (r?: BatchRow) => r?.result?.counts.exceptions ?? '—'
const quantity = (n: number, unit: string) => n.toLocaleString() + ' ' + unit + (n === 1 ? '' : 's')

function checks(row?: BatchRow) {
  if (!row?.result) return '—'
  const { blocking, warnings, unchecked } = checkTotals(row.result)
  return [
    blocking && blocking + ' blocking',
    warnings && quantity(warnings, 'warning'),
    unchecked && unchecked + ' unevaluated',
    row.result.crosswalkIssues && quantity(row.result.crosswalkIssues, 'crosswalk issue')
  ].filter(Boolean).join(' · ') || (row.result.rules.length ? 'Passed' : '—')
}

function details(rows: Review[], compare: boolean, live: boolean): ReportTable {
  return {
    heading: 'Source coverage',
    columns: ['Source', 'Destination', 'Scope', 'Treatment', 'Status', 'Source rows', 'Destination rows',
      'Exceptions', 'Checks', ...(compare ? ['Prior status', 'Prior exceptions', 'Change',
        live ? 'Verification' : 'Comparison'] : [])],
    rows: rows.map(({ source, before, after, change, verification }) => {
      const c = after?.result?.counts
      return [source, after?.destination || '—', after?.scope ?? '—', after?.treatment ?? '—',
        after?.status ?? 'Absent', c?.source ?? '—', c?.destination ?? '—', count(after), checks(after),
        ...(compare ? [before?.status ?? 'Absent', count(before), change, verification] : [])]
    })
  }
}

function csv(table: ReportTable) {
  const quote = (value: string | number) => {
    const s = String(value)
    return '"' + (/^\s*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"'
  }
  return new Blob([[table.columns, ...table.rows].map(row => row.map(quote).join(',') + '\r\n').join('')],
    { type: 'text/csv;charset=utf-8' })
}

function totals(batch: Batch, rows: Review[], compare: boolean): ReportTable[] {
  const s = readiness(batch)
  const sections: ReportTable[] = [
    { heading: 'Source coverage', columns: ['Measure', 'Count'], rows: [
      ['Required', s.required], ['Partial', s.partial], ['Completed', s.completed], ['Matched', s.matched],
      ['Pairs with exceptions', s.failed], ['Blocked', s.blocked], ['Unfinished', s.unfinished],
      ['Separate or unsupported', s.separate], ['Pending scope', s.pending], ['Excluded', s.excluded],
      ['Repeated destinations', s.shared]
    ] },
    { heading: 'Completed comparisons', columns: ['Measure', 'Count'], rows: [
      ['Source rows', s.source], ['Destination rows', s.destination], ['Exception groups', s.exceptions],
      ['Crosswalk issues', s.crosswalk], ['Failed blocking rules', s.blocking],
      ['Warnings', s.warnings], ['Unevaluated rules', s.unchecked]
    ] }
  ]
  if (compare) {
    const changes = new Map<string, number>()
    for (const { change } of rows) changes.set(change, (changes.get(change) ?? 0) + 1)
    sections.push({ heading: 'Rehearsal changes', columns: ['Change', 'Sources'], rows: [...changes] })
  }
  return sections
}

export function readinessDialog(
  inventory: () => Inventory,
  outcomes: () => Map<Table, BatchOutcome>,
  investigate: (t: Table) => void
) {
  const dialog = el('readiness') as HTMLDialogElement
  const body = el('readinessBody') as HTMLFieldSetElement
  const view = el('batchView') as HTMLSelectElement
  const filter = el('readinessFilter') as HTMLSelectElement
  const search = input('readinessSearch')
  const progress = el('readinessProgress') as HTMLProgressElement
  let live: Batch, baseline: Batch | undefined, other: Batch | undefined
  let generation = 0
  let rows: Review[] = []
  const reasons = new Map<string, string>()
  let page = 0
  const summary = () => view.value === 'baseline' ? baseline! : view.value === 'other' ? other! : live
  const current = () => view.value === 'live'
  const comparing = () => !!baseline && view.value !== 'baseline'
  const name = (b: Batch) => [
    b.project, b.name, new Date(b.time).toLocaleString(), 'v' + b.version
  ].join(' · ')
  const notice = (s = '', error = false) => {
    text('evidenceMessage', s)
    el('evidenceMessage').classList.toggle('problem', error)
  }
  function lock(busy: boolean) {
    body.disabled = busy
    view.disabled = input('openEvidence').disabled = busy
    input('compareEvidence').disabled = input('verifyBatch').disabled = busy || !baseline
    input('forgetEvidence').disabled = busy
  }
  function renderPage(start = 0) {
    const query = search.value.toLowerCase()
    const selected = rows.filter(({ source, before, after, change, verification }) =>
      (filter.value === 'All sources' ||
        (filter.value === 'Needs attention' && !['Matched', 'Excluded'].includes(after?.status ?? '')) ||
        filter.value === change || filter.value === verification || filter.value === after?.status) &&
      [source, before?.destination, after?.destination].some(s => s?.toLowerCase().includes(query)))
    page = start
    const end = Math.min(selected.length, start + 50)
    input('readyPrev').disabled = start === 0
    input('readyNext').disabled = end >= selected.length
    text('readyPage', end ? (start + 1) + '–' + end + ' of ' + selected.length : 'No sources')
    const head = document.createElement('tr')
    for (const value of ['Source → Destination', 'Scope', 'Status', 'Exceptions', 'Checks',
      ...(comparing() ? ['Prior', 'Change', current() ? 'Verification' : 'Comparison'] : []),
      ...(current() ? ['Action'] : [])]) {
      const th = document.createElement('th')
      th.textContent = value
      head.append(th)
    }
    el('readyHead').replaceChildren(head)
    const tables = new Map(inventory().tables.filter(t => t.side === 'Source').map(t => [t.name, t]))
    el('readyRows').replaceChildren()
    for (const { source, before, after, change, verification } of selected.slice(start, end)) {
      const tr = document.createElement('tr')
      const th = document.createElement('th')
      th.scope = 'row'
      const target = (after ?? before)?.destination
      th.textContent = source + (target ? ' → ' + target : '')
      tr.append(th)
      const cell = (value: string | number, note?: string) => {
        const td = tr.insertCell()
        td.textContent = String(value)
        if (note) {
          const small = document.createElement('small')
          small.textContent = note
          td.append(small)
        }
        return td
      }
      cell(after?.scope ?? '—', after?.treatment)
      const counts = after?.result?.counts
      cell(after?.status ?? 'Absent', counts ? counts.source + ' → ' + quantity(counts.destination, 'row') :
        current() ? reasons.get(source) : undefined)
      cell(count(after))
      cell(checks(after))
      if (comparing()) {
        cell(count(before), before?.status)
        const trend = cell(change)
        if (['Regression', 'Lost coverage'].includes(change)) trend.className = 'decline'
        if (['Improved', 'Resolved'].includes(change)) trend.className = 'gain'
        cell(verification)
      }
      if (current()) {
        const td = tr.insertCell()
        const table = tables.get(source)
        if (table && after && after.status !== 'Excluded') {
          const button = document.createElement('button')
          button.textContent = 'Investigate'
          button.setAttribute('aria-label', 'Investigate ' + source)
          button.onclick = () => { dialog.close(); investigate(table) }
          td.append(button)
        }
      }
      el('readyRows').append(tr)
    }
  }
  function render() {
    const batch = summary()
    const s = readiness(batch)
    const diff = comparing() ? compareBatches(baseline!, batch) : undefined
    rows = diff?.rows ?? batch.rows.map(after => ({
      source: after.source, after, before: undefined, change: '', verification: ''
    }))
    view.options[1].disabled = !baseline
    view.options[2].disabled = !other
    el('forgetEvidence').hidden = !baseline
    el('readyBatch').hidden = el('rehearsalLabel').hidden = el('saveEvidence').hidden = !current()
    input('saveEvidence').disabled = !batch.rows.length || !batch.project
    if (view.value === 'other') {
      for (const row of rows) if (row.verification === 'Reproduced') row.verification = 'Same evidence'
    }
    text('readinessProject', (current() ? 'Live · ' + batch.project : 'Saved evidence · Read only · ' + name(batch)) +
      (diff ? ' / Baseline · ' + name(baseline!) : ''))
    text('readinessState', (current() ? '' : 'Saved · ') + s.state)
    el('readinessState').classList.toggle('complete', s.state === 'Ready for review')
    progress.max = s.required || 1
    progress.value = s.completed
    text('coverageCount', s.completed + ' of ' + s.required + ' in scope' +
      (s.required ? ' · ' + (s.completed * 100 / s.required).toFixed(1) + '%' : ''))
    text('readyMatches', s.matched)
    text('readyExceptions', s.exceptions)
    text('readyRules', s.blocking)
    text('readyScope', s.blocked + ' blocked · ' + s.unfinished + ' unfinished · ' + s.pending +
      ' pending scope · ' + s.separate + ' separate or unsupported · ' + s.excluded + ' excluded · ' + s.partial + ' partial')
    text('readyCounts', [quantity(s.source, 'source row'), quantity(s.destination, 'destination row'),
      quantity(s.shared, 'repeated destination')].join(' · '))
    text('readyChecks', [quantity(s.failed, 'pair') + ' with exceptions', quantity(s.crosswalk, 'crosswalk issue'),
      quantity(s.warnings, 'rule warning'), quantity(s.unchecked, 'unevaluated rule')].join(' · '))
    text('verifySummary', !diff ? '' : current() ? (diff.reproduced ?
      'Batch reproduced. Original exceptions and warnings still apply.' :
      'Batch not reproduced. Review verification and coverage by source.') :
      'Comparing two saved batches. Only a local rerun can verify results.')
    const choices = new Set(['All sources', 'Needs attention'])
    rows.forEach(r => {
      if (r.after) choices.add(r.after.status)
      if (r.change) choices.add(r.change)
      if (r.verification) choices.add(r.verification)
    })
    filter.replaceChildren(...Array.from(choices, s => new Option(s, s)))
    search.value = ''
    lock(false)
    renderPage()
  }
  function clearLive() {
    generation++
    rows = []
    reasons.clear()
    el('readyRows').replaceChildren()
    text('readinessProject', '')
    search.value = ''
    live = { name: '', project: '', version: '', time: '', rows: [] }
  }
  function reset() {
    clearLive()
    baseline = other = undefined
    view.value = 'live'
    input('batchName').value = 'Rehearsal 1'
  }
  el('openReadiness').onclick = async () => {
    const token = ++generation
    view.value = 'live'
    lock(true)
    body.hidden = true
    notice('Checking source coverage…')
    dialog.showModal()
    try {
      const entries = outcomes()
      reasons.clear()
      for (const [table, outcome] of entries) {
        if (outcome.detail && !outcome.result && outcome.status !== 'Not run')
          reasons.set(table.name, outcome.detail)
      }
      const next = await snapshot(inventory(), entries)
      if (token !== generation) return
      live = next
      notice()
      body.hidden = false
      render()
    } catch {
      notice('Could not calculate readiness. Use localhost or HTTPS and check the inventory.', true)
    }
  }
  dialog.onclose = () => { if (!dialog.open) clearLive() }
  el('closeReadiness').onclick = () => dialog.close()
  el('readyBatch').onclick = () => { dialog.close(); el('openBatch').click() }
  view.onchange = () => { notice(); render() }
  filter.onchange = search.oninput = () => renderPage()
  el('readyPrev').onclick = () => renderPage(page - 50)
  el('readyNext').onclick = () => renderPage(page + 50)
  el('verifyBatch').onclick = () => {
    view.value = 'live'
    notice('Comparing the saved baseline with the latest local batch results. Run approved pairs first.')
    render()
  }
  el('forgetEvidence').onclick = () => {
    baseline = other = undefined
    view.value = 'live'
    notice()
    render()
  }
  for (const [button, id] of [['openEvidence', 'baselineFile'], ['compareEvidence', 'otherFile']]) {
    const picker = input(id)
    el(button).onclick = () => picker.click()
    picker.onchange = async () => {
      const file = picker.files?.[0]
      picker.value = ''
      if (!file) return
      const token = ++generation
      lock(true)
      notice('Validating evidence…')
      try {
        const batch = await readBatch(file)
        if (token !== generation) return
        if (id === 'baselineFile') {
          baseline = batch
          other = undefined
          view.value = 'baseline'
        } else {
          other = batch
          view.value = 'other'
        }
        render()
        notice('Saved evidence is read only. Local results and approvals are unchanged.')
      } catch (e) {
        if (token === generation) notice(e instanceof InputError ? e.message : 'Invalid batch evidence file.', true)
      } finally {
        if (token === generation) lock(false)
      }
    }
  }
  el('saveEvidence').onclick = async () => {
    const label = input('batchName').value.trim()
    if (!label) return notice('Enter a rehearsal name.', true)
    if (await reviewExport('evidence', 'JSON') !== 'full') return
    try {
      const time = new Date().toISOString()
      download('migration-' + time.slice(0, 10) + '.rowmuster-batch.json',
        await saveBatch({ ...live, name: label, time }))
      notice('Batch download requested. Keep the evidence private.')
    } catch (e) {
      notice(e instanceof InputError ? e.message : 'Could not save this batch.', true)
    }
  }
  el('readyCsv').onclick = async () => {
    if (await reviewExport('readiness', 'CSV') === 'full')
      download('readiness.csv', csv(details(rows, comparing(), current())))
  }
  el('readyReport').onclick = async () => {
    const choice = await reviewExport('readiness', 'HTML')
    if (choice === 'cancel') return
    const batch = summary()
    const sections = totals(batch, rows, comparing())
    const full = choice === 'full'
    if (full) sections.push(details(rows, comparing(), current()))
    const description = (current() ? 'Session' : 'Saved evidence') + ' · ' + readiness(batch).state +
      (full ? ' · ' + el('readinessProject').textContent : '') + '. ' + el('verifySummary').textContent +
      ' Shared destinations count per pair. Separate plans require independent review. This report cannot establish migration sign-off.'
    download('readiness-' + choice + '.html', tableReport('Migration readiness', description, sections, full))
  }
  return { reset }
}
