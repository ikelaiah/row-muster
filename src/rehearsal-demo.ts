import { defaults } from './project'
import { capture } from './capture'
import { reconcile } from './engine'
import type { HistoryBook } from './history'

/** Exercise the same reconciliation and evidence capture as user-supplied exports. */
export async function rehearsals(progress: (step: string) => void, signal: AbortSignal) {
  const book: HistoryBook = { series: 'Wattle District Schools · Students', runs: [], decisions: [] }
  const columns = ['student', 'campus', 'status']
  const p = defaults([columns, columns])
  p.fields[0].key = true
  p.exclude = { column: 2, equals: 'Archived', reason: 'Archived students stay in the legacy system.' }
  p.rules = [
    {
      name: 'Valid enrolment',
      kind: 'Reference exists',
      column: 0,
      side: 1,
      severity: 'Blocking',
      when: 2,
      equals: 'Active',
      settings: { reference: 'student', filter: '', value: '' }
    }
  ]
  const file = (rows: string[]) =>
    new File([[columns.join(','), ...rows].join('\n') + '\n'], 'students.csv')
  const source = file([
    '001,East,Active',
    '002,East,Active',
    '003,West,Active',
    '004,West,Active',
    '005,East,Archived'
  ])
  for (let i = 1; i <= 4; i++) {
    progress('Running school rehearsal ' + i + ' of 4…')
    const rows = ['001,East,Active', '002,East,Active', '003,West,Active', '004,West,Active']
    if (i <= 2) {
      rows[0] = '001,West,Active'
      rows[1] = i === 1 ? '002,West,Active' : '002,North,Active'
      rows.splice(i === 1 ? 2 : 3, 1)
    }
    const refs = new Map<number, File>()
    if (i !== 3)
      refs.set(0, new File(['student\n001\n003\n004\n' + (i === 4 ? '002\n' : '')], 'enrolments.csv'))
    const run = await reconcile([source, file(rows)], p, signal, () => {}, undefined, refs)
    try {
      book.runs.push(await capture(run, 'Rehearsal 0' + i, book.runs))
    } finally {
      run.close()
    }
  }
  return book
}
