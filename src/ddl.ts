import { check, InputError } from './project'
import { empty, fromHeaders, validateInventory, type Side, type Table } from './inventory'
import { metadata, qualified, type Key } from './metadata'

const scalar = new Set(
  (
    'INT INTEGER SMALLINT BIGINT REAL FLOAT DOUBLE DECIMAL DEC NUMERIC BOOLEAN ' +
    'CHAR CHARACTER VARCHAR CLOB BLOB BINARY VARBINARY DATE TIME TIMESTAMP TEXT UUID SERIAL BIGSERIAL'
  ).split(' ')
)

// Read one token at a time. Neither SQL nor expression text is passed to a database.
export function parseDdl(side: Side, sql: string, dialect: string) {
  check(dialect === 'Db2' || dialect === 'PostgreSQL', 'Choose a DDL dialect before importing SQL.')
  const tables = new Map<string, Table>()
  const locations = new Map<Key, number>()
  let offset = 0,
    start = 0,
    raw = '',
    word = ''
  const token = /\s+|--[^\r\n]*|\/\*|[A-Za-z_][A-Za-z_0-9$]*|\d+(?:\.\d+)?|./y
  function fail(reason: string, position = start): never {
    const lines = sql.slice(0, position).split(/\r\n|\n|\r/)
    throw new InputError(
      dialect + ' DDL · line ' + lines.length + ', column ' + (lines.at(-1)!.length + 1) + '. ' + reason
    )
  }
  function advance() {
    do {
      start = offset
      token.lastIndex = offset
      raw = token.exec(sql)?.[0] ?? ''
      offset += raw.length
      if (raw === '/*') {
        const end = sql.indexOf('*/', offset)
        if (end < 0 || sql.slice(offset, end).includes('/*')) fail('Unclosed or nested block comment.')
        offset = end + 2
        continue
      }
      if (/^\s|^--/.test(raw)) continue
      if (raw === '"' || raw === "'") {
        const quote = raw
        for (;;) {
          const pos = sql.indexOf(quote, offset)
          if (pos < 0) fail('Unclosed quoted identifier or string.')
          offset = pos + 1
          if (sql[offset] !== quote) break
          offset++
        }
        raw = sql.slice(start, offset)
      }
      word = /^[A-Za-z]/.test(raw) ? raw.toUpperCase() : raw
      return
    } while (true)
  }
  function accept(s: string) {
    if (word !== s) return false
    advance()
    return true
  }
  function expect(s: string) {
    if (!accept(s)) fail('Expected ' + s + '. Check the supported DDL subset.')
  }
  function identifier() {
    const spelling = raw
    const quoted = raw.startsWith('"')
    if (!quoted && !/^[A-Za-z_]/.test(raw)) fail('Expected an identifier.')
    const value = quoted
      ? raw.slice(1, -1).replaceAll('""', '"')
      : dialect === 'Db2'
        ? raw.toUpperCase()
        : raw.toLowerCase()
    if (!value.trim() || /[\0\r\n]/.test(value)) fail('Invalid identifier.')
    advance()
    return { value, spelling, quoted }
  }
  function tableName() {
    const first = identifier()
    const object = accept('.') ? identifier() : first
    const schema = object === first ? '' : first.value
    const spelling = (object === first ? '' : first.spelling + '.') + object.spelling
    return { name: qualified(schema, object.value), schema, object: object.value, spelling }
  }
  function fields() {
    expect('(')
    const columns = [identifier().value]
    while (accept(',')) columns.push(identifier().value)
    expect(')')
    return columns
  }
  function key(t: Table, name: string, field?: string) {
    const location = start
    let kind: Key['kind']
    if (accept('PRIMARY')) {
      expect('KEY')
      kind = 'PRIMARY'
    } else if (accept('UNIQUE')) kind = 'UNIQUE'
    else {
      if (field === undefined) {
        expect('FOREIGN')
        expect('KEY')
      }
      kind = 'FOREIGN'
    }
    const columns = field === undefined ? fields() : [field]
    let target = '',
      references: string[] = []
    if (kind === 'FOREIGN') {
      expect('REFERENCES')
      target = tableName().name
      references = fields()
    }
    const group: Key = { kind, name, columns, target, references, evidence: 'declared' }
    locations.set(group, location)
    t.metadata!.keys.push(group)
  }
  function integer() {
    if (!/^\d+$/.test(raw)) fail('Expected an integer type parameter.')
    const value = raw
    advance()
    return value
  }
  function column(t: Table) {
    const { value: name, quoted } = identifier()
    if (!scalar.has(word))
      fail('Unsupported or missing column type. Use a column catalogue for custom types.')
    const typeStart = start
    let type = raw
    const base = word
    advance()
    if ((base === 'DOUBLE' && word === 'PRECISION') || (base === 'CHARACTER' && word === 'VARYING')) {
      type += ' ' + raw
      advance()
    }
    if (accept('(')) {
      type += '(' + integer()
      if (accept(',')) type += ', ' + integer()
      const spelling = sql.slice(typeStart, offset)
      expect(')')
      type += ')'
      // Keep the input spelling when it does not contain comments or line breaks.
      if (!/--|\/\*|[\r\n]/.test(spelling)) type = spelling
    }
    let constraint = '',
      hasDefault = false
    while (raw && word !== ',' && word !== ')') {
      if (word === 'NOT' || word === 'NULL') {
        if (constraint) fail('Repeated nullability clause.')
        constraint = accept('NOT') ? 'NOT NULL' : 'NULL'
        expect('NULL')
      } else if (accept('DEFAULT')) {
        if (hasDefault) fail('Repeated DEFAULT clause.')
        hasDefault = true
        const signed = accept('-') || accept('+')
        if (
          !/^\d/.test(raw) &&
          (signed ||
            (!raw.startsWith("'") &&
              !['NULL', 'TRUE', 'FALSE', 'CURRENT_DATE', 'CURRENT_TIMESTAMP'].includes(word)))
        )
          fail('Only literal defaults and CURRENT_DATE or CURRENT_TIMESTAMP are supported.')
        advance()
        const warning = 'Default values omitted from schema metadata.'
        if (!t.metadata!.warnings.includes(warning)) t.metadata!.warnings.push(warning)
      } else {
        const label = accept('CONSTRAINT') ? identifier().value : ''
        if (!['PRIMARY', 'UNIQUE', 'REFERENCES'].includes(word))
          fail('Unsupported column clause. Use a catalogue for additional constraints.')
        key(t, label, name)
      }
    }
    t.columns.push({ name, quoted, type, key: '', constraint, reference: '' })
    if (t.columns.length > 256) fail('Maximum 256 columns per table.')
  }
  advance()
  while (raw) {
    if (accept(';')) continue
    if (accept('CREATE')) {
      expect('TABLE')
      const { name, ...parts } = tableName()
      if (tables.has(name)) fail('Duplicate table name.')
      const t = fromHeaders(side, name, [])
      t.metadata = { ...metadata(parts.object, 'SQL DDL', dialect), ...parts }
      expect('(')
      do {
        if (accept('CONSTRAINT')) key(t, identifier().value)
        else if (['PRIMARY', 'UNIQUE', 'FOREIGN'].includes(word)) key(t, '')
        else column(t)
      } while (accept(','))
      expect(')')
      tables.set(name, t)
    } else if (accept('ALTER')) {
      expect('TABLE')
      const t = tables.get(tableName().name)
      if (!t) fail('ALTER needs a preceding CREATE TABLE in this file.')
      expect('ADD')
      key(t, accept('CONSTRAINT') ? identifier().value : '')
    } else fail('Only CREATE TABLE and ALTER TABLE … ADD key constraints are supported.')
    if (raw) expect(';')
  }
  check(tables.size, 'No CREATE TABLE statements found.')
  for (const t of tables.values()) {
    const byName = new Map(t.columns.map((c) => [c.name, c]))
    for (const k of t.metadata!.keys)
      for (const name of k.columns) {
        const field = byName.get(name)
        if (!field) fail('Unknown column in key constraint.', locations.get(k))
        const role = k.kind === 'PRIMARY' ? 'PK' : k.kind === 'UNIQUE' ? 'UK' : 'FK'
        if (!field.key.includes(role)) field.key = [field.key, role].filter(Boolean).join(' ')
      }
  }
  return validateInventory({ ...empty(), tables: [...tables.values()] }).tables
}
