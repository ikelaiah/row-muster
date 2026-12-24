import assert from 'node:assert/strict'
import { runnerImport } from 'vite'

const {
  module: { catalogue, dependencies }
} = await runnerImport('./src/catalogue.ts')
const read = (data, name = 'catalogue.json', side = 'Source', dialect) =>
  catalogue(side, new File([typeof data === 'string' ? data : JSON.stringify(data)], name), dialect)
const db2 = await read(
  'TABSCHEMA,TABNAME,COLNAME,TYPENAME,COLNO,NULLS,LENGTH,SCALE,KEYSEQ,CARD\n' +
    'ACAD,BILL,TOTAL,DECIMAL,1,Y,12,2,,40\nACAD,BILL,ID,VARCHAR,0,N,10,0,1,40',
  'columns.csv'
)
assert.deepEqual(
  db2[0].columns.map((c) => c.name),
  ['ID', 'TOTAL']
)
assert.equal(db2[0].columns[1].type, 'DECIMAL(12,2)')
assert.equal(db2[0].columns[0].constraint, 'NOT NULL')
assert.equal(db2[0].columns[0].key, 'PK')
assert.equal(db2[0].rows, 40)
assert.equal(db2[0].metadata.dialect, 'Db2')
const sql = await read([
  {
    table_catalog: 'school',
    table_schema: 'public',
    table_name: 'student',
    column_name: 'born',
    data_type: 'date',
    ordinal_position: 2,
    is_nullable: 'YES'
  },
  {
    table_catalog: 'school',
    table_schema: 'public',
    table_name: 'student',
    column_name: 'id',
    data_type: 'character varying',
    character_maximum_length: 15,
    ordinal_position: 1,
    is_nullable: 'NO'
  }
])
assert.equal(sql[0].name, 'school.public.student')
assert.equal(sql[0].columns[0].type, 'character varying(15)')
assert.equal(sql[0].columns[0].constraint, 'NOT NULL')
await assert.rejects(read('table,column,ordinal_position\nT,A,1\nT,B,1', 'bad.csv'), /ordinal/i)
await assert.rejects(read('table,column,colno\nT,A,0\nT,B,', 'bad.csv'), /ordinal/i)
await assert.rejects(read('table,column,nulls\nT,A,maybe', 'bad.csv'), /nullability/i)
console.log('Db2 and information schema catalogues passed')

const {
  module: { schemaDocument }
} = await runnerImport('./src/schema.ts')
const objects = [
  { name: 'A.Site', kind: 'TABLE', synonyms: ['Locations'] },
  { name: 'A.Learners', kind: 'VIEW' }
]
const columns = [
  { table: 'A.Site', name: 'id' },
  { table: 'A.Learners', name: 'site' }
]
const cart = await read({ objects, columns })
assert.equal(cart[1].metadata.kind, 'VIEW')
const data = schemaDocument([...cart, ...db2, ...sql], 'Source')
assert.equal(data.format, 'row-muster/schema/1')
assert.deepEqual(
  data.objects.map((o) => o.name),
  ['A.Learners', 'A.Site', 'ACAD.BILL', 'school.public.student']
)
assert.equal(data.columns[4].normalisedType, 'VARCHAR(15)')
assert.equal(data.objects[1].synonyms[0], 'Locations')
assert.equal(data.objects[0].history, undefined)
assert.equal(data.columns[0].table, 'A.Learners')
assert.deepEqual(schemaDocument(await read(data, 'schema.json', 'Destination'), 'Destination'), data)
const guessed = {
  kind: 'FOREIGN',
  name: '',
  columns: ['site'],
  target: 'A.Site',
  references: ['id'],
  evidence: 'inferred'
}
data.objects[0].keys.push(guessed)
const tables = await read(data)
assert.match(dependencies(tables).get(tables[0]).join(' '), /inferred/i)
assert.deepEqual(schemaDocument(tables, 'Source'), data)
await assert.rejects(read({ ...data, format: 'row-muster/schema/2' }), /version|unsupported/i)
await assert.rejects(read({ ...data, history: [] }), /structure|unexpected/i)
await assert.rejects(read({ objects, columns: columns.slice(1) }), /column/i)
await assert.rejects(read({ objects, columns: [...columns, { table: 'X', name: 'id' }] }), /unknown/i)
await assert.rejects(read({ ...data, columns: [...data.columns, data.columns[0]] }), /unique/i)
guessed.columns = ['absent']
await assert.rejects(read(data), /key/i)
console.log('Portable schemas and SQL Cartographer JSON passed')

const ddl = (s, dialect = 'Db2') => read(s, 'school.sql', 'Source', dialect)
const script = `-- Fictional school
CREATE TABLE school.campus (site INT NOT NULL, region CHAR(2),PRIMARY KEY(region,site));
CREATE TABLE school."Students" (
 "Student ID" integer PRIMARY KEY, code VARCHAR(20) CONSTRAINT uq_code UNIQUE,
 site INT, region CHAR(2), balance decimal(10, 2) DEFAULT 0.00,
 note VARCHAR(80) DEFAULT 'private; ''example'' -- text'
);
ALTER TABLE school."Students" ADD CONSTRAINT fk_site FOREIGN KEY (region,site)
 REFERENCES school.campus(region,site);`
const [sites, students] = await ddl(script)
assert.equal(students.name, 'SCHOOL.Students')
assert.equal(students.metadata.spelling, 'school."Students"')
assert.equal(students.columns[0].name, 'Student ID')
assert.equal(students.columns[0].quoted, true)
assert.equal(students.columns[0].key, 'PK')
assert.equal(students.columns[4].type, 'decimal(10, 2)')
assert.equal(students.metadata.keys[1].name, 'UQ_CODE')
assert.deepEqual(students.metadata.keys[2].references, ['REGION', 'SITE'])
assert.equal(students.metadata.keys[2].target, sites.name)
assert.ok(students.metadata.warnings.length)
assert.doesNotMatch(JSON.stringify(students), /private/)
assert.equal(dependencies([sites, students]).size, 0)
assert.match(dependencies([students]).get(students).join(' '), /unknown column/)
const [pg] = await ddl(
  '/*DDL*/ CREATE TABLE App."Foo.Bar" ("A""B" BIGINT PRIMARY KEY, ParentId INT REFERENCES App.Parent (Id), active boolean DEFAULT true)',
  'PostgreSQL'
)
assert.equal(pg.name, 'app."Foo.Bar"')
assert.equal(pg.columns[0].name, 'A"B')
assert.equal(pg.metadata.keys[1].target, 'app.parent')
assert.equal(pg.columns[1].name, 'parentid')
assert.deepEqual((await read(schemaDocument([pg], 'Source')))[0], pg)
await assert.rejects(read(script, 'db.ddl'), /dialect/i)
for (const bad of [
  'DROP TABLE t',
  'CREATE VIEW v AS SELECT 1',
  'CREATE TABLE t (id INT, )',
  'CREATE TABLE t (id int check(id>1))',
  'CREATE TABLE t (id int DEFAULT random())',
  '/* unfinished',
  'CREATE TABLE t (id VARCHAR(1)',
  'INSERT INTO X VALUES(1)',
  'ALTER TABLE x ADD COLUMN a INT',
  'CREATE TABLE t ("unclosed int)'
]) {
  await assert.rejects(ddl('CREATE TABLE ok (x INT);\n' + bad), /line 2, column \d+/i)
}
await assert.rejects(ddl('CREATE TABLE t (id int, PRIMARY KEY(missing))'), /key/i)
await assert.rejects(ddl('CREATE TABLE t (id INT, ID int)'), /unique/i)
console.log('Selected DDL, quoted names, grouped keys and safe diagnostics passed')

const uncertain = await read(
  'schema,table,column,reference,reference_evidence\nACAD,LEARNER,SITE,ACAD.CAMPUS.ID,inferred',
  'join.csv'
)
assert.equal(uncertain[0].columns[0].reference, '')
assert.equal(uncertain[0].metadata.keys[0].evidence, 'inferred')
assert.equal(uncertain[0].metadata.keys[0].target, 'ACAD.CAMPUS')
assert.match(dependencies(uncertain).get(uncertain[0]).join(' '), /inferred/i)
await assert.rejects(
  read('table,column,reference,reference_evidence\nT,C,Site.id,unknown', 'bad.csv'),
  /evidence/i
)
await assert.rejects(read('table,column,colno,ordinal_position\nT,C,0,\nT,D,,2', 'bad.csv'), /ordinal/i)
await assert.rejects(ddl('CREATE TABLE t(id INT);\nALTER TABLE t ADD PRIMARY KEY(unknown)'), /line 2/i)
await assert.rejects(ddl('CREATE TABLE t (ID INT DEFAULT 2 DEFAULT 3)'), /default/i)
const large = ['TABSCHEMA,TABNAME,COLNAME,TYPENAME,COLNO,NULLS']
for (let t = 0; t < 800; t++)
  for (let c = 24; c >= 0; c--) large.push('DISTRICT,T' + t + ',C' + c + ',INTEGER,' + c + ',N')
const csv = large.join('\n')
const start = performance.now()
const estate = await read(csv, 'district.csv')
assert.equal(estate.length, 800)
assert.equal(estate[799].columns[0].name, 'C0')
console.log('800 tables, 20,000 columns imported in ' + Math.round(performance.now() - start) + ' ms')
const exported = schemaDocument(estate, 'Source')
assert.equal(exported.columns.length, 20000)
assert.deepEqual(schemaDocument(await read(exported), 'Source'), exported)
console.log('Large schema round trip and inferred catalogue references passed')
const compact = await ddl('CREATE TABLE PRICE (TOTAL DECIMAL(8,2))')
assert.equal(compact[0].columns[0].type, 'DECIMAL(8,2)')
await assert.rejects(read({ ...exported, producer: { name: 'Unknown' } }), /schema document/i)
