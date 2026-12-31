import './inventory.css'
import { clearIdleWorker, exportHeaders, format, inspectExport, parquetRows } from './data'
import { partitionPlan } from './processing'
import { hasHistory, openHistory } from './history-view'
import { editor, showRules, showProfiles, ruleSummary } from './quality'
import { processingPlan, profileOnly } from './engine'
import { ruleCsv } from './export'
import './mapping.css'
import { initial, parameter, showSuggestions } from './mapping'
import { keys } from './plan'
import { workspace } from './workspace'
import { current, fromPair, maxSize, validateInventory, type Table } from './inventory'
import { demo } from './demo'
import { keyLabel, preview, categories, finding, limit, reconcile, type Row, type Run } from './engine'
import {
  sourceName,
  defaults,
  InputError,
  mapped,
  operations,
  validate,
  type Pair,
  type Project
} from './project'
import { linkCsv, csv, download, html, json, profileRows, rule } from './export'
import { reviewExport } from './report'
import { waitForJob } from './jobs'
import { resultActions } from './result-actions'
import './workbench.css'

const get = (id: string) => document.getElementById(id)!
const input = (id: string) => get(id) as HTMLInputElement
const select = (id: string) => get(id) as HTMLSelectElement
const setup = get('setup') as HTMLFieldSetElement
const dialog = get('detail') as HTMLDialogElement
const files: Pair<File | undefined> = [undefined, undefined]
const sessionWalks = new WeakMap<Table, File>()
const sessionReferences = new WeakMap<Table, Map<number, File>>()
let references = new Map<number, File>()
let walkFile: File | undefined
let project: Project | undefined
let result: Run | undefined
const pairActions = resultActions('verifyPair', 'json')
let active: AbortController | undefined
let offset = 0
let request = 0
let linked: Table | undefined
let planning = false
const introduction = get('projectName').textContent
const quickTitle = get('title').textContent
const steps = document.querySelectorAll<HTMLElement>('.steps li')
get('privacy').onclick = () => (get('privacyDialog') as HTMLDialogElement).showModal()
get('requirements').onclick = () => {
  const help = get('fileHelp')
  help.hidden = !help.hidden
  get('requirements').setAttribute('aria-expanded', String(!help.hidden))
}
const inventory = workspace((t, p, pair) => {
  if (
    (project || files.some(Boolean)) &&
    !confirm('Replace the current quick comparison with this table pair?')
  )
    return
  reset()
  linked = t
  project = p
  walkFile = sessionWalks.get(t)
  references = new Map(sessionReferences.get(t))
  files[0] = pair[0]
  files[1] = pair[1]
  screen(false)
  get('projectName').textContent = inventory.name + ' · ' + t.name + ' → ' + current(t).target
  get('pairInfo').textContent = pair.every(Boolean)
    ? 'Both exports bound. Scope is managed in the inventory.'
    : 'Bind both exports in table Details to compare. You can save the mapping first.'
  render()
  message('idle', 'Review and approve this table pair before comparing.')
}, (t) => ({ walk: sessionWalks.get(t), related: sessionReferences.get(t) }), (t, file) => sessionWalks.set(t, file))
function screen(show: boolean) {
  planning = show
  get('title').textContent = show
    ? 'Migration inventory'
    : linked
      ? 'Table comparison'
      : quickTitle
  get('projectName').hidden = show
  get('comparison').hidden = show
  get('inventory').hidden = !show
  get('newMigration').hidden = !show
  get('linked').hidden = !linked
  get('showQuick').setAttribute('aria-pressed', String(!show))
  get('showInventory').setAttribute('aria-pressed', String(show))
  get('fileSelection').hidden = get('examples').hidden = !!linked
  for (const id of ['omit', 'column', 'equals', 'reason']) input(id).disabled = !!linked
  if (show) inventory.refresh()
  busy(false)
  window.scrollTo(0, 0)
}
function leave(show: boolean) {
  if (linked) {
    try {
      inventory.commit(linked, project!)
      sessionReferences.set(linked, new Map(references))
      if (walkFile) sessionWalks.set(linked, walkFile)
      else sessionWalks.delete(linked)
    } catch (e) {
      if (!confirm('This draft is invalid. Discard edits since the last valid mapping?')) {
        error(e)
        return
      }
    }
    linked = undefined
    reset()
  }
  screen(show)
}
get('returnToInventory').onclick = get('showInventory').onclick = () => leave(true)
get('showQuick').onclick = () => leave(false)
get('promote').onclick = () => {
  try {
    const converted = fromPair(project!)
    if (!inventory.replace()) return
    inventory.load(converted)
    inventory.adopt(files)
    sessionReferences.set(converted.tables[0], new Map(references))
    if (walkFile) sessionWalks.set(converted.tables[0], walkFile)
    reset()
    screen(true)
  } catch (e) {
    error(e)
  }
}
setup.addEventListener('input', () => {
  if (linked) inventory.invalidate(linked)
})

function message(state: string, text: string) {
  get('status').dataset.state = state
  get('status').textContent = text
}
function error(e: unknown) {
  message(
    'error',
    e instanceof InputError
      ? e.message
      : 'Comparison incomplete. Check file format, encoding and available memory.'
  )
}
function busy(on: boolean) {
  if (!on) {
    showPlan()
    const stage = result ? 2 : files[0] && files[1] ? 1 : 0
    get('fileSelection').classList.toggle('paired', stage > 0)
    steps.forEach((step, i) => {
      if (i === stage) step.setAttribute('aria-current', 'step')
      else step.removeAttribute('aria-current')
      step.classList.toggle('complete', i < stage)
    })
  }
  setup.disabled = on
  input('open').disabled = input('clear').disabled = on
  get('inventory').inert = on
  input('showQuick').disabled =
    input('showHistory').disabled =
    input('showInventory').disabled =
    input('newMigration').disabled =
    input('returnToInventory').disabled =
      on
  input('save').disabled = on || (!planning && !project)
  get('promote').hidden = !!linked
  input('profileOnly').disabled = on || !project?.profiling || !files[0] || !files[1]
  input('preview').disabled = on || !files[0]
  input('run').disabled = on || !files[0] || !files[1] || !project || !input('approve').checked
}
function discard() {
  request++
  pairActions(undefined)
  input('search').value = ''
  result?.close()
  result = undefined
  get('results').hidden = true
  get('advancedPanel').hidden = true
  get('advanced').replaceChildren()
  get('checks').replaceChildren()
  for (const id of ['ledger', 'issues', 'profiles', 'evidence', 'linkRows', 'previewRows'])
    get(id).replaceChildren()
  input('approve').checked = false
  busy(false)
  message('idle', 'Review the mapping before comparing.')
}
function append(id: string, items: unknown[]) {
  const tr = document.createElement('tr')
  for (const item of items) {
    const cell = document.createElement('td')
    cell.append(item instanceof Node ? item : String(item))
    tr.append(cell)
  }
  get(id).append(tr)
}
function control<K extends 'select' | 'input' | 'textarea'>(tag: K, label: string) {
  const element = document.createElement(tag)
  element.setAttribute('aria-label', label)
  return element
}

function render(focus?: string) {
  const p = project
  get('mapping').hidden = !p
  busy(false)
  if (!p) {
    get('rules').replaceChildren()
    get('addRule').onclick = null
    select('profiling').onchange = null
    return
  }
  editor(p, references, () => {
    if (linked) inventory.invalidate(linked)
    discard()
  })
  const targets = new Set(mapped(p).map((i) => p.fields[i].target))
  get('coverage').textContent =
    new Set(mapped(p).map((i) => p.fields[i].source ?? i)).size +
    ' / ' +
    p.headers[0].length +
    ' source fields · ' +
    targets.size +
    ' / ' +
    p.headers[1].length +
    ' outputs'
  get('scope').textContent =
    'Ignored destination fields: ' +
    (p.headers[1].filter((_, i) => !targets.has(i)).join(', ') || 'none')
  get('fields').replaceChildren()
  p.fields.forEach((f, i) => {
    const name = sourceName(p, i)
    const dest = control('select', 'Destination for ' + name)
    dest.add(new Option('Ignore', '-1'))
    p.headers[1].forEach((n, j) => dest.add(new Option(n, String(j))))
    dest.value = String(f.target)
    const key = control('input', 'Key ' + name)
    const nullable = control('input', 'Nullable ' + name)
    key.type = nullable.type = 'checkbox'
    key.checked = f.key
    nullable.checked = f.nullable
    const op = control('select', 'Rule for ' + name)
    operations.forEach((n) => op.add(new Option(n, n)))
    op.value = f.op
    key.disabled = f.target < 0 || f.source !== undefined
    nullable.disabled = op.disabled = f.key || f.target < 0
    for (const [index, el] of [dest, key, op, nullable].entries()) {
      el.id = 'f' + i + '-' + index
      el.onchange = () => {
        discard()
        if (p.crosswalk && (f.key || key.checked)) {
          p.crosswalk.source = []
          p.crosswalk.target = []
        }
        f.target = Number(dest.value)
        f.key = f.target >= 0 && key.checked
        f.nullable = !f.key && nullable.checked
        const next = f.key || f.target < 0 ? 'Text' : operations[op.selectedIndex]
        if (f.op !== next) f.option = initial(next)
        f.op = next
        render(el.id)
      }
    }
    const label = document.createElement('div')
    label.append(name)
    if (f.source !== undefined) {
      const remove = document.createElement('button')
      remove.textContent = 'Remove output'
      remove.onclick = () => {
        p.fields.splice(i, 1)
        mappingChanged()
      }
      label.append(remove)
    }
    append('fields', [label, dest, key, op, nullable, parameter(p, i, discard)])
  })
  select('reuse').replaceChildren(...p.headers[0].map((name, i) => new Option(name, String(i))))
  input('addField').disabled = p.fields.length >= p.headers[0].length + p.headers[1].length
  showSuggestions(
    p,
    linked ? [linked.columns, inventory.destination(linked).columns] : undefined,
    mappingChanged
  )
  renderWalk(p)
  select('empty').value = p.empty
  input('omit').checked = !!p.exclude
  get('predicate').hidden = !p.exclude
  select('column').replaceChildren(...p.headers[0].map((n, i) => new Option(n, String(i))))
  select('column').value = String(p.exclude?.column ?? 0)
  input('equals').value = p.exclude?.equals ?? ''
  input('reason').value = p.exclude?.reason ?? ''
  if (focus) get(focus).focus({ preventScroll: true })
}
input('approve').onchange = () => busy(false)
select('empty').onchange = () => {
  discard()
  project!.empty = select('empty').value as Project['empty']
}
input('omit').onchange = () => {
  discard()
  project!.exclude = input('omit').checked ? { column: 0, equals: '', reason: '' } : null
  render('omit')
}
for (const id of ['column', 'equals', 'reason'])
  get(id).oninput = () => {
    discard()
    project!.exclude = {
      column: Number(select('column').value),
      equals: input('equals').value,
      reason: input('reason').value
    }
  }

function showFile(i: number, detail?: string) {
  const file = files[i]
  const name = get(i ? 'targetName' : 'sourceName')
  name.textContent = file?.name ?? (i ? 'Destination export' : 'Source export')
  name.closest('label')!.classList.toggle('bound', !!file)
  get(i ? 'tname' : 'sname').textContent =
    detail ?? (i ? 'Drop the migrated file here' : 'Drop the original file here')
}
function showDemoFiles() {
  showFile(0, 'Sample source')
  showFile(1, 'Sample destination')
}
function clearFiles() {
  references = new Map()
  get('sampleRelated').hidden = true
  get('sampleRelated').onclick = null
  walkFile = undefined
  input('walkFile').value = ''
  get('sampleWalk').hidden = true
  get('samples').hidden = true
  files.fill(undefined)
  for (const id of ['source', 'target']) input(id).value = ''
  showFile(0)
  showFile(1)
}
function reset() {
  discard()
  clearFiles()
  project = undefined
  get('fields').replaceChildren()
  get('projectName').textContent = introduction
  render()
  message('idle', 'Choose two exports or open a project.')
}
get('clear').onclick = () => {
  if (
    (linked || inventory.dirty || hasHistory()) &&
    !confirm('Clear unsaved inventory changes, local comparisons and rehearsal history?')
  )
    return
  location.reload()
}
for (const [i, id] of ['source', 'target'].entries()) {
  const slot = input(id).closest('label')!
  input(id).ondragenter = () => slot.classList.add('dragging')
  input(id).ondragleave = input(id).ondrop = () => slot.classList.remove('dragging')
  input(id).onchange = async () => {
    const file = input(id).files?.[0]
    const replacingDemo = !get('samples').hidden
    if (replacingDemo) {
      references.clear()
      get('sampleRelated').hidden = true
      get('sampleRelated').onclick = null
      render()
      walkFile = undefined
      get('sampleWalk').hidden = true
      input('walkFile').value = ''
      if (project) renderWalk(project)
      // A user file must never be compared with a leftover synthetic export.
      files.fill(undefined)
      get('samples').hidden = true
      showFile(0)
      showFile(1)
      get('projectName').textContent = introduction
    }
    discard()
    busy(true)
    files[i] = undefined
    showFile(i, file ? 'Reading file…' : undefined)
    try {
      if (!file) return message('idle', 'Select both exports to continue.')
      const { names, rows } = await inspectExport(file)
      if (replacingDemo && JSON.stringify(names) !== JSON.stringify(project?.headers[i])) {
        project = undefined
        get('mapping').hidden = true
      }
      if (project && JSON.stringify(names) !== JSON.stringify(project.headers[i]))
        throw new InputError(
          'Headers differ from this project. Choose the correct export or clear the session for new mappings.'
        )
      files[i] = file
      const details = [format(file), names.length + ' columns']
      if (rows !== undefined) details.push(rows.toLocaleString() + ' rows')
      details.push(file.size.toLocaleString() + ' bytes')
      showFile(i, details.join(' · '))
      if (!project && files[0] && files[1]) {
        project = defaults([await exportHeaders(files[0]), await exportHeaders(files[1])])
        render()
      }
      message('idle', files[0] && files[1] ? 'Review and approve the mapping.' : 'Select the other export.')
    } catch (e) {
      files[i] = undefined
      input(id).value = ''
      showFile(i, 'Could not use this export. Choose another file.')
      error(e)
    } finally {
      busy(false)
    }
  }
}
get('open').onclick = () => input('project').click()
input('project').onchange = async () => {
  const file = input('project').files?.[0]
  if (!file) return
  busy(true)
  try {
    if (file.size > maxSize) throw new InputError('Project exceeds 32 MiB.')
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
    if (parsed?.format === 'row-muster/2') {
      const loaded = validateInventory(parsed)
      if (linked && !confirm('Close this pair and replace the inventory?')) return
      if (!inventory.replace()) return
      if (linked) {
        linked = undefined
        reset()
      }
      inventory.load(loaded)
      screen(true)
      return
    }
    if (parsed?.format !== 'row-muster/1')
      throw new InputError('Unsupported project format. Choose a row-muster/1 quick project or row-muster/2 migration project.')
    if (file.size > 2 ** 20) throw new InputError('Quick project exceeds 1 MiB.')
    const loaded = validate(parsed)
    if (linked) {
      inventory.commit(linked, project!)
      linked = undefined
    }
    reset()
    screen(false)
    project = loaded
    get('projectName').textContent = file.name + ' · Bind the original columns in the saved order.'
    render()
    message('idle', 'Project opened. Select the two exports.')
  } catch (e) {
    const issue = e instanceof SyntaxError ? new InputError('Invalid JSON project.') : e
    if (planning)
      inventory.message(issue instanceof InputError ? issue.message : 'Cannot read this project.', true)
    else error(issue)
  } finally {
    input('project').value = ''
    busy(false)
  }
}
get('save').onclick = () => {
  try {
    if (linked) {
      inventory.commit(linked, project!)
      sessionReferences.set(linked, new Map(references))
      if (walkFile) sessionWalks.set(linked, walkFile)
      else sessionWalks.delete(linked)
    }
    if (planning || linked) inventory.save()
    else json('project.rowmuster.json', validate(project!))
  } catch (e) {
    if (planning)
      inventory.message(e instanceof InputError ? e.message : 'Cannot save this project.', true)
    else error(e)
  }
}

let inspection = 0
dialog.onclose = () => {
  inspection++
  get('detailName').textContent = ''
  get('evidence').replaceChildren()
  get('more').onclick = null
}
async function inspect(run: Run, r: Row) {
  const current = ++inspection
  get('detailName').textContent =
    keyLabel(run.report.project, r) + ' · ' + finding(run.report.project, r)
  get('evidence').replaceChildren()
  get('more').hidden = true
  dialog.showModal()
  let skip = 0
  const p = run.report.project
  const more = async () => {
    input('more').disabled = true
    let extra = false
    try {
      for (const side of ['src', 'dst'] as const) {
        if (!dialog.open || run !== result || current !== inspection) return
        const records = await run.evidence(side, r, skip)
        if (!dialog.open || run !== result || current !== inspection) return
        extra ||= records.length > limit
        for (const row of records.slice(0, limit)) {
          const src = side === 'src'
          for (const i of mapped(p))
            append('evidence', [
              (src ? 'Source ' : 'Destination ') + row.ordinal + (row.omitted ? ' · excluded' : ''),
              src ? sourceName(p, i) : p.headers[1][p.fields[i].target],
              JSON.stringify(row[src && p.crosswalk && p.fields[i].key ? 'original' + i : 'r' + i]) +
                (src && 'other' + i in row ? ' + ' + JSON.stringify(row['other' + i]) : ''),
              src
                ? p.crosswalk && p.fields[i].key
                  ? r.lane
                    ? 'Unresolved'
                    : JSON.stringify(row['r' + i])
                  : JSON.stringify(row['v' + i])
                : '—',
              (row['invalid' + i] ? 'Invalid · ' : '') + rule(p, i)
            ])
        }
      }
      skip += limit
      get('more').hidden = !extra
    } catch {
      if (current === inspection && dialog.open)
        get('detailName').textContent = 'Unable to read evidence. Run the comparison again.'
    } finally {
      if (current === inspection) input('more').disabled = false
    }
  }
  get('more').onclick = more
  await more()
}
async function page(start = 0) {
  if (!result) return
  const run = result
  const token = ++request
  input('next').disabled = input('prev').disabled = true
  get('issues').replaceChildren()
  get('caption').textContent = 'Loading…'
  try {
    const rows = await run.page(select('filter').value, input('search').value, start)
    if (token !== request) return
    offset = start
    for (const r of rows.slice(0, limit)) {
      const button = document.createElement('button')
      button.textContent = 'Inspect'
      button.setAttribute('aria-label', 'Inspect group ' + (start + get('issues').childElementCount + 1))
      button.onclick = () => inspect(run, r)
      append('issues', [
        keyLabel(run.report.project, r),
        Number(r.sc) + Number(r.ec),
        r.tc,
        finding(run.report.project, r),
        button
      ])
    }
    input('next').disabled = rows.length <= limit
    input('prev').disabled = !start
    get('caption').textContent = rows.length
      ? 'Showing groups ' + (start + 1) + '–' + (start + Math.min(limit, rows.length))
      : 'No matching groups.'
  } catch {
    if (token === request) get('caption').textContent = 'Could not load evidence. Try comparing again.'
  }
}
categories.forEach((c) => select('filter').add(new Option(c, c)))
select('filter').onchange = () => page()
input('search').oninput = () => page()
get('next').onclick = () => page(offset + limit)
get('prev').onclick = () => page(offset - limit)
get('rememberRun').onclick = () => openHistory(result)
get('html').onclick = async () => {
  const choice = await reviewExport('pair', 'HTML')
  if (choice !== 'cancel' && result) html(result.report, choice === 'full')
}
get('csv').onclick = () => exportFailures(false)
get('ruleCsv').onclick = () => exportFailures(true)
async function exportFailures(business: boolean) {
  if ((await reviewExport(business ? 'rules' : 'exceptions', 'CSV')) !== 'full') return
  if (!result) return
  const run = result
  const panel = get('results')
  panel.inert = true
  busy(true)
  message('running', business ? 'Preparing rule failures…' : 'Preparing all exception groups…')
  try {
    await (business ? ruleCsv(run) : csv(run))
    message(
      run.state,
      run.report.outcome + ' · ' + (business ? 'Rule failures' : 'Exception') + ' CSV prepared.'
    )
  } catch {
    message('error', 'Export failed. No complete file was produced.')
  } finally {
    panel.inert = false
    busy(false)
  }
}

const options = () => ({
  mode: select('storageMode').value,
  target: Number(select('partitionSize').value)
})
const mib = 1024 * 1024
function showPlan() {
  if (!project || !files[0] || !files[1]) {
    get('processingPlan').textContent = 'Bind both exports to see the storage plan.'
    return
  }
  const { mode, target } = options()
  const plan = processingPlan(files as Pair<File>, project, mode)
  const source = parquetRows(files[0]), destination = parquetRows(files[1])
  const size = plan.bytes < mib
    ? plan.bytes.toLocaleString() + ' bytes'
    : (plan.bytes / mib).toFixed(2) + ' MiB'
  let estimate = ''
  if (source && destination && plan.width) {
    const { partitions } = partitionPlan(Math.max(source, destination), plan.width, target, plan.storage)
    estimate = partitions + (partitions === 1 ? ' partition · ' : ' partitions · ')
  }
  get('processingPlan').textContent =
    size +
    ' of inputs · ' +
    plan.width +
    ' mapped fields · ' +
    estimate +
    (plan.storage === 'staged' ? 'Keep mapped rows in memory' : 'Rescan files') +
    '. Compressed file size does not predict memory use. Profiles, rules and exceptions also require memory.'
}
select('storageMode').onchange = select('partitionSize').onchange = () => discard()

async function start(synthetic: boolean) {
  const job = (active = new AbortController())
  discard()
  busy(true)
  get('cancel').hidden = false
  get('cancel').focus()
  const progress = (step: string) => {
    if (!job.signal.aborted) message('running', step + '…')
  }
  progress('Starting local engine')
  try {
    if (linked) {
      inventory.invalidate(linked)
      inventory.commit(linked, project!)
    }
    const begin = performance.now()
    result = await waitForJob(
      job.signal,
      reconcile(files as Pair<File>, project!, job.signal, progress, walkFile, references, options())
    )
    const r = result.report
    const m = r.processing
    get('processingSummary').textContent =
      (m.storage === 'rescan' ? 'Rescanned files' : 'Staged in memory') +
      ' · ' +
      m.partitions +
      (m.partitions === 1 ? ' partition' : ' partitions') +
      ' · largest partition ' +
      m.largestPartition.toLocaleString() +
      ' rows · largest key ' +
      m.largestKey.toLocaleString() +
      ' rows · highest sampled DuckDB allocation ' +
      (m.sampledBytes / mib).toFixed(1) +
      ' MiB (excludes browser overhead and transient peaks).' +
      (m.largestKey > m.target
        ? ' Key skew exceeds the partition target. Check repeated identifiers.'
        : '')
    if (linked) {
      r.inventory = { name: inventory.name, source: linked.name, decision: current(linked) }
    }
    for (const row of r.ledger) append('ledger', row)
    for (const row of profileRows(r)) append('profiles', row)
    get('duplicates').textContent =
      'Before exclusions · duplicate key groups: ' +
      r.counts.sourceDuplicateKeys +
      ' source, ' +
      r.counts.targetDuplicateKeys +
      ' destination.'
    select('filter').value = input('search').value = ''
    await waitForJob(job.signal, page())
    get('walkResults').hidden = !r.translation
    if (r.translation) {
      get('linkStats').textContent =
        r.translation.rows + ' crosswalk rows · ' + r.translation.problems + ' rows with issues'
      get('badLinks').hidden = !r.translation.problems
      input('linkCsv').disabled = !r.translation.problems
      if (r.translation.problems) await waitForJob(job.signal, linksPage(0))
    }
    job.signal.throwIfAborted()
    showProfiles(r.advanced, result.distributions, append)
    showRules(result, append)
    pairActions(result.report)
    get('results').hidden = false
    if (linked) inventory.compared(linked, result.state)
    message(
      result.state,
      (synthetic ? 'Demo · ' : '') +
        r.outcome +
        ' · ' +
        (r.checks.length ? ruleSummary(r.checks) + ' · ' : '') +
        (r.translation ? r.translation.problems + ' crosswalk issues · ' : '') +
        r.counts.exceptions +
        (r.counts.exceptions === 1 ? ' exception group · ' : ' exception groups · ') +
        Math.round(performance.now() - begin) +
        ' ms'
    )
    get('status').scrollIntoView({ block: 'start' })
  } catch (e) {
    const stage = get('status').textContent
    discard()
    if (job.signal.aborted) message('error', 'Cancelled. No result produced.')
    else if (e instanceof InputError) error(e)
    else if (e instanceof DOMException && e.name === 'NotReadableError')
      message('error', stage + ' File changed or became unreadable. Select a fresh copy of the export.')
    else if (e instanceof Error && /out of memory|memory limit|allocate block/i.test(e.message))
      message(
        'error',
        'Memory limit reached. Try rescanning files, smaller partitions or fewer mapped fields. No result produced.'
      )
    else message('error', stage + ' Check file access, format, encoding and available memory.')
  } finally {
    active = undefined
    get('cancel').hidden = true
    input('approve').checked = !!result
    busy(false)
    get('status').focus()
  }
}
get('run').onclick = () => start(false)
get('sampleSource').onclick = () => download('students.csv', files[0]!)
get('sampleTarget').onclick = () => download('learners.csv', files[1]!)
get('demo').onclick = () => {
  reset()
  get('samples').hidden = false
  const pair = demo(10000)
  files[0] = pair[0]
  files[1] = pair[1]
  showDemoFiles()
  get('projectName').textContent = 'Wattle District Schools · Synthetic example'
  project = defaults(
    [
      ['STUDENT_NO', 'SURNAME', 'DOB', 'BALANCE'],
      ['learner_id', 'family_name', 'birth_date', 'balance']
    ],
    true
  )
  render()
  return start(true)
}
get('cancel').onclick = () => active?.abort()
window.addEventListener('pagehide', () => {
  active?.abort()
  discard()
  clearIdleWorker()
})

function mappingChanged() {
  if (linked) inventory.invalidate(linked)
  discard()
  render()
}
get('addField').onclick = () => {
  const p = project!
  const source = Number(select('reuse').value)
  p.fields.push({ source, target: -1, key: false, op: 'Text', option: '', nullable: false })
  mappingChanged()
  get('f' + (p.fields.length - 1) + '-0').focus()
}
function renderWalk(p: Project) {
  const w = p.crosswalk
  input('translate').checked = !!w
  get('walkSetup').hidden = !w
  get('walkKeys').replaceChildren()
  if (!w) return
  const indexes = keys(p)
  get('walkNote').textContent = !indexes.length
    ? 'Select the source keys above first.'
    : walkFile
      ? 'Bound · ' + walkFile.name
      : 'Select a CSV or Parquet crosswalk before comparing.'
  if (!w.headers.length) return
  indexes.forEach((i, n) => {
    const a = sourceName(p, i),
      b = p.headers[1][p.fields[i].target]
    const selectors = (['source', 'target'] as const).map((side, j) => {
      const el = control('select', 'Crosswalk ' + side + ' ' + (j ? b : a))
      el.add(new Option('Choose column', '-1'))
      w.headers.forEach((name, index) => el.add(new Option(name, String(index))))
      el.value = String(w[side][n] ?? -1)
      el.onchange = () => {
        w[side][n] = Number(el.value)
        discard()
      }
      return el
    })
    append('walkKeys', [a, ...selectors, b])
  })
}
input('translate').onchange = () => {
  if (input('translate').checked) project!.crosswalk = { headers: [], source: [], target: [] }
  else {
    delete project!.crosswalk
    input('walkFile').value = ''
    walkFile = undefined
    get('sampleWalk').hidden = true
  }
  mappingChanged()
}
input('walkFile').onchange = async () => {
  const file = input('walkFile').files?.[0]
  if (!file) return
  if (linked) inventory.invalidate(linked)
  discard()
  busy(true)
  walkFile = undefined
  get('sampleWalk').hidden = true
  const w = project!.crosswalk!
  try {
    const names = await exportHeaders(file)
    if (w.headers.length && JSON.stringify(names) !== JSON.stringify(w.headers))
      throw new InputError(
        'Crosswalk headers changed. Turn translation off and back on to define a new contract.'
      )
    w.headers = names
    walkFile = file
    renderWalk(project!)
  } catch (e) {
    error(e)
    input('walkFile').value = ''
    get('walkNote').textContent = 'Crosswalk not bound.'
  } finally {
    busy(false)
  }
}
get('previewDialog').onclose = () => get('previewRows').replaceChildren()
get('preview').onclick = async () => {
  const p = project!
  const job = (active = new AbortController())
  busy(true)
  get('cancel').hidden = false
  get('cancel').focus()
  get('previewRows').replaceChildren()
  message('running', 'Previewing the first five rows…')
  try {
    const rows = await waitForJob(job.signal, preview(files[0]!, p, job.signal))
    if (!rows.length) throw new InputError('No data rows to preview.')
    for (const row of rows)
      for (const i of mapped(p)) {
        append('previewRows', [
          String(row.ordinal) + (row.omitted ? ' · excluded' : ''),
          sourceName(p, i),
          JSON.stringify(row['r' + i]) +
            ('other' + i in row ? ' + ' + JSON.stringify(row['other' + i]) : ''),
          p.headers[1][p.fields[i].target],
          p.crosswalk && p.fields[i].key
            ? 'Crosswalk at run time'
            : row['invalid' + i]
              ? 'Invalid'
              : JSON.stringify(row['v' + i]),
          rule(p, i)
        ])
      }
    message('idle', 'Preview ready. Only a full comparison checks all rows.')
    busy(false)
    get('preview').focus()
    ;(get('previewDialog') as HTMLDialogElement).showModal()
  } catch (e) {
    if (job.signal.aborted) message('error', 'Cancelled. No preview produced.')
    else error(e)
    get('status').focus()
  } finally {
    active = undefined
    get('cancel').hidden = true
    busy(false)
  }
}
let linkOffset = 0
async function linksPage(start: number) {
  const run = result!
  input('nextLink').disabled = input('prevLink').disabled = true
  get('linkRows').replaceChildren()
  try {
    const rows = await run.links(start)
    if (run !== result) return
    linkOffset = start
    const ids = keys(run.report.project)
    for (const r of rows.slice(0, limit))
      append('linkRows', [
        r.ordinal,
        JSON.stringify(ids.map((i) => r['a' + i])),
        JSON.stringify(ids.map((i) => r['b' + i])),
        r.issue
      ])
    get('linkPage').textContent = 'Rows ' + (start + 1) + '–' + (start + Math.min(limit, rows.length))
    input('nextLink').disabled = rows.length <= limit
    input('prevLink').disabled = !start
  } catch {
    if (run === result) get('linkPage').textContent = 'Could not load crosswalk issues.'
  }
}
get('prevLink').onclick = () => linksPage(linkOffset - limit)
get('nextLink').onclick = () => linksPage(linkOffset + limit)
get('linkCsv').onclick = async () => {
  if ((await reviewExport('crosswalk', 'CSV')) !== 'full' || !result) return
  const panel = get('results')
  busy(true)
  panel.inert = true
  try {
    await linkCsv(result!)
  } catch {
    message('error', 'Could not export crosswalk issues.')
  } finally {
    busy(false)
    panel.inert = false
  }
}
get('sampleWalk').onclick = () => download('crosswalk.csv', walkFile!)
get('walkDemo').onclick = () => {
  reset()
  const src = ['STUDENT_NO,SURNAME', '001,Lee', '002,Patel', '003,Wu', '004,Khan', '005,Fox', '006,Cole']
  const dst = ['learner_id,family_name', 'L1,LEE', 'L2,PATEL', 'L3,WU', 'L4,KHAN', 'L5,FOX']
  const links = [
    'legacy,new',
    '001,L1',
    '002,L2',
    '002,L2',
    '003,L3',
    '003,L4',
    '004,L4',
    '005,L9',
    '009,L5'
  ]
  files[0] = new File([src.join('\n')], 'students.csv')
  files[1] = new File([dst.join('\n')], 'learners.csv')
  walkFile = new File([links.join('\n')], 'crosswalk.csv')
  project = defaults([src[0].split(','), dst[0].split(',')], true)
  project.fields[1].op = 'Uppercase'
  project.crosswalk = { headers: ['legacy', 'new'], source: [0], target: [1] }
  get('samples').hidden = get('sampleWalk').hidden = false
  showDemoFiles()
  get('projectName').textContent = 'Synthetic school example · One-to-one student ID translation'
  render()
  return start(true)
}

get('profileOnly').onclick = async () => {
  const job = (active = new AbortController())
  discard()
  busy(true)
  get('cancel').hidden = false
  get('cancel').focus()
  message('running', 'Profiling exports…')
  try {
    const { advanced, distributions, duplicates } = await waitForJob(
      job.signal,
      profileOnly(
        files as Pair<File>,
        project!,
        job.signal,
        (step) => {
          if (!job.signal.aborted) message('running', step + '…')
        },
        options().mode
      )
    )
    if (!advanced.length) throw new InputError('Map at least one field or choose all columns.')
    showProfiles(advanced, distributions, append)
    if (duplicates.length)
      get('profileNote').textContent +=
        ' Duplicate key groups · ' + duplicates[0] + ' source, ' + duplicates[1] + ' destination.'
    message('idle', 'Profile complete. Comparison and business rules have not run.')
    get('status').scrollIntoView({ block: 'start' })
  } catch (e) {
    if (job.signal.aborted) message('error', 'Cancelled. No profile produced.')
    else error(e)
  } finally {
    active = undefined
    get('cancel').hidden = true
    busy(false)
    get('status').focus()
  }
}

get('ruleDemo').onclick = () => {
  reset()
  const rows =
    'student,status,campus,balance\n001,Active,East,21.00\n002,Active,West,12.50\n003,Inactive,West,0.00\n004,Active,East,-1.00\n'
  files[0] = new File([rows], 'students.csv')
  files[1] = new File([rows], 'learners.csv')
  const file = new File(['learner,state\n001,Valid\n002,Expired\n004,Valid\n'], 'enrolments.csv')
  references.set(0, file)
  get('samples').hidden = get('sampleRelated').hidden = false
  get('sampleRelated').onclick = () => download('enrolments.csv', file)
  showDemoFiles()
  get('projectName').textContent =
    'Wattle District Schools · Identical exports with enrolment and balance issues'
  const names = ['student', 'status', 'campus', 'balance']
  project = defaults([names, names])
  project.fields[0].key = true
  project.fields[3].op = 'Decimal'
  project.fields[3].option = '0'
  project.profiling = 'all'
  project.rules = [
    {
      name: 'Active students need a valid enrolment',
      kind: 'Reference exists',
      side: 1,
      column: 0,
      when: 1,
      equals: 'Active',
      severity: 'Blocking',
      settings: { reference: 'learner', filter: 'state', value: 'Valid' }
    },
    {
      name: 'Check outstanding balances',
      kind: 'Numeric range',
      side: 1,
      column: 3,
      when: -1,
      equals: '',
      severity: 'Warning',
      settings: { min: '0', max: '1000' }
    },
    {
      name: 'Campus balances reconcile',
      kind: 'Group totals',
      side: 0,
      column: 2,
      when: -1,
      equals: '',
      severity: 'Blocking',
      settings: { other: '3', target: '2', related: '3', tolerance: '0.01' }
    }
  ]
  render()
  return start(true)
}
