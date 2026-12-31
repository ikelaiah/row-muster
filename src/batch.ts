import { capturePair, type BatchOutcome } from './batch-evidence'
import { readinessDialog } from './readiness'
import { reconcile, type Run } from './engine'
import { download } from './export'
import { current, included, ref, type Inventory, type Table } from './inventory'
import { waitForJob } from './jobs'
import { InputError, needsFile, validate, type Pair, type Project } from './project'
import { reviewExport, tableReport, type ReportTable } from './report'

export type AuxiliaryFiles = { walk?: File; related?: ReadonlyMap<number, File> }
type Job = AuxiliaryFiles & { files: Pair<File>; mapping: Project }
type Outcome = BatchOutcome & { detail: string }
type Entry = { table: Table; job?: Job; outcome: Outcome }

export function pairStatus(state: string) {
  if (state === 'matched') return 'Matched'
  if (state === 'warning') return 'Warnings'
  if (state === 'incomplete') return 'Incomplete'
  return 'Exceptions'
}

function prepare(table: Table, files: ReadonlyMap<string, File>, aux: AuxiliaryFiles): Job | string {
  const { target } = current(table)
  if (!target) return 'Assign a destination in Scope.'
  const source = files.get(ref(table))
  const destination = files.get('Destination/' + target)
  const mapping = table.mapping
  const missing = []
  if (!source) missing.push('source export')
  if (!destination) missing.push('destination export')
  if (!mapping) missing.push('mapping')
  if (mapping?.crosswalk && !aux.walk) missing.push('crosswalk')
  mapping?.rules?.forEach((rule, i) => {
    if (needsFile(rule.kind) && !aux.related?.has(i)) missing.push('related file for rule ' + (i + 1))
  })
  if (!source || !destination || !mapping || missing.length) return 'Missing ' + missing.join(', ') + '.'
  try {
    validate(mapping)
    return { files: [source, destination], mapping, ...aux }
  } catch (e) {
    return e instanceof InputError ? e.message : 'Review the mapping.'
  }
}

async function compare(job: Job, signal: AbortSignal, progress: (step: string) => void): Promise<Outcome> {
  let run: Run | undefined
  try {
    run = await waitForJob(signal, reconcile(job.files, job.mapping, signal, progress, job.walk, job.related))
    const { outcome, translation } = run.report
    const result = await waitForJob(signal, capturePair(run.report))
    return {
      status: pairStatus(run.state),
      detail: outcome + (translation ? ' · ' + translation.problems + ' crosswalk issues' : ''),
      result
    }
  } catch (e) {
    if (signal.aborted) return { status: 'Cancelled', detail: 'No result. Approve again to retry.' }
    return {
      status: 'Error',
      detail: e instanceof InputError ? e.message : 'Check file access, format, encoding and memory.'
    }
  } finally {
    // The interactive investigator keeps its worker alive. Batch evidence has no live handles.
    run?.close()
  }
}

function summary(entries: Entry[]) {
  const statuses = new Map<string, number>()
  let source = 0, destination = 0, exceptions = 0, completed = 0
  for (const { outcome: { status, result } } of entries) {
    const counts = result?.counts
    statuses.set(status, (statuses.get(status) ?? 0) + 1)
    if (!counts) continue
    completed++
    source += counts.source
    destination += counts.destination
    exceptions += counts.exceptions
  }
  const breakdown = [...statuses].map(([label, n]) => n + ' ' + label.toLowerCase()).join(' · ')
  return {
    statuses, source, destination, exceptions,
    text: `${completed} of ${entries.length} compared · ${breakdown} · ${source} source rows · ${destination} destination rows · ${exceptions} exception group${exceptions === 1 ? '' : 's'}`
  }
}

function rowCounts({ result }: Outcome) {
  const counts = result?.counts
  return counts ? [counts.source, counts.destination, counts.exceptions] : ['—', '—', '—']
}

async function report(entries: Entry[]) {
  const choice = await reviewExport('batch', 'HTML')
  if (choice === 'cancel') return
  const { text, statuses, source, destination, exceptions } = summary(entries)
  const columns = ['Source rows', 'Destination rows', 'Exception groups']
  const sections: ReportTable[] = [
    { heading: 'Pair status', columns: ['Status', 'Pairs'], rows: [...statuses] },
    { heading: 'Record totals', columns, rows: [[source, destination, exceptions]] }
  ]
  if (choice === 'full') {
    sections.push({
      heading: 'Latest batch result per pair',
      columns: ['Source', 'Destination', 'Status', ...columns],
      rows: entries.map(({ table, outcome }) => [
        table.name, current(table).target || '—', outcome.status, ...rowCounts(outcome)
      ])
    })
  }
  const scope = 'In-scope and partial Direct and Transformed sources. Latest batch result per pair this session. ' +
    'Counts include each completed pair once. Shared destinations can be counted multiple times. '
  download('batch-' + (choice === 'full' ? 'details' : 'totals') + '.html',
    tableReport('Batch reconciliation', scope + text, sections, choice === 'full'))
}

const el = (id: string) => document.getElementById(id)!
const control = (id: string) => el(id) as HTMLInputElement

function renderRow(entry: Entry) {
  const { table, job } = entry
  const label = table.name + ' → ' + (current(table).target || 'Unassigned')
  const tr = document.createElement('tr')
  const approve = document.createElement('input')
  approve.type = 'checkbox'
  approve.setAttribute('aria-label', 'Approve ' + label)
  approve.disabled = !job
  tr.insertCell().append(approve)
  const name = tr.insertCell()
  name.append(label)
  const checks = tr.insertCell()
  if (job) {
    const files = document.createElement('small')
    files.textContent = job.files.map((file) => file.name).join(' → ')
    name.append(files)
    const p = job.mapping
    const keys = p.fields.flatMap((f, i) => f.key ? [p.headers[0][i]] : [])
    checks.textContent = [
      'Key: ' + keys.join(', '),
      (p.rules?.length ?? 0) + ' rules',
      p.exclude ? 'Partial' : '',
      p.crosswalk ? 'Crosswalk' : ''
    ].filter(Boolean).join(' · ')
  } else checks.textContent = '—'
  const status = tr.insertCell()
  const cells = [tr.insertCell(), tr.insertCell(), tr.insertCell()]
  function update(outcome: Outcome) {
    const detail = document.createElement('small')
    detail.textContent = outcome.detail
    status.replaceChildren(outcome.status, detail)
    status.classList.toggle('problem', ['Blocked', 'Error', 'Exceptions'].includes(outcome.status))
    rowCounts(outcome).forEach((n, i) => { cells[i].textContent = String(n) })
  }
  update(entry.outcome)
  el('batchRows').append(tr)
  return { entry, approve, update }
}

export function batchDialog(
  inventory: () => Inventory,
  files: ReadonlyMap<string, File>,
  auxiliary: (table: Table) => AuxiliaryFiles,
  results: Map<string, string>,
  refresh: () => void,
  investigate: (table: Table) => void
) {
  const latest = new WeakMap<Table, Outcome>()
  const dialog = el('batch') as HTMLDialogElement
  const all = control('batchAll')
  const run = control('batchRun')
  const retry = control('batchRetry')
  const progress = el('batchProgress')
  const cancel = el('batchCancel')
  const skip = el('batchSkip')
  let currentPair: AbortController | undefined
  skip.onclick = () => currentPair?.abort()
  let active: AbortController | undefined
  cancel.onclick = () => active?.abort()
  window.addEventListener('pagehide', () => active?.abort())
  dialog.oncancel = (event) => {
    if (active) event.preventDefault()
  }
  el('closeBatch').onclick = () => dialog.close()
  dialog.onclose = () => {
    el('batchRows').replaceChildren()
    run.onclick = retry.onclick = all.onchange = el('batchReport').onclick = null
    progress.textContent = el('batchSummary').textContent = ''
  }
  function collect() {
    const entries: Entry[] = []
    for (const table of inventory().tables) {
      const d = current(table)
      if (table.side !== 'Source' || !included(d) || !['Direct', 'Transformed'].includes(d.treatment)) continue
      const job = prepare(table, files, auxiliary(table))
      if (typeof job === 'string') entries.push({ table, outcome: { status: 'Blocked', detail: job } })
      else entries.push({ table, job, outcome: latest.get(table) ?? { status: 'Not run', detail: 'Ready' } })
    }
    return entries
  }
  const readiness = readinessDialog(
    inventory, () => new Map(collect().map(e => [e.table, e.outcome])), investigate
  )
  el('batchReadiness').onclick = () => {
    dialog.close()
    el('openReadiness').click()
  }
  el('openBatch').onclick = () => {
    const entries = collect()
    const rows = entries.map(renderRow)
    const ready = rows.filter(({ entry }) => entry.job)
    function selection() {
      const count = ready.filter((row) => row.approve.checked).length
      all.checked = count > 0 && count === ready.length
      all.indeterminate = count > 0 && count < ready.length
      run.disabled = !count
      progress.textContent = entries.length
        ? `${count} approved · ${ready.length} ready · ${entries.length - ready.length} blocked`
        : 'Assign In scope or Partial to a Direct or Transformed source in Scope to get started.'
    }
    function controls() {
      for (const { approve } of ready) approve.disabled = !!active
      all.disabled = !!active || !ready.length
      retry.disabled = !!active || !ready.some(({ entry }) => !entry.outcome.result)
      control('batchReadiness').disabled = !!active
      control('batchReport').disabled = !!active || !entries.length
      control('closeBatch').disabled = !!active
      run.hidden = !!active
      skip.hidden = cancel.hidden = !active
      el('batchSummary').hidden = !!active
      el('batchSummary').textContent = entries.length ? summary(entries).text : 'No pairs in scope.'
    }
    for (const { approve } of ready) approve.onchange = selection
    all.onchange = () => {
      for (const { approve } of ready) approve.checked = all.checked
      selection()
    }
    retry.onclick = () => {
      for (const { approve, entry } of ready) approve.checked = !entry.outcome.result
      selection()
    }
    el('batchReport').onclick = () => report(entries)
    run.onclick = async () => {
      const queue = ready.filter(({ approve }) => approve.checked)
      if (active || !queue.length) return
      const controller = new AbortController()
      active = controller
      controls()
      cancel.focus()
      let finished = 0
      try {
        for (const { entry, update, approve } of queue) {
          if (controller.signal.aborted) break
          const { table } = entry
          currentPair = new AbortController()
          const signal = AbortSignal.any([controller.signal, currentPair.signal])
          results.delete(table.name)
          const step = (detail: string) => {
            if (signal.aborted) return
            progress.textContent = `Pair ${finished + 1} of ${queue.length} · ${table.name} · ${detail}`
            update({ status: 'Running', detail })
          }
          step('Starting local engine')
          entry.outcome = await compare(entry.job!, signal, step)
          latest.set(table, entry.outcome)
          if (entry.outcome.result) results.set(table.name, entry.outcome.status)
          update(entry.outcome)
          approve.checked = false
          if (!controller.signal.aborted) finished++
        }
      } finally {
        currentPair = active = undefined
        for (const { approve } of queue) approve.checked = false
        selection()
        controls()
        refresh()
        progress.textContent = controller.signal.aborted
          ? `Batch cancelled after ${finished} of ${queue.length} pairs. Unstarted pairs are unchanged.`
          : `Batch finished · ${finished} pair${finished === 1 ? '' : 's'} processed. Review the session totals below.`
        progress.focus()
      }
    }
    selection()
    controls()
    dialog.showModal()
  }
  return { delete: (t: Table) => latest.delete(t), reset: readiness.reset }
}
