export function demo(size: number) {
  const source = ['STUDENT_NO,SURNAME,DOB,BALANCE\n']
  const target = ['learner_id,family_name,birth_date,balance\n']
  for (let start = 1; start <= size; start += 10000) {
    let s = '',
      t = ''
    for (let i = start; i <= Math.min(size, start + 9999); i++) {
      const key = String(i).padStart(7, '0')
      const row = key + ',Family ' + i + ','
      const amount = ',' + (i % 300) + '.05\n'
      s += row + '04/05/2012' + amount
      if (i <= 12) continue
      const date = i >= 25 && i <= 65 ? '2012-04-05' : '2012-05-04'
      t += (row + date + amount).repeat(i <= 24 ? 2 : 1)
    }
    source.push(s)
    target.push(t)
  }
  return [new File(source, 'students.csv'), new File(target, 'learners.csv')] as const
}
