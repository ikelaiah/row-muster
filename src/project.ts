export type Pair<T> = [T, T]
export const operations = [
  'Text',
  'Trim',
  'DD/MM/YYYY',
  'MM/DD/YYYY',
  'ISO date',
  'Decimal',
  'Code map',
  'Uppercase',
  'Lowercase',
  'Integer',
  'Default',
  'Constant',
  'Join fields',
  'Split field',
  'If equal',
  'UTC timestamp'
] as const
export interface Crosswalk {
  headers: string[]
  source: number[]
  target: number[]
}
export interface Field {
  source?: number
  target: number
  key: boolean
  op: (typeof operations)[number]
  option: string
  nullable: boolean
}
export interface Project {
  format: 'row-muster/1'
  profiling?: 'mapped' | 'all'
  rules?: BusinessRule[]
  crosswalk?: Crosswalk
  headers: Pair<string[]>
  fields: Field[]
  empty: 'distinct' | 'null' | 'text'
  exclude: { column: number; equals: string; reason: string } | null
}

export class InputError extends Error {}
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new InputError(message)
}

export function checkHeaders(names: string[]) {
  check(
    Array.isArray(names) &&
      names.length > 0 &&
      names.length <= 256 &&
      names.every((n) => typeof n === 'string' && n.trim() && !/[\0\r\n]/.test(n)) &&
      new Set(names).size === names.length,
    'Use 1–256 unique, nonblank, single-line column names.'
  )
}

export async function headers(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 65537).arrayBuffer())
  const end = bytes.findIndex((b) => b === 10 || b === 13)
  check(end >= 0 && end <= 65536, 'Include a single header line (up to 64 KiB) and data rows.')
  let line: string
  try {
    line = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, end))
  } catch {
    throw new InputError('The header must be UTF-8.')
  }
  const names = csvLine(line)
  checkHeaders(names)
  return names
}

export function csvLine(line: string) {
  const names: string[] = []
  const input = line + ','
  const cell = /(?:"((?:[^"]|"")*)"|([^",]*)),/y
  while (cell.lastIndex <= line.length) {
    const match = cell.exec(input)
    check(match, 'Check CSV quoting. Headers and catalogue fields must fit on one line.')
    names.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'))
  }
  return names
}

export function defaults(names: Pair<string[]>, school = false): Project {
  return {
    format: 'row-muster/1',
    headers: names,
    empty: 'distinct',
    exclude: null,
    fields: names[0].map((name, i) => ({
      target: school ? i : names[1].indexOf(name),
      key: school && i === 0,
      op: school && i === 2 ? 'DD/MM/YYYY' : school && i === 3 ? 'Decimal' : 'Text',
      option: school && i === 3 ? '0' : '',
      nullable: false
    }))
  }
}

export function codes(value: string): [string, string][] {
  const entries = value.split('\n').map((line) => {
    const split = line.indexOf('=')
    check(split > 0 && split < line.length - 1, 'Enter one code per line, for example A=Active.')
    return [line.slice(0, split), line.slice(split + 1)] as [string, string]
  })
  check(
    entries.length <= 500 && new Set(entries.map(([a]) => a)).size === entries.length,
    'Use up to 500 distinct source codes per field.'
  )
  return entries
}

export function shape(
  value: unknown,
  keys: string[],
  message = 'Unrecognised project structure. Open a Row Muster project, not a run report.'
) {
  check(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((key) => Object.hasOwn(value, key)),
    message
  )
}
function safeText(value: string) {
  return typeof value === 'string' && !value.includes('\0') && value.length <= 32768
}
export function validate(p: Project, draft = false) {
  shape(p, [
    'format',
    'headers',
    'fields',
    'empty',
    'exclude',
    ...(p?.profiling !== undefined ? ['profiling'] : []),
    ...(p?.rules !== undefined ? ['rules'] : []),
    ...(p?.crosswalk !== undefined ? ['crosswalk'] : [])
  ])
  check(
    p.format === 'row-muster/1' &&
      ['distinct', 'null', 'text'].includes(p.empty) &&
      Array.isArray(p.headers) &&
      p.headers.length === 2,
    'Unsupported project format or null policy.'
  )
  p.headers.forEach(checkHeaders)
  check(
    p.profiling === undefined || p.profiling === 'mapped' || p.profiling === 'all',
    'Choose a supported profile scope.'
  )
  if (p.rules !== undefined) {
    check(Array.isArray(p.rules) && p.rules.length <= 50, 'Use up to 50 business rules per comparison.')
    for (const rule of p.rules) validateRule(p, rule)
  }
  check(
    Array.isArray(p.fields) &&
      p.fields.length >= p.headers[0].length &&
      p.fields.length <= p.headers[0].length + p.headers[1].length,
    'Missing source fields.'
  )
  const used = new Set<number>()
  for (const [i, f] of p.fields.entries()) {
    const extra = i >= p.headers[0].length
    shape(f, ['target', 'key', 'op', 'option', 'nullable', ...(extra ? ['source'] : [])])
    if (extra)
      check(
        Number.isInteger(f.source) && f.source! >= 0 && f.source! < p.headers[0].length && !f.key,
        'Invalid additional mapping.'
      )
    check(
      Number.isInteger(f.target) &&
        f.target >= -1 &&
        f.target < p.headers[1].length &&
        typeof f.key === 'boolean' &&
        typeof f.nullable === 'boolean' &&
        operations.includes(f.op) &&
        safeText(f.option),
      'Invalid mapping or unsupported transformation.'
    )
    if (f.target >= 0) {
      check(!used.has(f.target), 'Map each destination field at most once.')
      used.add(f.target)
    }
    check(
      !f.key || (f.target >= 0 && f.op === 'Text' && !f.nullable),
      'Keys must map to required exact text.'
    )
    if (f.op === 'Decimal')
      check(
        /^[0-9]{1,16}([.][0-9]{1,2})?$/.test(f.option),
        'Use a nonnegative decimal tolerance with up to 16 whole digits and two fractional digits.'
      )
    else if (f.op === 'Code map') codes(f.option)
    else if (['Default', 'Constant'].includes(f.op))
      check(f.option.length && !/[\r\n]/.test(f.option), 'Enter a literal value.')
    else if (complex(f.op)) args(p, f)
    else check(f.option === '', 'Unexpected transformation parameter.')
  }
  check(
    draft || p.fields.some((f) => f.key),
    'Select at least one mapped key. Select several for a composite key.'
  )
  if (p.crosswalk !== undefined) {
    const w = p.crosswalk
    shape(w, ['headers', 'source', 'target'])
    checkHeaders(w.headers)
    const n = p.fields.filter((f) => f.key).length
    for (const indexes of [w.source, w.target]) {
      check(
        Array.isArray(indexes) &&
          indexes.length === n &&
          Array.from(indexes).every((i) => Number.isInteger(i) && i >= 0 && i < w.headers.length),
        'Choose both crosswalk columns for each key.'
      )
    }
    check(
      n > 0 && new Set([...w.source, ...w.target]).size === 2 * n,
      'Use different crosswalk columns for every source and destination key.'
    )
  }
  if (p.exclude !== null) {
    shape(p.exclude, ['column', 'equals', 'reason'])
    const { column, equals, reason } = p.exclude
    check(
      Number.isInteger(column) &&
        column >= 0 &&
        column < p.headers[0].length &&
        safeText(equals) &&
        equals.length &&
        !/[\r\n]/.test(equals + reason) &&
        safeText(reason) &&
        reason.trim(),
      'An exclusion requires an exact source value and a documented reason.'
    )
  }
  check(new Blob([JSON.stringify(p, null, 2)]).size <= 2 ** 20, 'Projects must fit within 1 MiB.')
  return p
}

export const sourceIndex = (p: Project, i: number) => p.fields[i].source ?? i
export const sourceName = (p: Project, i: number) => p.headers[0][sourceIndex(p, i)]
export const complex = (op: string) => ['Join fields', 'Split field', 'If equal'].includes(op)
export function args(p: Project, f: Field): string[] {
  let values
  try {
    values = JSON.parse(f.option)
  } catch {
    throw new InputError('Invalid rule settings.')
  }
  check(
    Array.isArray(values) &&
      values.length === (f.op === 'If equal' ? 3 : 2) &&
      values.every((v) => safeText(v) && !/[\r\n]/.test(v)),
    'Invalid rule parameters.'
  )
  const [first, second, third] = values
  if (f.op === 'Split field')
    check(
      first.length && /^[1-9][0-9]{0,3}$/.test(second),
      'Choose a delimiter and a part number starting at 1.'
    )
  else
    check(
      /^(0|[1-9][0-9]*)$/.test(first) && Number(first) < p.headers[0].length,
      'Select the other source field.'
    )
  if (f.op === 'If equal')
    check(second.length && third.length, 'Enter a comparison value and replacement.')
  return values
}
export const version = '0.8.0'
export const mapped = (p: Project) => p.fields.flatMap((f, i) => (f.target < 0 ? [] : [i]))

export const businessKinds = [
  'Required',
  'Allowed values',
  'Unique',
  'Numeric range',
  'Date order',
  'Reference exists',
  'Cardinality',
  'Preserved relationship',
  'Group totals',
  'Exclusion cutoff'
] as const
export type BusinessKind = (typeof businessKinds)[number]
export interface BusinessRule {
  name: string
  kind: BusinessKind
  severity: 'Blocking' | 'Warning'
  side: 0 | 1
  column: number
  when: number
  equals: string
  settings: Record<string, string>
}
export const acrossExports = (kind: BusinessKind) =>
  kind === 'Group totals' || kind === 'Preserved relationship'
export const needsFile = (kind: BusinessKind) => kind === 'Reference exists' || kind === 'Cardinality'
export const settingLabels: Record<BusinessKind, Record<string, string>> = {
  Required: {},
  Unique: {},
  'Allowed values': { allowed: 'Allowed values (CSV)' },
  'Numeric range': { min: 'Minimum', max: 'Maximum' },
  'Date order': { other: 'End date (ISO)' },
  'Reference exists': {
    reference: 'Related key column',
    filter: 'Optional filter header',
    value: 'Filter value'
  },
  Cardinality: {
    reference: 'Related key column',
    filter: 'Optional filter header',
    value: 'Filter value',
    min: 'Minimum links',
    max: 'Maximum links'
  },
  'Preserved relationship': {
    other: 'Source related ID',
    target: 'Destination ID',
    related: 'Destination related ID'
  },
  'Group totals': {
    other: 'Source amount',
    target: 'Destination group',
    related: 'Destination amount',
    tolerance: 'Tolerance'
  },
  'Exclusion cutoff': { cutoff: 'Exclude only before (YYYY-MM-DD)' }
}
function validateRule(p: Project, r: BusinessRule) {
  shape(r, ['name', 'kind', 'severity', 'side', 'column', 'when', 'equals', 'settings'])
  const field = (col: number, side: number) =>
    Number.isInteger(col) && col >= 0 && col < p.headers[side].length
  check(
    safeText(r.name) &&
      r.name.trim() &&
      !/[\r\n]/.test(r.name + r.equals) &&
      businessKinds.includes(r.kind) &&
      ['Blocking', 'Warning'].includes(r.severity) &&
      (r.side === 0 || r.side === 1) &&
      field(r.column, r.side) &&
      safeText(r.equals) &&
      (r.when === -1 ? r.equals === '' : field(r.when, r.side) && r.equals.length > 0),
    'Check the business rule name, type, severity, field and condition.'
  )
  const s = r.settings
  shape(s, Object.keys(settingLabels[r.kind]))
  check(
    Object.values(s).every((v) => safeText(v) && !/[\r\n]/.test(v)),
    'Use single-line rule parameters.'
  )
  const index = (v: string, side: number) => /^(0|[1-9][0-9]*)$/.test(v) && field(Number(v), side)
  if (acrossExports(r.kind) || r.kind === 'Exclusion cutoff')
    check(r.side === 0 && r.when === -1, 'This rule requires the full source scope.')
  if (acrossExports(r.kind))
    check(
      index(s.target, 1) &&
        index(s.related, 1) &&
        s.target !== s.related &&
        index(s.other, 0) &&
        Number(s.other) !== r.column,
      'Select two different fields on each side.'
    )
  if (r.kind === 'Date order')
    check(
      index(s.other, r.side) && Number(s.other) !== r.column,
      'Select different start and end dates.'
    )
  if (r.kind === 'Exclusion cutoff') {
    const d = new Date(s.cutoff + 'T00:00:00Z')
    check(
      p.exclude &&
        /^\d{4}-\d\d-\d\d$/.test(s.cutoff) &&
        d.getUTCFullYear() > 0 &&
        d.toISOString().slice(0, 10) === s.cutoff,
      'Define a source exclusion and a valid ISO cutoff date.'
    )
  }
  if (r.kind === 'Allowed values') {
    const values = csvLine(s.allowed)
    check(
      values.length <= 500 && values.every((v) => v.trim()) && values.length === new Set(values).size,
      'Enter 1–500 distinct nonblank allowed values, separated by commas.'
    )
  }
  const money = /^-?[0-9]{1,16}([.][0-9]{1,2})?$/
  if (r.kind === 'Numeric range') {
    const cents = (v: string) => BigInt(v.split('.')[0] + (v.split('.')[1] ?? '').padEnd(2, '0'))
    check(
      money.test(s.min) && money.test(s.max) && cents(s.min) <= cents(s.max),
      'Enter ordered limits with up to 16 whole digits and two decimal places.'
    )
  }
  if (r.kind === 'Group totals')
    check(
      money.test(s.tolerance) && !s.tolerance.startsWith('-'),
      'Enter a nonnegative tolerance with up to two decimal places.'
    )
  if (needsFile(r.kind))
    check(
      s.reference.trim() && !!s.filter === !!s.value,
      'Specify a related key column. Optional filters require both header and value.'
    )
  if (r.kind === 'Cardinality')
    check(
      [s.min, s.max].every((v) => /^[0-9]{1,9}$/.test(v)) && Number(s.min) <= Number(s.max),
      'Use ordered, nonnegative whole numbers for link counts (up to nine digits).'
    )
}
