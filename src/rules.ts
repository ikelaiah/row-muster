import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm'
import { acrossExports, csvLine, needsFile, type BusinessRule, type Project } from './project'
import type { Row } from './engine'
import { keys } from './plan'

export function explain(p: Project, r: BusinessRule) {
  const s = r.settings,
    names = p.headers[r.side]
  const field = names[r.column],
    other = names[Number(s.other)]
  const target = p.headers[1][Number(s.target)],
    related = p.headers[1][Number(s.related)]
  const condition = r.when < 0 ? '' : ' when ' + names[r.when] + ' equals ' + JSON.stringify(r.equals)
  const reference =
    s.reference + (s.filter ? ' where ' + s.filter + ' equals ' + JSON.stringify(s.value) : '')
  const expectation = {
    Required: 'must contain a value',
    Unique: 'must be nonblank and occur exactly once',
    'Allowed values': 'must be one of ' + s.allowed,
    'Numeric range':
      'must be between ' + s.min + ' and ' + s.max + ' inclusive, with at most two decimal places',
    'Date order': 'must be on or before ' + other + ' (both ISO dates)',
    'Reference exists': 'must match at least one related ' + reference,
    Cardinality: 'must match ' + s.min + ' to ' + s.max + ' rows by ' + reference,
    'Exclusion cutoff': 'must be before ' + s.cutoff + ' on every excluded record',
    'Group totals':
      'must have the same total of ' +
      other +
      ' as destination ' +
      target +
      ' has of ' +
      related +
      ' within ±' +
      s.tolerance,
    'Preserved relationship':
      'and ' + other + ' must occur together as often as destination ' + target + ' and ' + related
  }
  return (
    (r.side ? 'Destination' : 'Source') + ' · ' + field + ' ' + expectation[r.kind] + condition + '.'
  )
}

export const rawTable = (p: Project, side: number) =>
  (side ? 'dst' : 'src') + (p.crosswalk ? '_base' : '')
export const asMoney = (x: string) =>
  `case when regexp_full_match(${x},'-?[0-9]+([.][0-9]{1,2})?') then try_cast(${x} as decimal(18,2)) end`
const date = (x: string) =>
  `case when regexp_full_match(${x},'[0-9]{4}-[0-9]{2}-[0-9]{2}') and left(${x},4)<>'0000' then try_cast(${x} as date) end`
const present = (x: string) => `(${x} is not null and trim(${x})<>'')`

// Compare the union of groups. Missing sides and invalid amounts cannot count as zero.
function groupCheck(p: Project, r: BusinessRule, history = false) {
  const s = r.settings,
    totals = r.kind === 'Group totals'
  function groups(side: number) {
    const id = 'c' + (side ? s.target : r.column),
      x = 'c' + (side ? s.related : s.other)
    const amount = asMoney(x)
    return `select ${id} as k,${totals ? 'case when count(' + amount + ')=count(*) then sum(' + amount + ') end' : 'count(*)'} as n
    ${totals ? '' : ',' + x + ' as partner'} from ${rawTable(p, side)} where not omitted group by k${totals ? '' : ',partner'}`
  }
  const valid = totals ? 'abs(a.n-b.n)<=cast(? as decimal(18,2))' : present('partner') + ' and a.n=b.n'
  return `with a as (${groups(0)}), b as (${groups(1)})
   select null,k,concat(${totals ? "''" : "coalesce(partner,'(null)'),' · '"},'source ',coalesce(a.n::varchar,'missing or invalid'),', destination ',coalesce(b.n::varchar,'missing or invalid')),
   ${present('k')} and ${valid}${history ? ' as ok,k as id0' + (totals ? '' : ',partner as id1') : ''}
   from a full join b using(k${totals ? '' : ',partner'})`
}

export interface Reference {
  headers: string[]
  input: number
}
function rowCheck(p: Project, r: BusinessRule, i: number, ref?: Reference) {
  const s = r.settings,
    x = 'c' + r.column
  let ok = present(x),
    detail = 'null',
    join = ''
  const args: string[] = []
  switch (r.kind) {
    case 'Required':
      break
    case 'Unique':
      detail = "'Occurrences · ' || count(*) over(partition by " + x + ')::varchar'
      ok += ' and count(*) over(partition by ' + x + ')=1'
      break
    case 'Allowed values':
      args.push(...csvLine(s.allowed))
      ok += ' and ' + x + ' in (' + args.map(() => '?').join(',') + ')'
      break
    case 'Numeric range':
      ok = asMoney(x) + ' between cast(? as decimal(18,2)) and cast(? as decimal(18,2))'
      args.push(s.min, s.max)
      break
    case 'Date order':
      detail = 'c' + s.other
      ok = date(x) + ' <= ' + date(detail)
      break
    case 'Exclusion cutoff':
      ok = date(x) + ' < cast(? as date)'
      args.push(s.cutoff)
      break
    case 'Cardinality':
    case 'Reference exists': {
      const names = ref!.headers
      const cols = names.map((_, j) => "'c" + j + "':'VARCHAR'")
      const filter = s.filter ? ' where c' + names.indexOf(s.filter) + '=?' : ''
      if (s.filter) args.push(s.value)
      join = `left join (select c${names.indexOf(s.reference)} as link_key,count(*) as links from
    read_csv('reference${i}.csv',header=true,auto_detect=false,columns={${cols.join(',')}},delim=',',quote='"',escape='"',strict_mode=true,ignore_errors=false)
    ${filter} group by link_key) refs on link_key=${x}`
      detail = "'Related rows · ' || coalesce(links,0)::varchar"
      ok +=
        ' and coalesce(links,0) ' +
        (r.kind === 'Cardinality' ? 'between ' + Number(s.min) + ' and ' + Number(s.max) : '>=1')
      break
    }
  }
  const scope = ruleScope(r, args)
  return {
    sql: `select ordinal,${x},${detail},${ok} from ${rawTable(p, r.side)} ${join} where ${scope}`,
    args
  }
}

function ruleScope(r: BusinessRule, args: string[]) {
  let scope = r.kind === 'Exclusion cutoff' ? 'omitted' : 'not omitted'
  if (r.when >= 0) {
    scope += ' and c' + r.when + '=?'
    args.push(r.equals)
  }
  return scope
}

// Ordinals locate rows only within this run. Return business keys for comparison across runs.
export async function* ruleEvidence(con: AsyncDuckDBConnection, p: Project, i: number) {
  const r = p.rules![i]
  const args: string[] = []
  let sql: string
  if (acrossExports(r.kind)) {
    if (r.kind === 'Group totals') args.push(r.settings.tolerance)
    sql = `with results(ordinal,observed,detail,ok,id0${r.kind === 'Group totals' ? '' : ',id1'})
      as (${groupCheck(p, r, true)}) select * from results`
  } else {
    const ids = keys(p).map((key, j) => 'r' + key + ' as id' + j)
    sql = `select ${ids.join(',')},rule_id is null as ok,observed,detail
      from ${rawTable(p, r.side)} left join (select * from violations where rule_id=${i}) using(ordinal)
      where ${ruleScope(r, args)}`
  }
  const statement = await con.prepare(sql)
  try {
    const reader = await statement.send(...args)
    for await (const batch of reader) for (const row of batch) yield row.toJSON() as Row
  } finally {
    await statement.close()
  }
}
export interface RuleResult {
  name: string
  expectation: string
  severity: BusinessRule['severity']
  unit: string
  applicable: number | null
  failed: number | null
  status: 'Passed' | 'Failed' | 'Warning' | 'No applicable records' | 'Bind related CSV'
  referenceInput?: number
}
export async function evaluate(
  con: AsyncDuckDBConnection,
  p: Project,
  refs: Map<number, Reference>,
  progress: (s: string) => void
) {
  const results: RuleResult[] = []
  if (!p.rules?.length) return results
  await con.query(
    'create temp table violations(rule_id integer,ordinal bigint,observed varchar,detail varchar)'
  )
  await con.query(
    'create temp table evaluated(ordinal bigint,observed varchar,detail varchar,ok boolean)'
  )
  for (const [i, r] of p.rules.entries()) {
    progress('Checking rule ' + (i + 1) + ' of ' + p.rules.length)
    const ref = refs.get(i)
    const base = {
      name: r.name,
      expectation: explain(p, r),
      severity: r.severity,
      unit:
        r.kind === 'Group totals' ? 'groups' : r.kind === 'Preserved relationship' ? 'pairs' : 'rows',
      referenceInput: ref?.input
    }
    if (needsFile(r.kind) && !ref) {
      results.push({ ...base, applicable: null, failed: null, status: 'Bind related CSV' })
      continue
    }
    const { sql, args } = acrossExports(r.kind)
      ? { sql: groupCheck(p, r), args: r.kind === 'Group totals' ? [r.settings.tolerance] : [] }
      : rowCheck(p, r, i, ref)
    const statement = await con.prepare('insert into evaluated ' + sql)
    try {
      await statement.query(...args)
    } finally {
      await statement.close()
    }
    const row = (
      await con.query('select count(*) as total,count(*) filter(ok is not true) as bad from evaluated')
    ).get(0)!
    const applicable = Number(row.total),
      failed = Number(row.bad)
    if (failed)
      await con.query(
        'insert into violations select ' +
          i +
          ',ordinal,observed,detail from evaluated where ok is not true'
      )
    await con.query('delete from evaluated')
    results.push({
      ...base,
      applicable,
      failed,
      status: !applicable
        ? 'No applicable records'
        : !failed
          ? 'Passed'
          : r.severity === 'Blocking'
            ? 'Failed'
            : 'Warning'
    })
  }
  await con.query('drop table evaluated')
  return results
}
export async function* failures(con: AsyncDuckDBConnection) {
  const reader = await con.send('select * from violations order by rule_id,ordinal,observed,detail')
  for await (const batch of reader) for (const row of batch) yield row.toJSON() as Row
}
