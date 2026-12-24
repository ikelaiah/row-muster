import { check, shape } from './project'

export type Key = {
  kind: 'PRIMARY' | 'UNIQUE' | 'FOREIGN'
  name: string
  columns: string[]
  target: string
  references: string[]
  evidence: 'declared' | 'inferred' | 'confirmed'
}
export type Metadata = {
  kind: 'TABLE' | 'VIEW'
  origin: string
  dialect: string
  catalogue: string
  schema: string
  object: string
  spelling: string
  synonyms: string[]
  warnings: string[]
  keys: Key[]
}

export function metadata(object: string, origin: string, dialect = 'Unspecified'): Metadata {
  return {
    kind: 'TABLE',
    origin,
    dialect,
    catalogue: '',
    schema: '',
    object,
    spelling: '',
    synonyms: [],
    warnings: [],
    keys: []
  }
}

// Preserve boundaries when one part of a qualified name contains a literal dot.
export function qualified(...parts: string[]) {
  return parts
    .filter(Boolean)
    .map((s) => (/[."]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s))
    .join('.')
}

const line = (s: unknown) => typeof s === 'string' && s.length <= 2048 && !/[\0\r\n]/.test(s)
const label = (s: string) => line(s) && !!s.trim()
function list(items: string[]) {
  return Array.isArray(items) && items.every(label) && new Set(items).size === items.length
}

export function validateMetadata(m: Metadata, name: string, columns: string[]) {
  shape(m, Object.keys(metadata('', '')))
  check(
    ['TABLE', 'VIEW'].includes(m.kind) &&
      label(m.origin) &&
      label(m.dialect) &&
      label(m.object) &&
      [m.catalogue, m.schema, m.spelling].every(line) &&
      list(m.synonyms) &&
      list(m.warnings) &&
      Array.isArray(m.keys),
    'Invalid schema metadata for ' + name + '.'
  )
  check(
    (!m.catalogue && !m.schema && name === m.object) ||
      qualified(m.catalogue, m.schema, m.object) === name,
    'Qualified name disagrees with schema metadata for ' + name + '.'
  )
  const names = new Set<string>()
  const fields = new Set(columns)
  let primary = false
  for (const key of m.keys) {
    shape(key, ['kind', 'name', 'columns', 'target', 'references', 'evidence'])
    check(
      line(key.name) &&
        (!key.name || !names.has(key.name)) &&
        ['PRIMARY', 'UNIQUE', 'FOREIGN'].includes(key.kind) &&
        list(key.columns) &&
        key.columns.length &&
        key.columns.every((c) => fields.has(c)) &&
        list(key.references),
      'Invalid key name or columns on ' + name + '.'
    )
    names.add(key.name)
    if (key.kind === 'FOREIGN') {
      check(
        label(key.target) &&
          key.references.length === key.columns.length &&
          ['declared', 'inferred', 'confirmed'].includes(key.evidence),
        'Invalid relationship on ' + name + '.'
      )
    } else {
      check(
        key.target === '' && !key.references.length && key.evidence === 'declared',
        'Invalid key on ' + name + '.'
      )
      if (key.kind === 'PRIMARY') {
        check(!primary, 'Multiple primary keys on ' + name + '.')
        primary = true
      }
    }
  }
}
