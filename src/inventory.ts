import { check, checkHeaders, defaults, shape, validate, type Project } from './project'
import { validateMetadata, type Metadata } from './metadata'

export const scopes = ['Pending', 'In scope', 'Partial', 'Out of scope'] as const
export const treatments = [
  'Undecided',
  'Direct',
  'Transformed',
  'Split',
  'Consolidated',
  'Archived',
  'Replaced'
] as const
export const sides = ['Source', 'Destination'] as const
export type Side = (typeof sides)[number]
export type Column = {
  name: string
  type: string
  key: string
  constraint: string
  reference: string
  quoted?: boolean
}
export type Decision = {
  scope: (typeof scopes)[number]
  treatment: (typeof treatments)[number]
  target: string
  reason: string
  owner: string
  column: string
  equals: string
  at: string
}
export type Table = {
  metadata?: Metadata
  side: Side
  name: string
  columns: Column[]
  rows: number | null
  history: Decision[]
  mapping: Project | null
}
export type View = { search: string; side: string; scope: string; treatment: string; state: string }
export type Inventory = {
  format: 'row-muster/2'
  name: string
  tables: Table[]
  lineage?: LineagePlan[]
  views: { name: string; filter: View }[]
}
export const states = [
  'No export',
  'Bound',
  'No target',
  'Not run',
  'Matched',
  'Exceptions',
  'Warnings',
  'Incomplete',
  'Planning only'
]
export const maxSize = 32 * 1024 * 1024
export const empty = (): Inventory => ({
  format: 'row-muster/2',
  name: 'Untitled migration',
  tables: [],
  views: []
})
export const pending = (): Decision => ({
  scope: 'Pending',
  treatment: 'Undecided',
  target: '',
  reason: '',
  owner: '',
  column: '',
  equals: '',
  at: ''
})
export const current = (t: Table) => t.history.at(-1) ?? pending()
export const names = (t: Table) => t.columns.map((c) => c.name)
export const ref = (t: Table) => t.side + '/' + t.name
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export const included = (d: Decision) => d.scope === 'In scope' || d.scope === 'Partial'
export const executable = (d: Decision) =>
  included(d) && ['Direct', 'Transformed'].includes(d.treatment) && !!d.target
export function exclusion(t: Table, d: Decision): Project['exclude'] {
  return d.scope === 'Partial'
    ? { column: names(t).indexOf(d.column), equals: d.equals, reason: d.reason }
    : null
}
export function plan(t: Table, destination: Table) {
  const p = t.mapping ? structuredClone(t.mapping) : defaults([names(t), names(destination)])
  p.exclude = exclusion(t, current(t))
  return p
}

const line = (v: unknown) => typeof v === 'string' && v.length <= 2048 && !/[\0\r\n]/.test(v)
const label = (v: string) => line(v) && v.trim().length > 0 && v === v.trim()
export function checkDecision(t: Table, d: Decision, targets: Map<string, Table>) {
  shape(d, Object.keys(pending()))
  check(
    scopes.includes(d.scope) &&
      treatments.includes(d.treatment) &&
      Object.values(d).every(line) &&
      Number.isFinite(Date.parse(d.at)),
    'Invalid scope decision.'
  )
  check(!d.target || targets.has(d.target), 'Select an existing destination.')
  if (
    d.scope === 'Out of scope' ||
    d.scope === 'Partial' ||
    ['Replaced', 'Archived', 'Consolidated', 'Split'].includes(d.treatment)
  )
    check(d.reason.trim(), 'Document the reason for this decision.')
  if (d.scope === 'Out of scope')
    check(
      !d.target && ['Archived', 'Replaced', 'Undecided'].includes(d.treatment),
      'Out-of-scope tables cannot have a migration target.'
    )
  if (included(d)) check(d.treatment !== 'Archived', 'Archived tables must be out of scope.')
  if (d.scope === 'Partial')
    check(
      names(t).includes(d.column) && d.equals.length,
      'Partial scope requires an exclusion column and exact value.'
    )
  else check(!d.column && !d.equals, 'Only partial scope can have a record exclusion.')
}

// Validate the whole graph before replacing the live session. Run results and files never enter it.
export function validateInventory(p: Inventory) {
  shape(p, ['format', 'name', 'tables', 'views', ...(p?.lineage !== undefined ? ['lineage'] : [])])
  check(
    p.format === 'row-muster/2' && label(p.name) && Array.isArray(p.tables) && Array.isArray(p.views),
    'Invalid migration project or name.'
  )
  const ids = new Set<string>()
  const targets = new Map<string, Table>()
  for (const t of p.tables) {
    shape(t, [
      'side',
      'name',
      'columns',
      'rows',
      'history',
      'mapping',
      ...(t?.metadata !== undefined ? ['metadata'] : [])
    ])
    check(
      sides.includes(t.side) && label(t.name) && !ids.has(ref(t)),
      'Each table needs a unique name within its side.'
    )
    ids.add(ref(t))
    check(
      Array.isArray(t.columns) &&
        Array.isArray(t.history) &&
        (t.rows === null || (Number.isSafeInteger(t.rows) && t.rows >= 0)),
      'Invalid columns, row estimate or decision history.'
    )
    for (const c of t.columns) {
      shape(c, [
        'name',
        'type',
        'key',
        'constraint',
        'reference',
        ...(c?.quoted !== undefined ? ['quoted'] : [])
      ])
      check(
        [c.name, c.type, c.key, c.constraint, c.reference].every(line) &&
          (c.quoted === undefined || typeof c.quoted === 'boolean'),
        'Invalid column metadata.'
      )
    }
    checkHeaders(names(t))
    if (t.metadata !== undefined) validateMetadata(t.metadata, t.name, names(t))
    if (t.side === 'Destination') {
      check(!t.history.length && !t.mapping, 'Only source tables may have decisions or mappings.')
      targets.set(t.name, t)
    }
  }
  for (const t of p.tables) {
    for (const d of t.history) checkDecision(t, d, targets)
    if (t.mapping !== null) {
      const d = current(t)
      check(executable(d), 'A saved mapping needs one in-scope target.')
      const m = validate(t.mapping, true)
      check(
        same(m.headers, [names(t), names(targets.get(d.target)!)]) && same(m.exclude, exclusion(t, d)),
        'The mapping must agree with the inventory and scope decision.'
      )
    }
  }
  if (p.lineage !== undefined) validateLineage(p.tables, p.lineage)
  const views = new Set<string>()
  for (const view of p.views) {
    shape(view, ['name', 'filter'])
    shape(view.filter, ['search', 'side', 'scope', 'treatment', 'state'])
    const f = view.filter
    check(
      label(view.name) &&
        !views.has(view.name) &&
        line(f.search) &&
        ['', ...sides].includes(f.side) &&
        ['', ...scopes].includes(f.scope) &&
        ['', ...treatments].includes(f.treatment) &&
        ['', ...states].includes(f.state),
      'Invalid saved view.'
    )
    views.add(view.name)
  }
  check(new Blob([JSON.stringify(p, null, 2)]).size <= maxSize, 'Project exceeds 32 MiB.')
  return p
}

export function fromPair(p: Project): Inventory {
  validate(p)
  const tables = sides.map((side, i) => fromHeaders(side, side, p.headers[i]))
  const e = p.exclude
  tables[0].history.push({
    ...pending(),
    scope: e ? 'Partial' : 'In scope',
    treatment: 'Transformed',
    target: 'Destination',
    column: e ? p.headers[0][e.column] : '',
    equals: e?.equals ?? '',
    reason: e?.reason ?? '',
    at: new Date().toISOString()
  })
  tables[0].mapping = p
  return validateInventory({ ...empty(), tables })
}

export function fromHeaders(side: Side, name: string, columns: string[]): Table {
  return {
    name,
    side,
    rows: null,
    history: [],
    mapping: null,
    columns: columns.map((name) => ({ name, type: '', key: '', constraint: '', reference: '' }))
  }
}

export function metrics(tables: Table[], plans?: LineagePlan[]) {
  const sources = tables.filter((t) => t.side === 'Source')
  const scoped = sources.filter((t) => included(current(t)))
  return {
    source: sources.length,
    destination: tables.length - sources.length,
    pending: sources.filter((t) => current(t).scope === 'Pending').length,
    included: scoped.length,
    partial: scoped.filter((t) => current(t).scope === 'Partial').length,
    excluded: sources.filter((t) => current(t).scope === 'Out of scope').length,
    targeted: scoped.filter((t) => current(t).target || lineageFor(t, plans)).length
  }
}

// The anchor is the one side of the relationship. An empty via list requests a link CSV.
export type Endpoint = { table: string; key: string[]; value: string; amount: string }
export type Member = Endpoint & { via: string[]; confirm: boolean; min: number; max: number }
export type LineagePlan = {
  name: string
  kind: 'Split' | 'Merge'
  anchor: Endpoint
  members: Member[]
  tolerance: string
}

export function lineageEndpoints(p: LineagePlan) {
  return [p.anchor, ...p.members].map((field, i) => {
    const side: Side = (i === 0) === (p.kind === 'Split') ? 'Source' : 'Destination'
    return { field, side, id: side + '/' + field.table }
  })
}

export function lineageFor(t: Table, plans: LineagePlan[] = []) {
  return plans.find((p) => lineageEndpoints(p).some((e) => e.id === ref(t)))
}

function validateLineage(tables: Table[], plans: LineagePlan[]) {
  check(Array.isArray(plans), 'Invalid lineage plans.')
  const byId = new Map(tables.map((t) => [ref(t), t]))
  const used = new Set<string>(),
    titles = new Set<string>()
  for (const p of plans) {
    shape(p, ['name', 'kind', 'anchor', 'members', 'tolerance'])
    check(
      label(p.name) &&
        !titles.has(p.name) &&
        ['Split', 'Merge'].includes(p.kind) &&
        Array.isArray(p.members) &&
        p.members.length > 0,
      'Give each lineage plan a unique name, a direction and at least one member table.'
    )
    titles.add(p.name)
    const fields = ['table', 'key', 'value', 'amount']
    shape(p.anchor, fields)
    for (const m of p.members) shape(m, [...fields, 'via', 'confirm', 'min', 'max'])
    check(
      typeof p.tolerance === 'string' &&
        /^[0-9]{1,16}([.][0-9]{1,2})?$/.test(p.tolerance) &&
        (p.anchor.amount || p.tolerance === '0'),
      'Use a nonnegative tolerance with up to two decimal places. Use 0 without a sum.'
    )
    for (const [i, { id, side, field: f }] of lineageEndpoints(p).entries()) {
      const t = byId.get(id)
      check(
        t && label(f.table) && !used.has(id),
        'Choose an existing table only once across lineage plans.'
      )
      used.add(id)
      const columns = names(t)
      const valid = (a: string[]) =>
        Array.isArray(a) && a.every((k) => columns.includes(k)) && new Set(a).size === a.length
      check(valid(f.key) && f.key.length > 0, 'Choose a unique record key for each table.')
      for (const k of ['value', 'amount'] as const)
        check(
          (f[k] === '' || columns.includes(f[k])) && !!f[k] === !!p.anchor[k],
          'Configure the same checks on every table. Select all value fields or none, and all amounts or none.'
        )
      if (i) {
        const m = p.members[i - 1]
        check(
          typeof m.confirm === 'boolean' &&
            valid(m.via) &&
            (!m.via.length ? !m.confirm : m.via.length === p.anchor.key.length),
          'Choose one parent column per anchor key component, in the same order.'
        )
        check(
          Number.isSafeInteger(m.min) &&
            Number.isSafeInteger(m.max) &&
            m.min >= 0 &&
            m.max >= Math.max(1, m.min),
          'Use whole-number link limits with maximum at least 1 and at least the minimum.'
        )
      }
      if (side === 'Source') {
        const d = current(t)
        check(
          included(d) && d.treatment === (p.kind === 'Split' ? 'Split' : 'Consolidated'),
          'Set each participating source to In scope or Partial and select Split or Consolidated under Scope.'
        )
        check(
          !d.target ||
            (p.kind === 'Split'
              ? p.members.some((m) => m.table === d.target)
              : p.anchor.table === d.target),
          'Include the destination assigned under Scope.'
        )
      }
    }
  }
}
