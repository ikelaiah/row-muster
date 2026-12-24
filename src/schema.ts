import { check, shape as checkShape, version } from './project'
import {
  empty,
  fromHeaders,
  maxSize,
  validateInventory,
  type Table,
  type Side,
  type Column
} from './inventory'
import { metadata, type Metadata } from './metadata'

const format = 'row-muster/schema/1'
type SchemaObject = Metadata & Pick<Table, 'name' | 'rows'>
type SchemaColumn = Column & { table: string; normalisedType: string; quoted: boolean }
type Document = {
  format: string
  producer: { name: string; version: string }
  objects: SchemaObject[]
  columns: SchemaColumn[]
}

function shape(value: unknown, fields: string[]) {
  checkShape(value, fields, 'Unexpected or missing fields in the schema document.')
}

function normaliseType(type: string) {
  return type
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/, /g, ',')
    .toUpperCase()
    .replace(/^CHARACTER VARYING\b/, 'VARCHAR')
    .replace(/^INT\b/, 'INTEGER')
    .replace(/^NUMERIC\b/, 'DECIMAL')
}

// Keep the objects/columns projection readable by SQL Cartographer. Export no session or scope state.
export function schemaDocument(tables: Table[], side: Side): Document {
  const objects: SchemaObject[] = []
  const columns: SchemaColumn[] = []
  const selected = tables
    .filter((t) => t.side === side)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  check(selected.length, 'Add objects on the selected side before exporting a schema.')
  for (const t of selected) {
    const m = t.metadata ?? metadata(t.name, 'Inventory')
    objects.push({ name: t.name, rows: t.rows, ...m })
    for (const c of t.columns)
      columns.push({
        table: t.name,
        ...c,
        quoted: c.quoted ?? false,
        normalisedType: normaliseType(c.type)
      })
  }
  const doc = { format, producer: { name: 'Row Muster', version }, objects, columns }
  check(new Blob([JSON.stringify(doc, null, 2)]).size <= maxSize, 'Schema exceeds 32 MiB.')
  return doc
}

// Unversioned catalogues accept the table/view subset only. Reject extra data rather than losing it silently.
function subset(value: unknown, allowed: string[]) {
  check(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).every((k) => allowed.includes(k)),
    'Unexpected field in SQL Cartographer catalogue.'
  )
}

export function readSchema(side: Side, doc: Document) {
  check(doc && typeof doc === 'object', 'Choose a schema document or an array of column rows.')
  const native = Object.hasOwn(doc, 'format')
  if (native) {
    check(doc.format === format, 'Unsupported schema format or version. Use row-muster/schema/1.')
    shape(doc, ['format', 'producer', 'objects', 'columns'])
    shape(doc.producer, ['name', 'version'])
    check(
      Object.values(doc.producer).every(
        (v) => typeof v === 'string' && v.trim() && v.length <= 200 && !/[\r\n\0]/.test(v)
      ),
      'Invalid schema producer.'
    )
  } else subset(doc, ['objects', 'columns'])
  check(
    Array.isArray(doc.objects) && doc.objects.length && Array.isArray(doc.columns),
    'Include objects and columns in catalogue JSON.'
  )
  const tables = new Map<string, Table>()
  for (const o of doc.objects) {
    if (native) shape(o, ['name', 'rows', ...Object.keys(metadata('', ''))])
    else subset(o, ['name', 'kind', 'synonyms'])
    check(typeof o.name === 'string' && !tables.has(o.name), 'Each schema object needs a unique name.')
    const t = fromHeaders(side, o.name, [])
    if (native) {
      const { name, rows, ...m } = o
      t.metadata = m
      t.rows = rows
    } else {
      const kind = String(o.kind ?? 'TABLE').toUpperCase()
      check(
        kind === 'TABLE' || kind === 'VIEW',
        'Only TABLE and VIEW objects with columns can be imported.'
      )
      t.metadata = {
        ...metadata(o.name, 'SQL Cartographer'),
        kind,
        synonyms: typeof o.synonyms === 'string' ? [o.synonyms] : (o.synonyms ?? [])
      }
    }
    tables.set(o.name, t)
  }
  for (const c of doc.columns) {
    if (native)
      shape(c, ['table', 'name', 'type', 'key', 'constraint', 'reference', 'quoted', 'normalisedType'])
    else subset(c, ['table', 'name', 'kind'])
    const t = tables.get(c.table)
    check(t, 'Column refers to an unknown schema object.')
    if (native) {
      const { table, normalisedType, ...column } = c
      check(
        typeof column.type === 'string' &&
          column.type.length <= 2048 &&
          normalisedType === normaliseType(column.type),
        'Invalid normalised data type.'
      )
      t.columns.push(column)
    } else {
      const kind = (c as { kind?: string }).kind
      check(!kind || ['OTHER', 'COLUMN'].includes(kind), 'Unsupported SQL Cartographer column kind.')
      t.columns.push({ name: c.name, type: '', key: '', constraint: '', reference: '' })
    }
  }
  return validateInventory({ ...empty(), tables: [...tables.values()] }).tables
}
