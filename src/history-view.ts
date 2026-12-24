import './history.css'
import { reviewExport, totalsReport } from './report'
import { capture, subject, type CompletedRun } from './capture'
import {
  archive,
  HistoryFormatError,
  changes,
  checkIndex,
  compareRuns,
  dispositions,
  findingId,
  maxHistory,
  readHistory,
  type Change,
  type HistoryBook,
  type Snapshot,
  type Review
} from './history'
import { check, InputError } from './project'
import { download } from './export'
import { limit } from './engine'
import { rehearsals } from './rehearsal-demo'
import { exportComparison } from './history-report'

const get = (id: string) => document.getElementById(id)!
const input = (id: string) => get(id) as HTMLInputElement
const select = (id: string) => get(id) as HTMLSelectElement
const dialog = get('rehearsals') as HTMLDialogElement
const review = get('review') as HTMLDialogElement
const controls = get('historyControls') as HTMLFieldSetElement
const baseline = select('baselineRun'),
  current = select('currentRun')
const filter = select('changeFilter')
const search = input('changeSearch')
const empty = (): HistoryBook => ({ series: '', runs: [], decisions: [] })
let book = empty(),
  pending: CompletedRun | undefined,
  rows: Change[] = []
let offset = 0
const latest = new Map<string, Review>()
const label = (r: Snapshot) => r.name + ' · ' + r.time.slice(0, 19).replace('T', ' ') + ' UTC'
const options = (items: string[]) => items.map((x) => new Option(x, x))
filter.replaceChildren(new Option('All changes', ''), ...options([...changes]))
select('reviewDecision').replaceChildren(...options([...dispositions]))

function notice(message: string, error = false) {
  get('historyStatus').textContent = message
  get('historyStatus').classList.toggle('problem', error)
}

function append(id: string, values: (string | Node)[]) {
  const row = document.createElement('tr')
  for (const v of values) row.insertCell().append(v)
  get(id).append(row)
  return row
}
function evidence(a: Snapshot | undefined, b: Snapshot) {
  const left = a ? checkIndex(a) : new Map<string, Snapshot['checks'][number]>(),
    right = checkIndex(b)
  const lines = [
    ['Completed', a?.time ?? '—', b.time],
    ['App / DuckDB', a ? a.version + ' / ' + a.engine : '—', b.version + ' / ' + b.engine]
  ]
  for (const name of new Set([...left.keys(), ...right.keys()])) {
    const x = left.get(name),
      y = right.get(name)
    const changed = x && y && x.signature !== y.signature
    lines.push([
      name + (changed ? ' · Settings changed' : ''),
      x ? x.status + ' · ' + x.signature : '—',
      y ? y.status + ' · ' + y.signature : '—'
    ])
  }
  for (let i = 0; i < Math.max(a?.inputs.length ?? 0, b.inputs.length); i++)
    lines.push(['Input ' + (i + 1), a?.inputs[i] ?? '—', b.inputs[i] ?? '—'])
  return lines
}

function compare() {
  const from = Number(baseline.value),
    to = Number(current.value)
  const a = book.runs[from],
    b = book.runs[to]
  rows = compareRuns(book.runs, from, to)
  latest.clear()
  for (const d of book.decisions) if (d.run <= to) latest.set(d.id, d)
  get('runSummary').replaceChildren()
  for (const r of [a, b])
    if (r) {
      const p = document.createElement('p')
      p.textContent = r.name + ' · ' + r.summary + ' · ' + r.findings.length + ' findings'
      get('runSummary').append(p)
    }
  get('runEvidence').replaceChildren()
  for (const line of evidence(a, b)) append('runEvidence', line)
  get('changeCounts').replaceChildren()
  for (const state of changes) {
    const value = document.createElement('strong')
    value.textContent = String(rows.filter((d) => d.state === state).length)
    const item = document.createElement('div')
    item.append(value, state)
    get('changeCounts').append(item)
  }
  filter.value = search.value = ''
  page(0)
}

function page(start: number) {
  const q = search.value.toLowerCase()
  const selected = rows.filter(
    ({ state, finding: f }) =>
      (!filter.value || filter.value === state) && (!q || findingId(f).toLowerCase().includes(q))
  )
  offset = start
  get('changeRows').replaceChildren()
  for (const d of selected.slice(start, start + limit)) {
    const f = d.finding
    const button = document.createElement('button')
    button.textContent = 'Review'
    button.setAttribute('aria-label', 'Review ' + f.category + ' ' + JSON.stringify(f.key))
    button.onclick = () => openReview(d)
    const decision = latest.get(findingId(f))
    append('changeRows', [
      d.state,
      JSON.stringify(f.key),
      f.check + ' · ' + f.category + '\n' + d.reason,
      decision ? decision.decision + ' · ' + book.runs[decision.run].name : '—',
      button
    ]).dataset.state = d.state
  }
  input('changePrev').disabled = !start
  input('changeNext').disabled = start + limit >= selected.length
  get('changePage').textContent = selected.length
    ? start + 1 + '–' + Math.min(start + limit, selected.length) + ' of ' + selected.length
    : rows.length
      ? 'No findings match this filter.'
      : 'No findings to show. Check coverage above.'
}
filter.onchange = search.oninput = () => page(0)
get('changePrev').onclick = () => page(offset - limit)
get('changeNext').onclick = () => page(offset + limit)
baseline.onchange = compare
function choose() {
  const to = Number(current.value)
  baseline.replaceChildren()
  for (let i = 0; i < to; i++) baseline.add(new Option(label(book.runs[i]), String(i)))
  if (!to) baseline.add(new Option('First observation', '-1'))
  baseline.disabled = !to
  baseline.value = String(to - 1)
  compare()
}
current.onchange = choose

function refresh(index = book.runs.length - 1) {
  const none = !book.runs.length
  input('saveHistory').disabled = input('clearHistory').disabled = none
  get('historyView').hidden = none
  get('captureForm').hidden = !pending
  input('seriesName').value = book.series
  input('seriesName').disabled = !none
  input('runName').value = 'Rehearsal ' + String(book.runs.length + 1).padStart(2, '0')
  get('runDescription').textContent = pending ? subject(pending) + ' · ' + pending.report.time : ''
  get('seriesTitle').textContent = book.series
  current.replaceChildren()
  for (const [i, r] of book.runs.entries()) current.add(new Option(label(r), String(i)))
  if (!none) {
    current.value = String(index)
    choose()
  } else {
    rows = []
    latest.clear()
    search.value = ''
    ;(get('reviewForm') as HTMLFormElement).reset()
    for (const id of [
      'changeRows',
      'reviewLog',
      'reviewStatus',
      'runSummary',
      'runEvidence',
      'baselineRun',
      'reviewFinding'
    ])
      get(id).replaceChildren()
  }
  notice(
    none && !pending
      ? 'No rehearsals yet. Choose Record rehearsal in a completed result or try the school demo.'
      : ''
  )
}

export function openHistory(run?: CompletedRun) {
  pending = run
  refresh()
  dialog.showModal()
  dialog.scrollTop = 0
  if (run) input(book.runs.length ? 'runName' : 'seriesName').focus()
}
export const hasHistory = () => !!book.runs.length
dialog.oncancel = (e) => {
  if (controls.disabled) e.preventDefault()
}
dialog.onclose = () => {
  pending = undefined
}
get('closeHistory').onclick = () => dialog.close()
get('showHistory').onclick = () => openHistory()
for (const format of ['Csv', 'Html'] as const)
  get('changes' + format).onclick = async () => {
    const choice = await reviewExport('history', format === 'Html' ? 'HTML' : 'CSV')
    if (choice === 'cancel') return
    await work(async () => {
      const a = book.runs[Number(baseline.value)],
        b = book.runs[Number(current.value)]
      if (choice === 'totals') {
        download(
          'rehearsal-totals.html',
          totalsReport(
            'Rehearsal comparison',
            a
              ? 'Changes across the selected rehearsals, including filtered findings.'
              : 'First observation, including filtered findings.',
            [
              {
                heading: 'Finding changes',
                columns: ['Change', 'Findings'],
                rows: changes.map((state) => [state, rows.filter((row) => row.state === state).length])
              },
              {
                heading: 'Check coverage',
                columns: ['Selection', 'Complete', 'Incomplete'],
                rows: [a, b].flatMap((s, i) =>
                  s
                    ? [
                        [
                          i ? 'Current' : 'Baseline',
                          s.checks.filter((c) => c.complete).length,
                          s.checks.filter((c) => !c.complete).length
                        ]
                      ]
                    : []
                )
              }
            ]
          )
        )
        notice('Totals report prepared without keys, evidence or reviewer notes.')
        return
      }
      exportComparison(format, book, a, b, rows, evidence(a, b))
      notice('Report prepared for all findings, regardless of filters. It includes sensitive evidence.')
    })
  }

function openReview(change: Change) {
  const f = change.finding,
    id = findingId(f),
    to = Number(current.value)
  const form = get('reviewForm') as HTMLFormElement
  form.reset()
  form.hidden = !change.after
  get('reviewFinding').textContent = [
    change.state,
    change.reason,
    f.check,
    f.category,
    JSON.stringify(f.key)
  ].join(' · ')
  const draw = () => {
    const log = get('reviewLog')
    log.replaceChildren()
    for (const [i, r] of book.runs.entries()) {
      const item = r.findings.find((x) => findingId(x) === id)
      const li = document.createElement('li')
      const title = document.createElement('strong')
      title.textContent = label(r)
      li.append(
        title,
        '\n',
        item
          ? item.evidence.join('\n')
          : r.passed.includes(id)
            ? 'Verified absent'
            : r.outside.includes(id)
              ? 'Out of scope'
              : 'No finding or verified pass recorded'
      )
      for (const d of book.decisions)
        if (d.id === id && d.run === i)
          li.append('\n' + d.at + ' · ' + d.owner + ' · ' + d.decision + ' · ' + d.reason)
      log.append(li)
    }
  }
  draw()
  get('reviewStatus').textContent = change.after
    ? 'Record a decision for ' + book.runs[to].name + '.'
    : 'To review an earlier observation, select that rehearsal as current.'
  form.onsubmit = (e) => {
    e.preventDefault()
    const owner = input('reviewOwner').value.trim(),
      reason = input('reviewReason').value.trim()
    if (!owner || !reason) {
      get('reviewStatus').textContent = 'Enter a reviewer and a reason.'
      return
    }
    const decision: Review = {
      run: to,
      id,
      owner,
      reason,
      at: new Date().toISOString(),
      decision: select('reviewDecision').value as Review['decision']
    }
    const next = { ...book, decisions: [...book.decisions, decision] }
    if (!fits(next)) {
      get('reviewStatus').textContent = 'History is full. Save a copy before starting a new series.'
      return
    }
    book = next
    latest.set(id, decision)
    draw()
    page(offset)
    input('reviewReason').value = ''
    get('reviewStatus').textContent = 'Decision recorded. Save history to keep it.'
  }
  review.showModal()
}
review.onclose = () => {
  const form = get('reviewForm') as HTMLFormElement
  form.onsubmit = null
  form.reset()
  get('reviewLog').replaceChildren()
  get('reviewFinding').textContent = ''
}

const fits = (next: HistoryBook) => new Blob([JSON.stringify(next)]).size + 256 <= maxHistory
const replace = () =>
  !hasHistory() || confirm('Replace this history? Unsaved rehearsals and decisions will be lost.')
async function work(task: () => Promise<void>) {
  controls.disabled = true
  try {
    await task()
  } catch (e) {
    notice(
      e instanceof InputError || e instanceof HistoryFormatError
        ? e.message
        : 'Unable to process this history. Check the file and available memory.',
      true
    )
  } finally {
    controls.disabled = false
  }
}
get('captureForm').onsubmit = (e) => {
  e.preventDefault()
  void work(async () => {
    notice('Collecting evidence…')
    const series = input('seriesName').value.trim()
    check(series, 'Give this migration series a name.')
    const snapshot = await capture(pending!, input('runName').value.trim(), book.runs)
    const next = { ...book, series, runs: [...book.runs, snapshot] }
    check(fits(next), 'History exceeds 32 MiB. No partial rehearsal was recorded.')
    book = next
    pending = undefined
    refresh()
    notice('Rehearsal recorded in this tab. Save history to keep it.')
  })
}

get('clearHistory').onclick = () => {
  if (!replace()) return
  book = empty()
  refresh()
}
get('saveHistory').onclick = async () => {
  if ((await reviewExport('archive', 'JSON')) !== 'full') return
  await work(async () => {
    download(
      'rehearsals.rowmuster-run.json',
      new Blob([await archive(book)], { type: 'application/json' })
    )
    notice('History prepared. Store this sensitive file securely.')
  })
}
get('openHistory').onclick = () => input('historyFile').click()
input('historyFile').onchange = () =>
  work(async () => {
    const file = input('historyFile').files?.[0]
    input('historyFile').value = ''
    if (!file) return
    check(file.size <= maxHistory, 'Choose a history file up to 32 MiB.')
    const loaded = await readHistory(await file.text())
    if (!replace()) return
    book = loaded
    refresh()
    notice('Opened local history. Review the file source before relying on its contents.')
  })
get('historyDemo').onclick = () =>
  work(async () => {
    if (!replace()) return
    const job = new AbortController()
    const cancel = () => job.abort()
    window.addEventListener('pagehide', cancel)
    try {
      book = await rehearsals(notice, job.signal)
      pending = undefined
      refresh(1)
      notice('School demo · Compare rehearsals 03 and 04 to see the missing enrolment check restored.')
    } finally {
      window.removeEventListener('pagehide', cancel)
    }
  })
