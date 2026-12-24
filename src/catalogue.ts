import { check, csvLine } from './project'
import { inspectExport } from './data'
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
    references: 'reference',
    rows: 'rows',
    rowcount: 'rows',
    card: 'rows'
  })
)
export async function catalogue(side: Side, file: File) {
  check(file.size <= maxSize, 'Catalogue exceeds 32 MiB.')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  const rows: unknown[] = file.name.toLowerCase().endsWith('.json') ? JSON.parse(text) : parseCSV(text)
  check(Array.isArray(rows) && rows.length, 'Use a JSON array of catalogue rows or a CSV catalogue.')
  const tables = new Map<string, Table>()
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
    const name = data.schema ? data.schema + '.' + data.table : data.table
    const t = tables.get(name) ?? fromHeaders(side, name, [])
    if (data.rows && data.rows !== '-1') {
      check(
        /^\d+$/.test(data.rows) && (t.rows === null || t.rows === Number(data.rows)),
        'Inconsistent or invalid estimated row count for ' + name
      )
      t.rows = Number(data.rows)
    }
    t.columns.push({
      name: data.column,
      type: data.type ?? '',
      key: data.key ?? '',
      constraint: data.constraint ?? '',
      reference: data.reference ?? ''
    })
    tables.set(name, t)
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
  const fields = new Map<string, Table>()
  for (const t of tables) for (const c of t.columns) fields.set(ref(t) + '.' + c.name, t)
  const warnings = new Map<Table, string[]>()
  for (const t of tables) {
    const list: string[] = []
    for (const c of t.columns)
      if (c.reference) {
        const target = fields.get(t.side + '/' + c.reference)
        if (!target) list.push(c.name + ' refers to an unknown column ' + c.reference)
        else if (
          t.side === 'Source' &&
          ['In scope', 'Partial'].includes(current(t).scope) &&
          ['Pending', 'Out of scope'].includes(current(target).scope)
        )
          list.push(c.name + ' refers to ' + target.name + ' (' + current(target).scope + ')')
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
