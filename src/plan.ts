import { acrossExports, args, sourceIndex, mapped, type Project } from './project'

export type Side = 'src' | 'dst'
export const keys = (p: Project) => mapped(p).filter((i) => p.fields[i].key)
export const values = (p: Project) => mapped(p).filter((i) => !p.fields[i].key)
const dateFormats = { 'DD/MM/YYYY': '%d/%m/%Y', 'MM/DD/YYYY': '%m/%d/%Y', 'ISO date': '%Y-%m-%d' }

// Only retain raw columns needed by opt-in profiles and checks.
function rawColumns(p: Project, src: boolean) {
  const indexes = new Set<number>()
  if (p.profiling === 'all') return p.headers[src ? 0 : 1].map((_, i) => 'c' + i)
  if (p.profiling === 'mapped')
    for (const i of mapped(p)) indexes.add(src ? sourceIndex(p, i) : p.fields[i].target)
  for (const rule of p.rules ?? []) {
    if (rule.side === (src ? 0 : 1)) {
      indexes.add(rule.column)
      if (rule.when >= 0) indexes.add(rule.when)
      if (rule.settings.other !== undefined) indexes.add(Number(rule.settings.other))
    }
    if (!src && acrossExports(rule.kind)) {
      indexes.add(Number(rule.settings.target))
      indexes.add(Number(rule.settings.related))
    }
  }
  return [...indexes].map((i) => 'c' + i)
}

// All identifiers are positional. User data enters through prepared statements.
export function stage(p: Project, side: Side, input: string, preview = false, rescan = false) {
  const src = side === 'src'
  const selects = ['ordinal']
  // Give each raw column one physical slot. A view restores the logical names
  // used by rules, evidence, repeated mappings and identity transformations.
  const physical = new Map<string, string>()
  const aliases: string[] = []
  function project(expression: string, name: string) {
    const existing = physical.get(expression)
    if (existing && !rescan) aliases.push(existing + ' as ' + name)
    else {
      physical.set(expression, name)
      selects.push(expression + ' as ' + name)
    }
  }
  if (!preview) for (const column of rawColumns(p, src)) project(column, column)
  const joins: string[] = []
  if (src && p.exclude)
    selects.push(`coalesce(c${p.exclude.column}=(select val from omission),false) as omitted`)
  else selects.push('false as omitted')
  for (const i of mapped(p)) {
    const f = p.fields[i]
    const x = 'c' + (src ? sourceIndex(p, i) : f.target)
    project(x, 'r' + i)
    let expr = x
    if (f.op === 'Trim' && src) expr = 'trim(' + x + ')'
    if (src) {
      const param = 'param' + i
      if (['Constant', 'Default', 'Join fields', 'Split field', 'If equal'].includes(f.op))
        joins.push('cross join ' + param)
      if (f.op === 'Uppercase') expr = 'upper(' + x + ')'
      if (f.op === 'Lowercase') expr = 'lower(' + x + ')'
      if (f.op === 'Default') expr = 'coalesce(' + x + ',' + param + '.value1)'
      if (f.op === 'Constant') expr = param + '.value1'
      if (f.op === 'Join fields' || f.op === 'If equal') {
        const other = 'c' + Number(args(p, f)[0])
        project(other, 'other' + i)
        expr =
          f.op === 'Join fields'
            ? x + ' || ' + param + '.value1 || ' + other
            : 'if(' + other + '=' + param + '.value1,' + param + '.value2,' + x + ')'
      }
      if (f.op === 'Split field')
        expr = 'string_split(' + x + ',' + param + '.value1)[' + Number(args(p, f)[1]) + ']'
      if (f.op === 'Integer')
        expr = `case when regexp_full_match(${x},'[+-]?[0-9]+') then try_cast(${x} as bigint)::varchar end`
      if (f.op === 'UTC timestamp')
        expr = `case when regexp_full_match(${x},'[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](Z|[+-]((0[0-9]|1[0-3]):[0-5][0-9]|14:00))') then strftime(try_cast(${x} as timestamptz)::timestamp,'%Y-%m-%dT%H:%M:%SZ') end`
    }
    if (f.op === 'Decimal') {
      expr = `case when regexp_full_match(${x},'-?[0-9]+([.][0-9]{1,2})?') then try_cast(${x} as decimal(18,2))::varchar end`
    }
    if (Object.hasOwn(dateFormats, f.op)) {
      const format = src ? dateFormats[f.op as keyof typeof dateFormats] : '%Y-%m-%d'
      const date = `try_strptime(${x},'${format}')::date`
      expr = `case when strftime(${date},'${format}')=${x} and year(${date})>0 then strftime(${date},'%Y-%m-%d') end`
    }
    if (src && f.op === 'Code map') {
      joins.push(`left join codes${i} lookup${i} on lookup${i}.code=${x}`)
      expr = 'lookup' + i + '.translated'
    }
    project(expr, 'v' + i)
  }
  const name = side + (p.crosswalk ? '_base' : '')
  const storage = aliases.length ? name + '_data' : name
  const sql = `create temp ${rescan ? 'view' : 'table'} ${storage} as select ${selects.join(',')} from
    (select row_number() over () as ordinal,* from ${input} ${preview ? 'limit 5' : ''}) raw ${joins.join(' ')}`
  return aliases.length
    ? sql + `; create temp view ${name} as select *,${aliases.join(',')} from ${storage}`
    : sql
}

export function invalid(p: Project, i: number) {
  if (p.fields[i].key) return `(r${i} is null or trim(r${i})='')`
  return p.fields[i].nullable ? `(r${i} is not null and v${i} is null)` : `(v${i} is null or v${i}='')`
}

export function profile(p: Project, side: Side) {
  const cols = mapped(p).flatMap((i) => [
    `count(*) filter(r${i} is null) as n${i}`,
    `count(*) filter(r${i}='') as e${i}`,
    `count(*) filter(${invalid(p, i)}) as b${i}`
  ])
  return 'select count(*) as total,' + cols.join(',') + ' from ' + side + (p.crosswalk ? '_base' : '')
}

function groups(p: Project, side: Side, batch: number, batches: number) {
  const ids = keys(p).map((i) => 'r' + i)
  if (p.crosswalk) ids.push('lane')
  const cols = [
    ...ids,
    'count(*) as copies',
    'count(*) filter(omitted) as skipped',
    'bool_or(' +
      mapped(p)
        .map((i) => invalid(p, i))
        .join(' or ') +
      ') as bad'
  ]
  if (p.crosswalk) {
    cols.push('min(link_error) as failure')
    if (side === 'src') for (const i of keys(p)) cols.push('min(original' + i + ') as original' + i)
  }
  for (const i of values(p)) {
    cols.push(`min(r${i}) as r${i}`)
    if (p.fields[i].op !== 'Text') cols.push(`min(v${i}) as v${i}`)
    if (side === 'dst')
      cols.push(`(min(r${i}) is distinct from max(r${i}) or
      count(r${i}) between 1 and count(*)-1) as conflict${i}`)
  }
  // Hashes route whole key groups. Only exact, typed comparisons establish a match.
  const where = batches === 1 ? '' : `where hash(${ids.join(',')}) % ${batches} = ${batch}`
  return `select ${cols.join(',')} from ${side} ${where} group by ${ids.join(',')}`
}

function differs(p: Project, i: number) {
  const value = (p.fields[i].op === 'Text' ? 'r' : 'v') + i
  const a = 's.' + value
  const b = 't.' + value
  const distinct = `(${a} is distinct from ${b})`
  if (p.fields[i].op !== 'Decimal') return distinct
  return `(${distinct} and coalesce(abs(${a}::decimal(20,2)-${b}::decimal(20,2)) >
      tolerance${i}.tol,true))`
}

export function ledger(p: Project, batch: number, batches: number) {
  const ids = keys(p).map((i) => 'r' + i)
  const fields = values(p)
  const projections = fields.flatMap((i) => [
    `s.r${i} as a${i}`,
    ...(p.fields[i].op === 'Text' ? [] : [`s.v${i} as e${i}`]),
    `t.r${i} as b${i}`,
    `${differs(p, i)} as diff${i}`
  ])
  if (p.crosswalk) {
    ids.push('lane')
    for (const i of keys(p)) projections.push('s.original' + i + ' as original' + i)
  }
  const conflict = fields.map((i) => 't.conflict' + i).join(' or ') || 'false'
  const changes = fields.map((i) => 'diff' + i).join(' or ') || 'false'
  // Aggregates are only evidence for unambiguous pairs. Never pick a candidate by row order.
  return `create temp table part as with
    s as (${groups(p, 'src', batch, batches)}), t as (${groups(p, 'dst', batch, batches)})
    select ${[...ids, ...projections].join(',')},
      coalesce(s.skipped,0) as ec,coalesce(s.copies,0)-ec as sc,coalesce(t.copies,0) as tc,
      case
        when sc=0 and ec>0 then if(tc>0,'Excluded present','Excluded')
        ${p.crosswalk ? 'when lane<>0 then coalesce(s.failure,t.failure)' : ''}
        when s.copies>1 then 'Source duplicate'
        when ${conflict} then 'Conflicting copies'
        when s.bad or t.bad then 'Invalid input'
        when sc=0 then 'Unexpected'
        when tc=0 then 'Missing'
        when ${changes} then 'Mismatch'
        else 'Matched' end as status
    from s full outer join t using (${ids.join(',')})
    ${fields
      .filter((i) => p.fields[i].op === 'Decimal')
      .map((i) => 'cross join tolerance' + i)
      .join(' ')}`
}
