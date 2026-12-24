import { empty, fromHeaders, pending, ref, type Side, type Inventory, type Member } from './inventory'

export function lineageDemo() {
  const project: Inventory = {
    ...empty(),
    name: 'Wattle District Schools · Invoice migration',
    lineage: []
  }
  const files = new Map<string, File>()
  const add = (side: Side, name: string, header: string, rows: string[]) => {
    const t = fromHeaders(side, name, header.split(','))
    project.tables.push(t)
    files.set(ref(t), new File([[header, ...rows].join('\n') + '\n'], name + '.csv'))
    if (side === 'Source') {
      const split = name === 'Invoices'
      t.history.push({
        ...pending(),
        at: new Date().toISOString(),
        scope: split ? 'Partial' : 'In scope',
        treatment: split ? 'Split' : 'Consolidated',
        target: split ? 'Tuition' : 'Receipts',
        column: split ? 'state' : '',
        equals: split ? 'Archived' : '',
        reason: split
          ? 'Only current invoices become tuition and fee entries.'
          : 'Combine paid items by receipt.'
      })
    }
  }
  add('Source', 'Invoices', 'invoice,student,amount,state', [
    '001,A,110.00,Current',
    '002,B,90.00,Current',
    '003,C,70.00,Current',
    '004,D,25.00,Archived'
  ])
  add('Destination', 'Tuition', 'entry,invoice,student,amount', [
    'T1,001,A,100.00',
    'T2,002,B,80.00',
    'T3,003,C,60.00'
  ])
  add('Destination', 'Fees', 'entry,invoice,student,amount', [
    'F1,001,A,10.00',
    'F2,002,C,10.00',
    'F3,009,C,10.00'
  ])
  add('Source', 'Card', 'entry,receipt,student,amount', [
    'C1,R1,A,40.00',
    'C2,R1,A,50.00',
    'C3,R2,B,30.00'
  ])
  add('Source', 'Cash', 'entry,receipt,student,amount', ['P1,R1,A,10.00', 'P2,R2,B,20.00'])
  add('Destination', 'Receipts', 'receipt,student,amount', ['R1,A,100.00', 'R2,B,50.00'])
  const fields = { value: 'student', amount: 'amount' }
  const member = (table: string, via: string, max = 1): Member => ({
    ...fields,
    table,
    key: ['entry'],
    via: [via],
    confirm: false,
    min: 1,
    max
  })
  project.lineage = [
    {
      kind: 'Split',
      name: 'Invoice → tuition and fees',
      anchor: { table: 'Invoices', key: ['invoice'], ...fields },
      members: [member('Tuition', 'invoice'), member('Fees', 'invoice')],
      tolerance: '0'
    },
    {
      kind: 'Merge',
      name: 'Card and cash → receipts',
      anchor: { table: 'Receipts', key: ['receipt'], ...fields },
      members: [member('Card', 'receipt', 2), member('Cash', 'receipt')],
      tolerance: '0'
    }
  ]
  return { project, files }
}
