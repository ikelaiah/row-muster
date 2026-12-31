import { defaults, type BusinessRule } from './project'
import { empty, names, pending, ref, type Side, type Table } from './inventory'

// Invented extracts, not vendor schema definitions. Link and enrolment exports
// have already been projected onto shared legacy IDs by the migration team.
export function sisDemo(round: number) {
  const project = empty()
  project.name = 'Edumate → Veracross · Fictional school'
  const files = new Map<string, File>()
  function table(side: Side, name: string, header: string, rows: string) {
    const t: Table = {
      side, name, rows: null, history: [], mapping: null,
      columns: header.split(',').map(name => ({ name, type: '', key: '', constraint: '', reference: '' }))
    }
    project.tables.push(t)
    files.set(ref(t), new File([header + '\n' + rows + '\n'], name + '.csv', { type: 'text/csv' }))
    return t
  }
  function pair(source: string, target: string, from: string, to: string, rows: string, moved = rows) {
    const t = table('Source', source, from, rows)
    const dest = table('Destination', target, to, moved)
    t.history.push({
      ...pending(), target, at: '2026-01-01T00:00:00.000Z', scope: 'In scope', treatment: 'Transformed'
    })
    const mapping = defaults([names(t), names(dest)])
    mapping.fields.forEach((f, i) => { f.target = i; f.key = i === 0 })
    t.mapping = mapping
    return { table: t, mapping }
  }
  const student = pair('STUDENT', 'learners', 'student_no,surname,dob', 'person_id,family_name,birth_date',
    'S01,Park,04/05/2012\nS02,Reed,15/08/2011',
    'V11,Park,' + (round === 1 ? '2012-04-05' : '2012-05-04') + '\nV12,Reed,2011-08-15')
  student.mapping.fields[2].op = 'DD/MM/YYYY'
  student.mapping.crosswalk = { headers: ['old_id', 'new_id'], source: [0], target: [1] }
  const walk = new File(['old_id,new_id\nS01,V11\nS02,V12\n'], 'student-ids.csv')
  pair('GUARDIAN', 'contacts', 'guardian_id,surname', 'legacy_id,family_name', 'G01,Park\nG02,Reed')
  const links = pair('STUDENT_GUARDIAN', 'relationships', 'link_id,student_no,guardian_id',
    'link,legacy_student,legacy_guardian', 'L1,S01,G01\nL2,S02,G02',
    'L1,S01,G01\nL2,S02,' + (round === 1 ? 'G01' : 'G02'))
  const rule: BusinessRule = {
    name: 'Guardian links', kind: 'Preserved relationship', severity: 'Blocking',
    side: 0, column: 1, when: -1, equals: '', settings: { other: '2', target: '1', related: '2' }
  }
  links.mapping.rules = [rule]
  const enrol = pair('ENROLMENT', 'registrations', 'student_no,year,grade', 'legacy_id,year,grade',
    'S01,2026,8\nS02,2026,9', round === 2 ? 'S01,2026,8' : undefined)
  enrol.mapping.fields[1].key = true
  const fees = pair('BALANCE', 'accounts', 'invoice,family,amount', 'invoice,household,balance',
    'I1,H1,120.00\nI2,H2,90.00', 'I1,H1,120.00\nI2,H2,' + (round === 1 ? '89.99' : '90.00'))
  Object.assign(fees.mapping.fields[2], { op: 'Decimal', option: '0' })
  fees.mapping.rules = [{
    ...rule, name: 'Family balances', kind: 'Group totals', settings: { ...rule.settings, tolerance: '0' }
  }]
  return { project, files, student: student.table, walk }
}
