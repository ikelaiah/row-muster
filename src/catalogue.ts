import { check, csvLine } from './project'
import { inspectExport } from './data'
import { metadata, qualified } from './metadata'
import { readSchema } from './schema'
import { parseDdl } from './ddl'
import {
  current,
  empty,
  fromHeaders,
  maxSize,
  names,
  ref,
  same,
  validateInventory,
  type Side,
  type Table
} from './inventory'

export const template =
  'schema,table,column,type,key,constraint,reference,rows\r\nSCHOOL,STUDENT,ID,VARCHAR(12),PK,NOT NULL,,10000\r\nSCHOOL,STUDENT,SITE_ID,INTEGER,FK,,SCHOOL.CAMPUS.ID,10000\r\nSCHOOL,CAMPUS,ID,INTEGER,PK,NOT NULL,,8\r\n'

// Catalogue cells are single-line. Data exports are read separately by DuckDB.
function parseCSV(text: string) {
  const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim())
  check(lines.length > 1, 'Include catalogue headers and one row per column.')
  const keys = csvLine(lines[0])
  check(new Set(keys).size === keys.length, 'Duplicate catalogue header.')
  return lines.slice(1).map((line, i) => {
    const values = csvLine(line)
    check(values.length === keys.length, 'Wrong field count on catalogue row ' + (i + 2) + '.')
    return Object.fromEntries(keys.map((k, j) => [k, values[j]]))
  })
}

const aliases = new Map(
  Object.entries({
    tablecatalog: 'catalogue',
    catalogue: 'catalogue',
    colno: 'colno',
    ordinalposition: 'ordinal',
    isnullable: 'nullable',
    nulls: 'nullable',
    keyseq: 'keyseq',
    length: 'length',
    charactermaximumlength: 'length',
    numericprecision: 'precision',
    numericscale: 'scale',
    scale: 'scale',
    tabletype: 'kind',
    schema: 'schema',
    tabschema: 'schema',
    tableschema: 'schema',
    table: 'table',
    tablename: 'table',
    tabname: 'table',
    column: 'column',
    columnname: 'column',
    colname: 'column',
    type: 'type',
    datatype: 'type',
    typename: 'type',
    key: 'key',
    columnkey: 'key',
    constraint: 'constraint',
    reference: 'reference',
    referenceevidence: 'evidence',
    evidence: 'evidence',
    references: 'reference',
    rows: 'rows',
    rowcount: 'rows',
    card: 'rows'
  })
)
function number(value: string, field: string, min = 0) {
  check(
    /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) >= min,
    'Invalid catalogue ' + field + '.'
  )
  return Number(value)
}
function dataType(d: Record<string, string>) {
  const type = d.type ?? ''
  if (
    /^(?:varchar|char|character(?: varying)?|nvarchar|varbinary)$/i.test(type) &&
    d.length &&
    d.length !== '-1'
  )
    return type + '(' + number(d.length, 'length', 1) + ')'
  const precision = d.precision || d.length
  if (/^(?:decimal|numeric)$/i.test(type) && precision)
    return (
      type +
      '(' +
      number(precision, 'precision', 1) +
      (d.scale ? ',' + number(d.scale, 'scale') : '') +
      ')'
    )
  return type
}

export async function catalogue(side: Side, file: File, dialect = '') {
  check(file.size <= maxSize, 'Catalogue exceeds 32 MiB.')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  if (/\.(sql|ddl)$/i.test(file.name)) return parseDdl(side, text, dialect)
  const rows = file.name.toLowerCase().endsWith('.json') ? JSON.parse(text) : parseCSV(text)
  if (!Array.isArray(rows)) return readSchema(side, rows)
  check(rows.length, 'Include at least one catalogue row.')
  const tables = new Map<string, Table>()
  const positions = new Map<string, { db2: boolean; order: number[] }>()
  const primary = new Map<string, Map<number, string>>()
  for (const [i, row] of rows.entries()) {
    check(row && typeof row === 'object' && !Array.isArray(row), 'Invalid catalogue row ' + (i + 1))
    const data: Record<string, string> = {}
    for (const [key, value] of Object.entries(row)) {
      const field = aliases.get(key.trim().toLowerCase().replaceAll('_', ''))
      if (!field) continue
      check(
        !Object.hasOwn(data, field) &&
          (value === null || typeof value === 'string' || typeof value === 'number'),
        'Invalid or repeated catalogue field.'
      )
      data[field] = String(value ?? '').trim()
    }
    check(data.table && data.column, 'Table and column are required on catalogue row ' + (i + 1) + '.')
    const schema = data.schema ?? '',
      catalog = data.catalogue ?? ''
    const name = schema || catalog ? qualified(catalog, schema, data.table) : data.table
    const t = tables.get(name) ?? fromHeaders(side, name, [])
    if (!t.metadata) {
      const keys = Object.keys(row).map((k) => k.trim().toLowerCase().replaceAll('_', ''))
      const db2 = keys.includes('tabname') || keys.includes('colno')
      const standard = keys.includes('tablename') || keys.includes('ordinalposition')
      const origin = db2 ? 'Db2 catalogue' : standard ? 'INFORMATION_SCHEMA' : 'Column catalogue'
      t.metadata = {
        ...metadata(data.table, origin, db2 ? 'Db2' : 'Unspecified'),
        schema,
        catalogue: catalog
      }
      if (data.kind?.toUpperCase() === 'VIEW') t.metadata.kind = 'VIEW'
    }
    check(
      t.metadata.schema === schema &&
        t.metadata.catalogue === catalog &&
        t.metadata.object === data.table,
      'Ambiguous catalogue name ' + name + '.'
    )
    if (data.kind)
      check(
        data.kind.toUpperCase().replace('BASE TABLE', 'TABLE') === t.metadata.kind,
        'Unsupported or inconsistent table type for ' + name + '.'
      )
    check(!(data.colno && data.ordinal), 'Supply only one ordinal field.')
    if (data.colno || data.ordinal) {
      const position = positions.get(name) ?? { db2: !!data.colno, order: [] }
      check(position.db2 === !!data.colno, 'Mixed catalogue ordinal conventions for ' + name + '.')
      position.order.push(
        data.colno ? number(data.colno, 'ordinal') : number(data.ordinal, 'ordinal', 1)
      )
      positions.set(name, position)
    }
    if (data.keyseq) {
      const seq = number(data.keyseq, 'primary key sequence', 1)
      const pk = primary.get(name) ?? new Map<number, string>()
      check(!pk.has(seq), 'Repeated primary key position for ' + name + '.')
      pk.set(seq, data.column)
      primary.set(name, pk)
    }
    const nullable = data.nullable?.toUpperCase()
    check(
      !nullable || ['Y', 'N', 'YES', 'NO'].includes(nullable),
      'Invalid nullability on ' + name + '.'
    )
    if (data.evidence) {
      const evidence = data.evidence.toLowerCase()
      const dot = data.reference?.lastIndexOf('.') ?? -1
      check(
        (evidence === 'declared' || evidence === 'inferred' || evidence === 'confirmed') &&
          dot > 0 &&
          dot < data.reference.length - 1,
        'Use declared, inferred or confirmed reference evidence with table.column on ' + name + '.'
      )
      t.metadata.keys.push({
        kind: 'FOREIGN',
        name: '',
        columns: [data.column],
        target: data.reference.slice(0, dot),
        references: [data.reference.slice(dot + 1)],
        evidence
      })
    }
    if (data.rows && data.rows !== '-1') {
      check(
        /^\d+$/.test(data.rows) && (t.rows === null || t.rows === Number(data.rows)),
        'Inconsistent or invalid estimated row count for ' + name
      )
      t.rows = Number(data.rows)
    }
    t.columns.push({
      name: data.column,
      type: dataType(data),
      key: data.key || (data.keyseq ? 'PK' : ''),
      constraint: [
        data.constraint,
        nullable === 'N' || nullable === 'NO' ? 'NOT NULL' : nullable ? 'NULL' : ''
      ]
        .filter(Boolean)
        .join(' '),
      reference: data.evidence ? '' : (data.reference ?? '')
    })
    tables.set(name, t)
  }
  for (const [name, { order }] of positions) {
    const t = tables.get(name)!
    check(
      order.length === t.columns.length && new Set(order).size === order.length,
      'Missing or duplicate ordinal for ' + name + '.'
    )
    t.columns = t.columns
      .map((c, i) => ({ c, n: order[i] }))
      .sort((a, b) => a.n - b.n)
      .map((item) => item.c)
  }
  for (const [name, pk] of primary) {
    const columns = [...pk].sort(([a], [b]) => a - b).map(([, c]) => c)
    tables
      .get(name)!
      .metadata!.keys.push({
        kind: 'PRIMARY',
        columns,
        name: '',
        target: '',
        references: [],
        evidence: 'declared'
      })
  }
  return validateInventory({ ...empty(), tables: [...tables.values()] }).tables
}

export async function exportsByName(side: Side, files: File[], tables: Table[]) {
  const added: Table[] = []
  const bindings = new Map<string, File>()
  const existing = new Map(tables.map((t) => [ref(t), t]))
  for (const file of files) {
    const { names: columns, rows, types } = await inspectExport(file)
    const t = fromHeaders(side, file.name.replace(/\.(csv|parquet|pq)$/i, ''), columns)
    if (rows !== undefined) t.rows = rows
    if (types) t.columns.forEach((c, i) => (c.type = types[i]))
    const id = ref(t)
    const old = existing.get(id)
    check(!bindings.has(id), 'Duplicate export name in selection.')
    if (old)
      check(
        same(names(old), columns),
        'Headers differ for ' + t.name + '. Check the column names and order.'
      )
    else added.push(t)
    bindings.set(id, file)
  }
  return { added, bindings }
}

export function dependencies(tables: Table[]) {
  const byId = new Map(tables.map((t) => [ref(t), t]))
  const fields = new Map<string, Table>()
  for (const t of tables) for (const c of t.columns) fields.set(ref(t) + '.' + c.name, t)
  const warnings = new Map<Table, string[]>()
  for (const t of tables) {
    const list: string[] = []
    function inspect(column: string, reference: string, target?: Table) {
      if (!target) list.push(column + ' refers to an unknown column ' + reference)
      else if (
        t.side === 'Source' &&
        ['In scope', 'Partial'].includes(current(t).scope) &&
        ['Pending', 'Out of scope'].includes(current(target).scope)
      )
        list.push(column + ' refers to ' + target.name + ' (' + current(target).scope + ')')
    }
    for (const c of t.columns)
      if (c.reference) inspect(c.name, c.reference, fields.get(t.side + '/' + c.reference))
    for (const key of t.metadata?.keys ?? []) {
      if (key.kind !== 'FOREIGN') continue
      const target = byId.get(t.side + '/' + key.target)
      if (key.evidence === 'inferred') {
        list.push('Inferred relationship to ' + key.target + ' needs review.')
        continue
      }
      key.references.forEach((name, i) =>
        inspect(
          key.columns[i],
          key.target + '.' + name,
          target?.columns.some((c) => c.name === name) ? target : undefined
        )
      )
    }
    if (list.length) warnings.set(t, list)
  }
  return warnings
}

export function school() {
  const source =
    'STUDENT GUARDIAN STUDENT_GUARDIAN CAMPUS ENROLMENT INVOICE PAYMENT ATTENDANCE AUDIT_LOG'.split(' ')
  const destination =
    'learners people contacts sites registrations charges receipts attendance_events'.split(' ')
  const tables = [
    ...source.map((n) =>
      fromHeaders(
        'Source',
        n,
        n === 'STUDENT' ? ['STUDENT_NO', 'SURNAME', 'DOB', 'BALANCE'] : ['ID', 'STATUS']
      )
    ),
    ...destination.map((n) =>
      fromHeaders(
        'Destination',
        n,
        n === 'learners' ? ['learner_id', 'family_name', 'birth_date', 'balance'] : ['id', 'status']
      )
    )
  ]
  for (const t of tables) {
    for (const c of t.columns) c.type = 'VARCHAR'
    t.columns[0].key = 'PK'
    t.columns[0].constraint = 'NOT NULL'
  }
  for (const i of [2, 4, 7])
    tables[i].columns.push({
      name: 'STUDENT_NO',
      type: 'VARCHAR',
      key: 'FK',
      constraint: 'NOT NULL',
      reference: 'STUDENT.STUDENT_NO'
    })
  return tables
}
