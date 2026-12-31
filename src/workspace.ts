import { sisDemo } from './sis-demo'
import { batchDialog, pairStatus, type AuxiliaryFiles } from './batch'
import { lineageEditor, eligible } from './lineage-editor'
import { lineageDemo } from './lineage-demo'
import { catalogue, dependencies, exportsByName, school, template } from './catalogue'
import {
  current,
  empty,
  exclusion,
  executable,
  metrics,
  lineageFor,
  lineageEndpoints,
  names,
  pending,
  plan,
  ref,
  same,
  scopes,
  sides,
  states,
  treatments,
  validateInventory,
  type Inventory,
  type View,
  type Side,
  type Table
} from './inventory'
import { check, defaults, InputError, validate, type Project, type Pair } from './project'
import { exportHeaders, format } from './data'
import { tableCandidates } from './mapping'
import { demo } from './demo'
import { download, json } from './export'
import { schemaDocument } from './schema'
import { reviewExport } from './report'

const get = (id: string) => document.getElementById(id)!
const input = (id: string) => get(id) as HTMLInputElement
const select = (id: string) => get(id) as HTMLSelectElement
const meta = get('metadata') as HTMLDialogElement
const decision = get('decision') as HTMLDialogElement
const perPage = 50

function message(text: string, bad = false) {
  get('inventoryMessage').textContent = text
  get('inventoryMessage').classList.toggle('problem', bad)
}
function explain(e: unknown) {
  return e instanceof InputError ? e.message : 'Check the file format, UTF-8 encoding and file access.'
}
function row(id: string, values: (string | HTMLElement)[]) {
  const tr = document.createElement('tr')
  for (const v of values) tr.insertCell().append(v)
  get(id).append(tr)
}
function button(label: string, action: () => void) {
  const el = document.createElement('button')
  el.textContent = label
  el.onclick = action
  return el
}
function csvCell(s: string | number | null) {
  const text = String(s ?? '')
  return '"' + (/^[\s]*[=+@-]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
}

export function workspace(
  edit: (t: Table, p: Project, bindings: Pair<File | undefined>) => void,
  auxiliary: (t: Table) => AuxiliaryFiles,
  bindWalk: (t: Table, file: File) => void
) {
  let model = empty()
  let dirty = false
  let page = 0
  let selected: Table[] = []
  let filtered: Table[] = []
  const files = new Map<string, File>()
  const results = new Map<string, string>()
  function review(t: Table) {
    const d = current(t)
    if (executable(d)) {
      const dest = targets().get(d.target)!
      edit(t, plan(t, dest), [files.get(ref(t)), files.get(ref(dest))])
    } else if (eligible(t, 'Split') || eligible(t, 'Merge')) lineage.open(t)
    else classify([t])
  }
  const batch = batchDialog(() => model, files, auxiliary, results, refresh, review)
  function invalidate(t: Table) {
    batch.delete(t)
    results.delete(t.name)
  }
  const lineage = lineageEditor(() => model, files, results, changed, refresh)
  const controls = {
    search: 'findTable',
    side: 'bySide',
    scope: 'byScope',
    treatment: 'byTreatment',
    state: 'byState'
  }
  const filters = () =>
    Object.fromEntries(Object.entries(controls).map(([key, id]) => [key, input(id).value])) as View
  const targets = () =>
    new Map(model.tables.filter((t) => t.side === 'Destination').map((t) => [t.name, t]))

  function changed(value = true) {
    dirty = value
    get('changed').textContent = dirty ? 'Unsaved changes' : 'Local session'
  }
  function destinations(t: Table) {
    if (t.side !== 'Source') return ''
    const plan = lineageFor(t, model.lineage)
    if (!plan) return current(t).target
    return lineageEndpoints(plan)
      .filter((e) => e.side === 'Destination')
      .map((e) => e.field.table)
      .join(' · ')
  }
  function status(t: Table) {
    const d = current(t)
    if (t.side === 'Destination') return files.has(ref(t)) ? 'Bound' : 'No export'
    const p = lineageFor(t, model.lineage)
    if (p)
      return lineageEndpoints(p).every((e) => files.has(e.id))
        ? (results.get(t.name) ?? 'Not run')
        : 'No export'
    if (!executable(d))
      return ['In scope', 'Partial'].includes(d.scope) && !d.target ? 'No target' : 'Planning only'
    if (!files.has(ref(t)) || !files.has('Destination/' + d.target)) return 'No export'
    return results.get(t.name) ?? 'Not run'
  }
  const schemaSide = () => select('side').value as Side
  function schemaAction() {
    const side = schemaSide()
    input('exportSchema').disabled = !model.tables.some((t) => t.side === side)
    get('exportSchema').title = 'Export all ' + side.toLowerCase() + ' schema objects'
  }
  select('side').onchange = schemaAction
  get('exportSchema').onclick = () => {
    const side = schemaSide()
    try {
      const data = schemaDocument(model.tables, side)
      json(side.toLowerCase() + '.rowmuster-schema.json', data)
      message(
        'Exported ' +
          data.objects.length +
          ' ' +
          side.toLowerCase() +
          ' objects. Keep schema metadata private.'
      )
    } catch (e) {
      message(explain(e), true)
    }
  }
  function refresh() {
    changed(dirty)
    schemaAction()
    const m = metrics(model.tables, model.lineage)
    const warnings = dependencies(model.tables)
    const src = model.tables.filter((t) => t.side === 'Source')
    const typed = model.tables.filter((t) => t.columns.every((c) => c.type.trim())).length
    const matched = src.filter((t) => status(t) === 'Matched').length
    get('schemaCoverage').textContent = model.tables.length
      ? `${model.tables.length} objects · ${typed} typed · ${files.size} exports bound · ${m.source - m.pending} sources classified · ${matched} sources matched`
      : ''
    const summary = [
      ['Source', m.source],
      ['Destination', m.destination],
      ['Pending', m.pending],
      ['In scope', m.included],
      ['Of which partial', m.partial],
      ['Out of scope', m.excluded],
      ['Target assigned', m.targeted + ' / ' + m.included],
      ['Compared', results.size + ' / ' + m.included],
      ['With exceptions', src.filter((t) => status(t) === 'Exceptions').length]
    ]
    get('counts').replaceChildren(
      ...summary.map(([name, value]) => {
        const cell = document.createElement('div')
        const count = document.createElement('strong')
        count.textContent = String(value)
        cell.append(String(name), count)
        return cell
      })
    )
    const f = filters()
    const term = f.search.toLowerCase().trim()
    filtered = model.tables.filter((t) => {
      const d = current(t)
      if (f.side && t.side !== f.side) return false
      if ((f.scope || f.treatment) && t.side !== 'Source') return false
      if (
        (f.scope && d.scope !== f.scope) ||
        (f.treatment && d.treatment !== f.treatment) ||
        (f.state &&
          (f.state === 'No export'
            ? files.has(ref(t))
            : f.state === 'Bound'
              ? !files.has(ref(t))
              : status(t) !== f.state))
      )
        return false
      return (
        !term ||
        [t.name, destinations(t), d.reason, d.owner, ...names(t)].some((v) =>
          v.toLowerCase().includes(term)
        )
      )
    })
    page = Math.min(page, Math.max(0, Math.ceil(filtered.length / perPage) - 1))
    const start = page * perPage
    get('objects').replaceChildren()
    for (const t of filtered.slice(start, start + perPage)) {
      const source = t.side === 'Source'
      const d = current(t)
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.checked = selected.includes(t)
      checkbox.setAttribute('aria-label', 'Select ' + t.name)
      checkbox.onchange = () => {
        selected = checkbox.checked ? [...selected, t] : selected.filter((o) => o !== t)
        selection()
      }
      const title = document.createElement('div')
      const caption = document.createElement('span')
      caption.textContent =
        t.side +
        (t.metadata?.kind === 'VIEW' ? ' · View' : '') +
        (files.has(ref(t)) ? ' · ' + format(files.get(ref(t))!) + ' bound' : ' · No export') +
        (warnings.has(t) ? ' · Check references' : '')
      title.append(t.name, caption)
      const actions = document.createElement('div')
      actions.className = 'row-actions'
      actions.append(button('Details', () => details(t, warnings.get(t) ?? [])))
      if (source) {
        actions.append(button('Scope', () => classify([t])))
        if (eligible(t, 'Split') || eligible(t, 'Merge'))
          actions.append(button('Lineage', () => lineage.open(t)))
        if (executable(d))
          actions.append(
            button(t.mapping ? 'Review' : 'Map', () => review(t))
          )
      }
      const tag = document.createElement('span')
      tag.textContent = source ? d.scope : '—'
      if (source) tag.className = 'tag ' + d.scope.split(' ')[0]
      row('objects', [
        source ? checkbox : '',
        title,
        String(t.columns.length),
        t.rows?.toLocaleString() ?? '—',
        tag,
        source ? d.treatment : '—',
        destinations(t) || '—',
        status(t),
        actions
      ])
    }
    selected = selected.filter((t) => filtered.includes(t))
    selection()
    get('showing').textContent = filtered.length
      ? `${start + 1}–${Math.min(start + perPage, filtered.length)} of ${filtered.length}`
      : '0 tables'
    get('emptyTables').textContent = filtered.length
      ? ''
      : model.tables.length
        ? 'No tables match the current filters.'
        : 'Import metadata, add CSV or Parquet exports or try the school inventory.'
    input('backPage').disabled = !page
    input('forwardPage').disabled = start + perPage >= filtered.length
    input('register').disabled = !model.tables.length
    input('deleteView').disabled = !select('views').value
  }
  function selection() {
    const total = filtered.filter((t) => t.side === 'Source').length
    input('allTables').disabled = !total
    input('allTables').checked = !!total && total === selected.length
    input('allTables').indeterminate = !!selected.length && selected.length < total
    input('bulk').disabled = !selected.length
    get('bulk').textContent = selected.length ? 'Set scope (' + selected.length + ')' : 'Set scope'
  }
  function resetFilters(f?: View) {
    for (const [key, id] of Object.entries(controls)) input(id).value = f?.[key as keyof View] ?? ''
    if (!f) select('views').value = ''
    selected = []
    page = 0
    refresh()
  }
  function listViews() {
    select('views').replaceChildren(
      new Option('Saved views', ''),
      ...model.views.map((v) => new Option(v.name, v.name))
    )
  }
  for (const [id, options] of Object.entries({
    byScope: scopes,
    bySide: sides,
    byTreatment: treatments,
    byState: states,
    classification: scopes,
    treatment: treatments
  })) {
    for (const option of options) select(id).add(new Option(option, option))
  }
  for (const id of Object.values(controls))
    get(id).oninput = () => {
      selected = []
      page = 0
      select('views').value = ''
      refresh()
    }
  input('allTables').onchange = () => {
    selected = input('allTables').checked ? filtered.filter((t) => t.side === 'Source') : []
    refresh()
  }
  get('backPage').onclick = () => {
    page--
    refresh()
  }
  get('forwardPage').onclick = () => {
    page++
    refresh()
  }
  get('unfilter').onclick = () => resetFilters()
  select('views').onchange = () =>
    resetFilters(model.views.find((v) => v.name === select('views').value)?.filter)
  get('saveView').onclick = () => {
    const name = prompt('Name this filter view')?.trim()
    if (!name) return
    if (name.length > 128 || model.views.some((v) => v.name === name))
      return message('Use a unique view name up to 128 characters.', true)
    model.views.push({ name, filter: filters() })
    listViews()
    select('views').value = name
    changed()
    refresh()
  }
  get('deleteView').onclick = () => {
    model.views = model.views.filter((v) => v.name !== select('views').value)
    listViews()
    changed()
    refresh()
  }
  input('migrationName').oninput = () => {
    model.name = input('migrationName').value.trim()
    changed()
  }

  function bind(id: string, file?: File) {
    for (const p of model.lineage ?? [])
      if (lineageEndpoints(p).some((e) => e.id === id)) lineage.invalidate(p)
    if (file) files.set(id, file)
    else files.delete(id)
    for (const t of model.tables)
      if (t.side === 'Source' && (ref(t) === id || 'Destination/' + current(t).target === id))
        invalidate(t)
  }
  function showKeys(t: Table, warnings: string[]) {
    const m = t.metadata
    get('schemaInfo').textContent = m
      ? [
          m.kind,
          m.origin,
          m.dialect,
          m.spelling,
          m.synonyms.length ? 'Synonyms · ' + m.synonyms.join(', ') : ''
        ]
          .filter(Boolean)
          .join(' · ')
      : ''
    get('warnings').textContent = [...(m?.warnings ?? []), ...warnings].join(' · ')
    const list = get('keyList')
    list.replaceChildren()
    for (const key of m?.keys ?? []) {
      const li = document.createElement('li')
      const target = key.target ? ' → ' + key.target + ' (' + key.references.join(', ') + ')' : ''
      li.textContent =
        key.kind + ' ' + key.name + ' (' + key.columns.join(', ') + ')' + target + ' · ' + key.evidence
      if (key.evidence === 'inferred') {
        const confirm = button('Confirm relationship', () => {
          try {
            const candidate = model.tables.find((o) => o.side === t.side && o.name === key.target)
            check(
              candidate && key.references.every((c) => names(candidate).includes(c)),
              'Import the referenced table and columns on this side before confirming.'
            )
            key.evidence = 'confirmed'
            try {
              validateInventory(model)
            } catch (e) {
              key.evidence = 'inferred'
              throw e
            }
            changed()
            refresh()
            showKeys(t, dependencies(model.tables).get(t) ?? [])
            get('closeMeta').focus()
          } catch (e) {
            get('warnings').textContent = explain(e)
          }
        })
        li.append(confirm)
      }
      list.append(li)
    }
  }
  function details(t: Table, warnings: string[]) {
    get('metaTitle').textContent = t.side + ' · ' + t.name
    showKeys(t, warnings)
    get('columns').replaceChildren()
    for (const c of t.columns)
      row('columns', [c.name, c.type || '—', c.key || '—', c.constraint || '—', c.reference || '—'])
    const showBinding = () => {
      input('unbind').disabled = !files.has(ref(t))
      get('binding').textContent = files.get(ref(t))?.name ?? 'No export bound.'
    }
    showBinding()
    get('unbind').onclick = () => {
      bind(ref(t))
      showBinding()
      refresh()
    }
    get('removeTable').onclick = () => {
      if (lineageFor(t, model.lineage)) {
        get('binding').textContent = 'Remove this table from its lineage plan first.'
        return
      }
      if (
        t.side === 'Destination' &&
        model.tables.some((o) => o.history.some((d) => d.target === t.name))
      ) {
        get('binding').textContent =
          'This destination is referenced by decision history and cannot be removed.'
        return
      }
      if (
        !confirm(
          'Remove ' +
            t.name +
            ' and its decisions and mapping from this project? The original file is unaffected.'
        )
      )
        return
      bind(ref(t))
      model.tables = model.tables.filter((o) => o !== t)
      selected = []
      meta.close()
      changed()
      refresh()
      message('Removed ' + t.name + ' from the project.')
    }
    get('history').replaceChildren(
      ...t.history
        .slice()
        .reverse()
        .map((d) => {
          const li = document.createElement('li')
          li.textContent = [
            d.at,
            d.owner,
            d.scope,
            d.treatment,
            d.target,
            d.column ? 'Exclude ' + d.column + ' = ' + d.equals : '',
            d.reason
          ]
            .filter(Boolean)
            .join(' · ')
          return li
        })
    )
    input('bind').value = ''
    input('bind').onchange = async () => {
      const file = input('bind').files?.[0]
      if (!file) return
      input('bind').disabled = true
      try {
        check(
          same(await exportHeaders(file), names(t)),
          'Headers must match all columns in catalogue order.'
        )
        if (!meta.open || !model.tables.includes(t)) return
        bind(ref(t), file)
        showBinding()
        get('binding').textContent = 'Bound · ' + file.name
        refresh()
      } catch (e) {
        get('binding').textContent = explain(e) + ' Existing binding unchanged.'
      } finally {
        input('bind').disabled = false
      }
    }
    meta.showModal()
  }
  get('closeMeta').onclick = () => meta.close()
  function classify(tables: Table[]) {
    const single = tables.length === 1
    const t = tables[0]
    const d = single ? current(t) : pending()
    get('decisionTitle').textContent = single
      ? t.name
      : 'Set scope for ' + tables.length + ' source tables'
    get('decisionError').textContent = ''
    select('classification').value = d.scope
    select('treatment').value = d.treatment
    select('destinationTable').replaceChildren(
      new Option('Unassigned', ''),
      ...[...targets().keys()].map((n) => new Option(n, n))
    )
    select('destinationTable').value = d.target
    const choices = get('tableSuggestions')
    choices.replaceChildren()
    if (single) {
      const options = tableCandidates(t, [...targets().values()])
      for (const item of options) {
        const line = document.createElement('p')
        const use = button('Choose ' + item.name, () => {
          select('destinationTable').value = item.name
          select('destinationTable').focus()
        })
        use.type = 'button'
        const label =
          options.filter((o) => o.score === item.score).length > 1
            ? 'Tie'
            : item.score >= 75
              ? 'High'
              : item.score >= 50
                ? 'Medium'
                : 'Low'
        line.append(use, ' ' + label + ' · ' + item.reason)
        choices.append(line)
      }
    }
    select('omitColumn').replaceChildren(
      ...names(t)
        .filter((n) => tables.every((o) => names(o).includes(n)))
        .map((n) => new Option(n, n))
    )
    if (d.column) select('omitColumn').value = d.column
    input('owner').value = d.owner
    input('rationale').value = d.reason
    input('omitValue').value = d.equals
    const adjust = () => {
      const out = select('classification').value === 'Out of scope'
      get('targetLabel').hidden = !single || out
      choices.hidden = !single || out
      get('partialRule').hidden = select('classification').value !== 'Partial'
      for (const option of select('treatment').options)
        option.disabled = out
          ? !['Undecided', 'Archived', 'Replaced'].includes(option.value)
          : option.value === 'Archived'
      if (select('treatment').selectedOptions[0].disabled) select('treatment').value = 'Undecided'
    }
    select('classification').onchange = adjust
    adjust()
    decision.showModal()
    get('decisionForm').onsubmit = (e) => {
      e.preventDefault()
      try {
        const next = {
          ...pending(),
          at: new Date().toISOString(),
          owner: input('owner').value.trim(),
          reason: input('rationale').value.trim()
        }
        next.scope = select('classification').value as typeof next.scope
        next.treatment = select('treatment').value as typeof next.treatment
        next.target = get('targetLabel').hidden ? '' : select('destinationTable').value
        if (next.scope === 'Partial') {
          next.column = select('omitColumn').value
          next.equals = input('omitValue').value
        }
        const edited = new Set(tables)
        let removed = 0
        const updated = model.tables.map((o) => {
          if (!edited.has(o)) return o
          const update =
            single || next.scope === 'Out of scope' ? next : { ...next, target: current(o).target }
          const keep = executable(update) && current(o).target === update.target
          if (!keep && o.mapping) removed++
          return {
            ...o,
            history: [...o.history, update],
            mapping: keep && o.mapping ? { ...o.mapping, exclude: exclusion(o, update) } : null
          }
        })
        const affected = (model.lineage ?? []).filter((p) => tables.some((t) => lineageFor(t, [p])))
        const nextModel = { ...model, tables: updated }
        const incompatible = affected.filter((p) => {
          const sources = lineageEndpoints(p).filter((e) => e.side === 'Source')
          return sources.some((e) => {
            const table = updated.find((o) => ref(o) === e.id)!
            const target = current(table).target
            return (
              !eligible(table, p.kind) ||
              (!!target &&
                !(p.kind === 'Split'
                  ? p.members.some((m) => m.table === target)
                  : p.anchor.table === target))
            )
          })
        })
        if (incompatible.length) {
          if (
            !confirm(
              'This change removes ' + incompatible.length + ' incompatible lineage plans. Continue?'
            )
          )
            return
          nextModel.lineage = model.lineage!.filter((p) => !incompatible.includes(p))
          if (!nextModel.lineage.length) delete nextModel.lineage
        }
        const candidate = validateInventory(nextModel)
        if (removed && !confirm('This change removes ' + removed + ' incompatible mappings. Continue?'))
          return
        affected.forEach(lineage.invalidate)
        model = candidate
        tables.forEach(invalidate)
        selected = []
        decision.close()
        changed()
        refresh()
        message(
          'Recorded ' + tables.length + ' scope decision(s). Save the project to keep your changes.'
        )
      } catch (e) {
        get('decisionError').textContent = explain(e)
      }
    }
  }
  get('bulk').onclick = () => classify(selected)
  get('closeScope').onclick = () => decision.close()

  for (const id of ['exports', 'catalogue']) {
    const field = input(id + 'File')
    get(id).onclick = () => field.click()
    field.onchange = async () => {
      const chosen = Array.from(field.files ?? [])
      if (!chosen.length) return
      const side = select('side').value as Side
      field.value = ''
      get('inventory').inert = true
      get('open').parentElement!.inert = true
      get('showQuick').parentElement!.inert = true
      message('Reading metadata…')
      try {
        const { added, bindings } =
          id === 'exports'
            ? await exportsByName(side, chosen, model.tables)
            : {
                added: await catalogue(side, chosen[0], select('ddlDialect').value),
                bindings: new Map<string, File>()
              }
        const candidate = validateInventory({ ...model, tables: [...model.tables, ...added] })
        model = candidate
        for (const [key, file] of bindings) bind(key, file)
        if (added.length) changed()
        resetFilters()
        const warnings = added.filter((t) => t.metadata?.warnings.length).length
        const summary =
          id === 'exports'
            ? 'Bound exports · ' + bindings.size
            : 'Imported ' + side.toLowerCase() + ' objects · ' + added.length
        message(summary + (warnings ? ' · Import warnings · ' + warnings + '. Review Details.' : ''))
      } catch (e) {
        message(explain(e) + ' Nothing imported.', true)
      } finally {
        get('inventory').inert = false
        get('open').parentElement!.inert = false
        get('showQuick').parentElement!.inert = false
        get(id).focus()
      }
    }
  }
  get('template').onclick = () => download('catalogue.csv', new Blob([template], { type: 'text/csv' }))
  get('register').onclick = async () => {
    if ((await reviewExport('register', 'CSV')) !== 'full') return
    const rows = model.tables.map((t) => {
      const d = current(t)
      return [
        t.side,
        t.name,
        t.columns.length,
        t.rows,
        t.side === 'Source' ? d.scope : '',
        t.side === 'Source' ? d.treatment : '',
        destinations(t),
        d.column,
        d.equals,
        d.reason,
        d.owner,
        d.at,
        files.has(ref(t)) ? 'Bound' : 'Missing',
        status(t)
      ]
        .map(csvCell)
        .join(',')
    })
    download(
      'scope-register.csv',
      new Blob(
        [
          'side,table,columns,estimated_rows,scope,treatment,destination,exclude_column,exclude_value,reason,owner,time,export,session_status\r\n',
          rows.join('\r\n')
        ],
        { type: 'text/csv' }
      )
    )
  }

  function load(p: Inventory) {
    model = validateInventory(p)
    batch.reset()
    input('migrationName').value = p.name
    select('side').value = 'Source'
    files.clear()
    results.clear()
    changed(false)
    listViews()
    resetFilters()
    message('Ready. Bind data files for this session to run comparisons.')
  }
  const replace = () => !dirty || confirm('Replace the inventory and discard unsaved changes?')
  get('newMigration').onclick = () => {
    if (replace()) load(empty())
  }
  get('lineageDemo').onclick = () => {
    if (!replace()) return
    const example = lineageDemo()
    load(example.project)
    for (const [id, file] of example.files) bind(id, file)
    changed()
    refresh()
    message('Fictional invoices and receipts. Use Record lineage to review either plan.')
    lineage.open()
  }
  get('sisDemo').onclick = () => {
    if (!replace()) return
    const round = Number(select('sisRound').value)
    const example = sisDemo(round)
    load(example.project)
    for (const [id, file] of example.files) bind(id, file)
    bindWalk(example.student, example.walk)
    input('batchName').value = 'Rehearsal ' + round
    changed()
    refresh()
    message('Fictional rehearsal ' + round + ' loaded. Open Batch reconciliation and review all five pairs.')
  }
  get('school').onclick = () => {
    if (!replace()) return
    const tables = school()
    const [src, dst] = demo(10000)
    const t = tables[0]
    const dest = tables.find((o) => o.name === 'learners')!
    t.history.push({
      ...pending(),
      scope: 'In scope',
      treatment: 'Transformed',
      target: dest.name,
      at: new Date().toISOString()
    })
    t.mapping = defaults([names(t), names(dest)], true)
    const log = tables.find((o) => o.name === 'AUDIT_LOG')!
    log.history.push({
      ...pending(),
      scope: 'Out of scope',
      treatment: 'Archived',
      reason: 'Retained in the legacy archive.',
      at: new Date().toISOString()
    })
    load({ ...empty(), name: 'Wattle District Schools', tables })
    bind(ref(t), src)
    bind(ref(dest), dst)
    changed()
    refresh()
    message('Fictional school migration. Review STUDENT to run the bound 10,000-row comparison.')
  }
  load(model)
  return {
    destination(t: Table) {
      return targets().get(current(t).target)!
    },
    load,
    replace,
    refresh,
    message,
    adopt(pair: Pair<File | undefined>) {
      pair.forEach((file, i) => {
        if (file) bind(ref(model.tables[i]), file)
      })
      changed()
      message('Quick comparison copied. Save the migration project to keep it.')
    },
    save() {
      json('migration.rowmuster.json', validateInventory(model))
      changed(false)
      message('Project download requested. Keep the JSON file to reopen your work.')
    },
    commit(t: Table, p: Project) {
      validate(p, true)
      if (!same(t.mapping, p)) {
        validateInventory({
          ...model,
          tables: model.tables.map((o) => (o === t ? { ...o, mapping: p } : o))
        })
        t.mapping = structuredClone(p)
        invalidate(t)
        changed()
      }
    },
    compared(t: Table, state: string) {
      results.set(t.name, pairStatus(state))
    },
    invalidate,
    get name() {
      return model.name
    },
    get dirty() {
      return dirty
    }
  }
}
