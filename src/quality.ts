import './quality.css'
import {
  acrossExports,
  businessKinds,
  needsFile,
  settingLabels,
  type BusinessKind,
  type BusinessRule,
  type Project
} from './project'
import type { Run } from './engine'
import type { Distribution, FieldProfile } from './profiling'
import { explain, type RuleResult } from './rules'
const get = (id: string) => document.getElementById(id)!
const select = (id: string) => get(id) as HTMLSelectElement
const kind = select('ruleKind')
kind.replaceChildren(...businessKinds.map((name) => new Option(name, name)))

function createRule(kind: BusinessKind): BusinessRule {
  const fixed = acrossExports(kind) || kind === 'Exclusion cutoff'
  const defaults: Record<string, string> = {
    min: '0',
    max: '1',
    other: '1',
    target: '0',
    related: '1',
    tolerance: '0'
  }
  return {
    name: kind,
    kind,
    severity: 'Blocking',
    side: fixed ? 0 : 1,
    column: 0,
    when: -1,
    equals: '',
    settings: Object.fromEntries(Object.keys(settingLabels[kind]).map((k) => [k, defaults[k] ?? '']))
  }
}

export function editor(p: Project, files: Map<number, File>, changed: () => void) {
  const container = get('rules')
  const draw = (focus?: string) => {
    container.replaceChildren()
    const count = p.rules?.length ?? 0
    get('ruleCount').textContent = count ? '· ' + count : ''
    ;(get('addRule') as HTMLButtonElement).disabled = count >= 50
    p.rules?.forEach((r, i) => {
      const prefix = 'rule' + i + '-'
      const card = document.createElement('fieldset')
      const legend = document.createElement('legend')
      legend.textContent = i + 1 + ' · ' + r.kind
      const grid = document.createElement('div')
      const note = document.createElement('p')
      card.append(legend, grid, note)
      const add = (label: string, id: string, el: HTMLSelectElement | HTMLInputElement) => {
        const wrapper = document.createElement('label')
        el.id = prefix + id
        wrapper.append(label, el)
        grid.append(wrapper)
      }
      const update = () => {
        changed()
        note.textContent = explain(p, r)
      }
      function choose(
        label: string,
        id: string,
        options: string[],
        index: number,
        set: (n: number) => void,
        redraw = false
      ) {
        const el = document.createElement('select')
        el.replaceChildren(...options.map((v, j) => new Option(v, String(j))))
        el.selectedIndex = index
        el.onchange = () => {
          set(el.selectedIndex)
          update()
          if (redraw) draw(el.id)
        }
        add(label, id, el)
      }
      const text = (label: string, id: string, value: string, set: (v: string) => void) => {
        const el = document.createElement('input')
        el.value = value
        el.oninput = () => {
          set(el.value)
          update()
        }
        add(label, id, el)
      }
      text('Rule name', 'name', r.name, (v) => (r.name = v))
      choose(
        'Severity',
        'severity',
        ['Blocking', 'Warning'],
        Number(r.severity === 'Warning'),
        (n) => (r.severity = n ? 'Warning' : 'Blocking')
      )
      const fixed = acrossExports(r.kind) || r.kind === 'Exclusion cutoff'
      if (!fixed)
        choose(
          'Export',
          'side',
          ['Source', 'Destination'],
          r.side,
          (n) => {
            r.side = n as 0 | 1
            r.column = 0
            r.when = -1
            r.equals = ''
            if (r.kind === 'Date order') r.settings.other = '1'
          },
          true
        )
      const names = p.headers[r.side]
      const label =
        r.kind === 'Date order'
          ? 'Start date (ISO)'
          : r.kind === 'Group totals'
            ? 'Source group'
            : r.kind === 'Preserved relationship'
              ? 'Source ID'
              : fixed
                ? 'Source date (ISO)'
                : 'Column'
      choose(label, 'column', names, r.column, (n) => (r.column = n))
      for (const [key, title] of Object.entries(settingLabels[r.kind])) {
        const set = (v: string) => (r.settings[key] = v)
        if (['other', 'target', 'related'].includes(key)) {
          const options = key === 'other' ? names : p.headers[1]
          choose(title, key, options, Number(r.settings[key]), (n) => set(String(n)))
        } else text(title, key, r.settings[key], set)
      }
      if (!fixed) {
        choose(
          'Apply when',
          'when',
          ['All rows', ...names],
          r.when + 1,
          (n) => {
            r.when = n - 1
            r.equals = ''
          },
          true
        )
        if (r.when >= 0) text('Equals', 'equals', r.equals, (v) => (r.equals = v))
      }
      if (needsFile(r.kind)) {
        const el = document.createElement('input')
        el.type = 'file'
        el.accept = '.csv,.parquet,.pq'
        const bound = files.get(i)
        if (bound) {
          const transfer = new DataTransfer()
          transfer.items.add(bound)
          el.files = transfer.files
        }
        const fileName = document.createElement('span')
        const refresh = () =>
          (fileName.textContent = files.has(i) ? 'Bound for this session' : 'No file bound')
        refresh()
        el.onchange = () => {
          const file = el.files?.[0]
          if (file) files.set(i, file)
          else files.delete(i)
          refresh()
          update()
        }
        add('Related CSV or Parquet', 'file', el)
        el.after(fileName)
      }
      const remove = document.createElement('button')
      remove.id = prefix + 'remove'
      remove.textContent = 'Remove rule'
      remove.setAttribute('aria-label', 'Remove rule ' + (i + 1))
      remove.onclick = () => {
        p.rules!.splice(i, 1)
        if (!p.rules!.length) delete p.rules
        const entries = [...files]
        files.clear()
        for (const [j, file] of entries) if (i !== j) files.set(j > i ? j - 1 : j, file)
        changed()
        draw('addRule')
      }
      note.textContent = explain(p, r)
      grid.append(remove)
      container.append(card)
    })
    if (focus) get(focus).focus()
  }
  get('addRule').onclick = () => {
    const rule = createRule(kind.value as BusinessKind)
    const list = (p.rules ??= [])
    list.push(rule)
    changed()
    draw('rule' + (list.length - 1) + '-name')
  }
  select('profiling').value = p.profiling ?? ''
  select('profiling').onchange = () => {
    const value = select('profiling').value
    if (value === 'mapped' || value === 'all') p.profiling = value
    else delete p.profiling
    changed()
  }
  draw()
}

type Append = (id: string, items: unknown[]) => void
function details(title: string, lines: string[]) {
  const box = document.createElement('details')
  const summary = document.createElement('summary')
  summary.textContent = title
  box.append(summary)
  for (const line of lines) {
    const item = document.createElement('p')
    item.textContent = line
    box.append(item)
  }
  return box
}
export function showProfiles(advanced: FieldProfile[], distributions: Distribution[], append: Append) {
  get('advancedPanel').hidden = !advanced.length
  get('profileNote').textContent =
    advanced.length +
    ' columns before exclusions. Length counts characters. Numeric and date limits use valid mapped values. Other limits use text order.'
  advanced.forEach((f, i) => {
    const d = distributions[i]
    const values = [
      f.order + ' minimum · ' + JSON.stringify(d.minimum),
      f.order + ' maximum · ' + JSON.stringify(d.maximum),
      'Most frequent values',
      ...d.frequent.map((row) => JSON.stringify(row.x) + ' × ' + row.n)
    ]
    append('advanced', [
      details(f.side + ' · ' + f.column, values),
      f.rows,
      f.distinct,
      f.nulls,
      f.empty,
      f.shortest === null ? '—' : f.shortest + '–' + f.longest,
      f.findings.join(' ') || '—'
    ])
  })
}
export function ruleSummary(checks: RuleResult[]) {
  const blocking = checks.filter((c) => c.status === 'Failed').length
  const warnings = checks.filter((c) => c.status === 'Warning').length
  return (
    checks.filter((c) => c.status === 'Passed').length +
    ' / ' +
    checks.length +
    ' passed · ' +
    blocking +
    ' blocking failure' +
    (blocking === 1 ? '' : 's') +
    ' · ' +
    warnings +
    ' warning' +
    (warnings === 1 ? '' : 's') +
    ' · ' +
    checks.filter((c) => !c.applicable).length +
    ' unevaluated'
  )
}
export function showRules(run: Run, append: Append) {
  const checks = run.report.checks
  get('checkPanel').hidden = !checks.length
  get('checkSummary').textContent = ruleSummary(checks)
  ;(get('ruleCsv') as HTMLButtonElement).disabled = !checks.some((c) => c.failed)
  checks.forEach((c, i) => {
    const examples = run.samples
      .filter((row) => row.rule_id === i)
      .map(
        (row) =>
          (row.ordinal ? 'Record ' + row.ordinal : 'Group') +
          ' · ' +
          JSON.stringify(row.observed) +
          (row.detail === null ? '' : ' · ' + row.detail)
      )
    const title = document.createElement('strong')
    title.textContent = c.name
    const status = document.createElement('strong')
    status.textContent = c.status
    status.dataset.status = c.status
    const info = examples.length ? details('View examples', examples) : ''
    const content = document.createElement('div')
    content.append(title, document.createElement('br'), c.expectation, info)
    append('checks', [
      content,
      c.severity,
      c.applicable === null
        ? '—'
        : c.applicable + ' ' + (c.applicable === 1 ? c.unit.slice(0, -1) : c.unit),
      c.failed ?? '—',
      status
    ])
  })
}
