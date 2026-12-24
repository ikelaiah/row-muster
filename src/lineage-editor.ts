import './lineage.css'
import {
  current,
  included,
  lineageEndpoints,
  lineageFor,
  names,
  ref,
  same,
  validateInventory,
  type Table,
  type LineagePlan,
  type Member,
  type Endpoint,
  type Inventory
} from './inventory'
import { InputError } from './project'
import { linkHeaders, reconcileLineage, type LineageRun } from './lineage'
import { clearResults, showLineage } from './lineage-results'

const get = (id: string) => document.getElementById(id)!
const input = (id: string) => get(id) as HTMLInputElement
const dialog = get('lineage') as HTMLDialogElement
const approval = input('approveLineage')
const endpoint = (t: Table): Endpoint => ({ table: t.name, key: [names(t)[0]], amount: '', value: '' })
const member = (t: Table): Member => ({
  ...endpoint(t),
  via: [names(t)[0]],
  confirm: false,
  min: 1,
  max: 1
})

export function eligible(t: Table, kind: LineagePlan['kind']) {
  const d = current(t)
  return (
    t.side === 'Source' && included(d) && d.treatment === (kind === 'Split' ? 'Split' : 'Consolidated')
  )
}

export function lineageEditor(
  model: () => Inventory,
  files: Map<string, File>,
  results: Map<string, string>,
  changed: () => void,
  refresh: () => void
) {
  const manifests = new WeakMap<LineagePlan, Map<string, File>>()
  const plans = () => model().lineage ?? []
  let original: LineagePlan | undefined, draft: LineagePlan | undefined, run: LineageRun | undefined
  let links = new Map<string, File>()
  let active: AbortController | undefined
  const selector = get('lineagePlans') as HTMLSelectElement
  const setup = get('lineageSetup') as HTMLFieldSetElement
  const note = (text: string, state = '') => {
    const el = get('lineageStatus')
    el.textContent = text
    el.dataset.state = state
  }
  const available = (source: boolean, kind: LineagePlan['kind']) =>
    model().tables.filter((t) => {
      const existing = lineageFor(t, plans())
      return (
        (!existing || existing === original) && (source ? eligible(t, kind) : t.side === 'Destination')
      )
    })
  function invalidate(p?: LineagePlan) {
    if (p) for (const e of lineageEndpoints(p)) if (e.side === 'Source') results.delete(e.field.table)
  }
  function clear() {
    run?.close()
    run = undefined
    clearResults()
    approval.checked = false
    input('runLineage').disabled = true
    note('')
  }
  function lock(on: boolean) {
    setup.disabled = input('closeLineage').disabled = on
    input('runLineage').disabled = on || !approval.checked
  }
  function canLeave() {
    return (
      !draft ||
      same(original, draft) ||
      confirm('Discard changes to this lineage plan? Choose Keep plan to retain them in the inventory.')
    )
  }
  function close() {
    if (setup.disabled || !canLeave()) return
    clear()
    draft = original = undefined
    links.clear()
    get('lineageFields').replaceChildren()
    get('addMember').onclick = null
    dialog.close()
  }
  dialog.oncancel = (e) => {
    e.preventDefault()
    close()
  }
  get('closeLineage').onclick = close
  window.addEventListener('pagehide', () => {
    active?.abort()
    clear()
  })

  function load(p?: LineagePlan, existing = false) {
    clear()
    draft = p ? structuredClone(p) : undefined
    original = existing ? p : undefined
    links = new Map(original ? manifests.get(original) : undefined)
    selector.replaceChildren(
      new Option('Choose a saved plan', ''),
      ...plans().map((o, i) => new Option(o.name, String(i)))
    )
    selector.value = original ? String(plans().indexOf(original)) : ''
    get('planEditor').hidden = !draft
    get('removePlan').hidden = !existing
    get('runLineage').hidden = !draft
    get('lineageFields').replaceChildren()
    get('lineageHint').textContent = !draft
      ? 'Add CSV exports on both sides of the inventory. Under Scope choose In scope or Partial, then Split or Consolidated. Create a plan here or choose a saved plan.'
      : draft.kind === 'Split'
        ? 'Split · One source record supplies one or more destination records.'
        : 'Merge · One destination record combines one or more source records.'
    if (!draft) return
    input('lineageName').value = draft.name
    input('lineageTolerance').value = draft.tolerance
    draw(draft)
  }
  function create(kind: LineagePlan['kind'], table?: Table) {
    if (!canLeave()) return
    load()
    const src = table ?? available(true, kind)[0]
    const dest = available(false, kind).find(
      (t) => !src || !current(src).target || t.name === current(src).target
    )
    if (!src || !dest) {
      note(
        'Choose an unused ' +
          (kind === 'Split' ? 'Split' : 'Consolidated') +
          ' source in Scope and add an available destination.',
        'Incomplete'
      )
      return
    }
    const split = kind === 'Split'
    load({
      kind,
      name: kind + ' · ' + (split ? src : dest).name,
      anchor: endpoint(split ? src : dest),
      members: [member(split ? dest : src)],
      tolerance: '0'
    })
  }
  selector.onchange = () => {
    if (canLeave())
      load(selector.value === '' ? undefined : plans()[Number(selector.value)], selector.value !== '')
    else selector.value = original ? String(plans().indexOf(original)) : ''
  }
  get('newSplit').onclick = () => create('Split')
  get('newMerge').onclick = () => create('Merge')
  input('lineageName').oninput = () => {
    draft!.name = input('lineageName').value
    clear()
  }
  input('lineageTolerance').oninput = () => {
    draft!.tolerance = input('lineageTolerance').value
    clear()
  }
  approval.onchange = () => lock(false)

  function draw(p: LineagePlan, focus?: string) {
    const fields = get('lineageFields')
    fields.replaceChildren()
    const many = available(p.kind === 'Merge', p.kind).filter(
      (t) => !p.members.some((m) => m.table === t.name)
    )
    input('addMember').disabled = !many.length
    get('addMember').onclick = () => {
      const m = member(many[0])
      m.via = p.anchor.key.map(() => m.key[0])
      p.members.push(m)
      clear()
      draw(p, 'part' + p.members.length + '-table')
    }
    for (const [part, { side, id, field: f }] of lineageEndpoints(p).entries()) {
      const m = part ? p.members[part - 1] : undefined
      const options = available(side === 'Source', p.kind)
      const t = options.find((t) => t.name === f.table)!
      const cols = names(t),
        prefix = 'part' + part + '-'
      const card = document.createElement('fieldset'),
        legend = document.createElement('legend'),
        grid = document.createElement('div')
      legend.textContent = (part ? 'Member ' + part : 'Anchor') + ' · ' + side
      card.append(legend, grid)
      fields.append(card)
      const add = (label: string, key: string, el: HTMLInputElement | HTMLSelectElement) => {
        const wrapper = document.createElement('label')
        el.id = prefix + key
        wrapper.append(label, el)
        grid.append(wrapper)
      }
      const choose = (
        label: string,
        key: string,
        choices: string[],
        selected: string,
        change: (v: string) => void,
        redraw = false
      ) => {
        const el = document.createElement('select')
        el.replaceChildren(...choices.map((n) => new Option(n || 'None', n)))
        el.value = selected
        el.onchange = () => {
          change(el.value)
          clear()
          if (redraw) draw(p, el.id)
        }
        add(label, key, el)
      }
      const button = (text: string, action: () => void) => {
        const b = document.createElement('button')
        b.textContent = text
        b.onclick = () => {
          action()
          clear()
          draw(p, part > p.members.length ? 'addMember' : prefix + 'table')
        }
        grid.append(b)
      }
      // Link CSV headings are positional. Rebinding prevents a new key definition
      // from silently reinterpreting the same file.
      function forgetLinks() {
        if (part) links.delete(id)
        else links.clear()
      }
      choose(
        side + ' table',
        'table',
        options.map((t) => t.name),
        f.table,
        (v) => {
          const next = options.find((t) => t.name === v)!
          forgetLinks()
          if (m) {
            Object.assign(m, member(next))
            m.via = p.anchor.key.map(() => m.key[0])
          } else {
            p.anchor = endpoint(next)
            for (const child of p.members) if (child.via.length) child.via.length = 1
          }
        },
        true
      )
      f.key.forEach((k, j) =>
        choose(
          'Record key ' + (j + 1),
          'key' + j,
          cols,
          k,
          (v) => {
            forgetLinks()
            f.key[j] = v
          },
          true
        )
      )
      if (cols.length > f.key.length)
        button('Add key column', () => {
          forgetLinks()
          f.key.push(cols.find((c) => !f.key.includes(c))!)
          if (!part) for (const child of p.members) if (child.via.length) child.via.push(child.key[0])
        })
      if (f.key.length > 1)
        button('Remove last key', () => {
          forgetLinks()
          f.key.pop()
          if (!part) for (const child of p.members) child.via.pop()
        })
      choose('Exact value', 'value', ['', ...cols], f.value, (v) => (f.value = v))
      choose('Amount to sum', 'amount', ['', ...cols], f.amount, (v) => (f.amount = v))
      if (m) {
        choose(
          'Link by',
          'mode',
          ['Columns', 'Link CSV', 'Columns + CSV'],
          m.confirm ? 'Columns + CSV' : m.via.length ? 'Columns' : 'Link CSV',
          (v) => {
            m.confirm = v === 'Columns + CSV'
            m.via =
              v === 'Link CSV'
                ? []
                : m.via.length
                  ? m.via
                  : p.anchor.key.map((k, j) => (cols.includes(k) ? k : (cols[j] ?? cols[0])))
            links.delete(id)
          },
          true
        )
        m.via.forEach((k, j) =>
          choose(
            'Anchor key ' + (j + 1) + ' · ' + p.anchor.key[j],
            'via' + j,
            cols,
            k,
            (v) => (m.via[j] = v)
          )
        )
        if (!m.via.length || m.confirm) {
          const file = document.createElement('input')
          file.type = 'file'
          file.accept = '.csv'
          const bound = links.get(id)
          if (bound) {
            const transfer = new DataTransfer()
            transfer.items.add(bound)
            file.files = transfer.files
          }
          file.onchange = () => {
            clear()
            if (file.files?.[0]) links.set(id, file.files[0])
            else links.delete(id)
            if (original && same(original, p)) {
              manifests.set(original, new Map(links))
              invalidate(original)
              refresh()
            }
          }
          add('Link CSV', 'links', file)
          const schema = document.createElement('p')
          schema.textContent =
            'One link per member. CSV header in order · ' + linkHeaders(p, m).join(',')
          card.append(schema)
        }
        for (const limit of ['min', 'max'] as const) {
          const el = document.createElement('input')
          el.type = 'number'
          el.min = limit === 'min' ? '0' : '1'
          el.value = String(m[limit])
          el.oninput = () => {
            m[limit] = el.valueAsNumber
            clear()
          }
          add(limit === 'min' ? 'Min per anchor' : 'Max per anchor', limit, el)
        }
        if (p.members.length > 1)
          button('Remove table', () => {
            p.members.splice(part - 1, 1)
            links.delete(id)
          })
      }
      const info = document.createElement('p')
      const d = current(t)
      info.textContent =
        (files.has(id) ? 'Bound · ' + files.get(id)!.name : 'Bind the export in table Details.') +
        (d.scope === 'Partial'
          ? ' · Exclude ' + d.column + ' = ' + JSON.stringify(d.equals) + ' · ' + d.reason
          : '')
      card.append(info)
    }
    if (focus) get(focus).focus()
  }

  function keep() {
    const list = plans().slice()
    const index = original ? list.indexOf(original) : list.length
    const saved = structuredClone(draft!)
    list[index] = saved
    validateInventory({ ...model(), lineage: list })
    if (!same(original, draft)) changed()
    invalidate(original)
    model().lineage = list
    original = saved
    manifests.set(saved, new Map(links))
    refresh()
    return index
  }
  get('savePlan').onclick = () => {
    try {
      keep()
      load(original, true)
      note('Plan kept. Save the project to download your changes.')
    } catch (e) {
      failed(e)
    }
  }
  get('removePlan').onclick = () => {
    if (
      !confirm(
        'Delete this lineage plan from the inventory? Source decisions and CSV files will remain.'
      )
    )
      return
    invalidate(original)
    model().lineage = plans().filter((p) => p !== original)
    if (!plans().length) delete model().lineage
    changed()
    refresh()
    load()
  }
  function failed(e: unknown) {
    note(
      e instanceof InputError
        ? e.message
        : 'Lineage incomplete. Check file access, CSV structure, encoding and available memory.',
      'Incomplete'
    )
  }
  get('stopLineage').onclick = () => active?.abort()
  get('runLineage').onclick = async () => {
    const job = (active = new AbortController())
    clear()
    lock(true)
    get('stopLineage').hidden = false
    try {
      const index = keep()
      load(original, true)
      note('Starting the local engine…')
      run = await Promise.race([
        reconcileLineage(model(), index, files, links, job.signal, (step) => {
          if (!job.signal.aborted) note(step + '…')
        }),
        new Promise<never>((_, reject) =>
          job.signal.addEventListener('abort', () => reject(job.signal.reason), { once: true })
        )
      ])
      job.signal.throwIfAborted()
      const completed = run
      const { ledger, state, summary, audit } = run.report
      showLineage(run, () => completed === run, lock)
      for (const l of ledger) if (l.side === 'Source') results.set(l.table, state)
      refresh()
      note(
        state +
          ' · ' +
          summary.verified +
          ' verified · ' +
          summary.failures +
          ' records with exceptions · ' +
          summary.pending +
          ' pending · ' +
          audit.invalid +
          ' invalid link rows' +
          (ledger.some((l) => !l.total) ? ' · Empty export' : '') +
          (summary.pending ? ' · Add a value or sum check.' : ''),
        state
      )
      get('lineageStatus').scrollIntoView({ block: 'start' })
    } catch (e) {
      clear()
      if (job.signal.aborted) note('Cancelled. No result produced.', 'Incomplete')
      else failed(e)
    } finally {
      active = undefined
      lock(false)
      get('stopLineage').hidden = true
    }
  }
  function open(table?: Table) {
    const existing = table ? lineageFor(table, plans()) : plans()[0]
    if (existing) load(existing, true)
    else if (table) create(current(table).treatment === 'Split' ? 'Split' : 'Merge', table)
    else load()
    dialog.showModal()
    dialog.scrollTop = 0
  }
  get('openLineage').onclick = () => open()
  return { open, invalidate }
}
