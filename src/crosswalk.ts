import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm'
import type { Project } from './project'
import { keys } from './plan'

export const noTranslation = 'No translation'
export const unsafeLink = 'Ambiguous translation'

// Check the complete relation before using any link. Neither repeated pairs nor
// missing endpoints may multiply a data row or be rescued by equal raw IDs.
export async function checkCrosswalk(con: AsyncDuckDBConnection, p: Project) {
  const w = p.crosswalk!
  const k = keys(p)
  const a = k.map((i) => 'a' + i),
    b = k.map((i) => 'b' + i)
  const columns = w.headers.map((_, i) => "'c" + i + "':'VARCHAR'")
  const aliases = [...w.source, ...w.target].map((j, n) => 'c' + j + ' as ' + [...a, ...b][n])
  const blanks = [...a, ...b].map((x) => '(' + x + ' is null or trim(' + x + ")='')").join(' or ')
  const group = (
    side: string,
    fields: string[]
  ) => `(select ${fields.map((x, j) => 'r' + k[j] + ' as ' + x).join(',')},
    count(*) as copies, bool_and(omitted) as outside_scope from ${side}_base group by ${k.map((i) => 'r' + i).join(',')})`
  await con.query(`create temp table links as
   with raw as (select row_number() over () as ordinal,${aliases.join(',')}
     from read_csv('crosswalk.csv',header=true,auto_detect=false,columns={${columns.join(',')}},
       delim=',',quote='"',escape='"',strict_mode=true,ignore_errors=false)),
   freq as (select *,
     count(*) over(partition by ${a.join(',')}) as forward_count,
     count(*) over(partition by ${b.join(',')}) as reverse_count,
     count(*) over(partition by ${[...a, ...b].join(',')}) as repetitions from raw)
   select ordinal,${[...a, ...b].join(',')},
     (${blanks} or forward_count>1 or reverse_count>1) as ambiguous,
     concat_ws(' · ',
       if(${blanks},'Blank identifier',null),
       if(repetitions>1,'Duplicate pair',null),
       if(forward_count>repetitions,'Conflicting destinations',null),
       if(reverse_count>repetitions,'Reused destination',null),
       if(s.copies is null,'Unknown source',null),
       if(s.outside_scope,'Excluded source',null),
       if(t.copies is null,'Unknown destination',null)) as issue
   from freq left join ${group('src', a)} s using (${a.join(',')})
     left join ${group('dst', b)} t using (${b.join(',')})`)
  const ids = k.map((i) => 'r' + i)
  for (const side of ['src', 'dst']) {
    const src = side === 'src'
    const fields = src ? a : b
    const on = fields.map((name, j) => 'd.' + ids[j] + '=m.' + name).join(' and ')
    // Only a unique link can expose a translated tuple. A separate lane
    // prevents a failed translation joining a real destination of the same name.
    const lookup = [
      ...fields,
      'bool_or(ambiguous) as blocked',
      ...(src ? b.map((x) => 'min(' + x + ') as ' + x) : [])
    ]
    const projection = src
      ? [
          'd.* exclude (' + ids.join(',') + ')',
          ...k.flatMap((i, n) => [
            'd.r' + i + ' as original' + i,
            `if(m.blocked=false,m.b${i},d.r${i}) as r${i}`
          ])
        ]
      : ['d.*']
    await con.query(`create temp view ${side} as select ${projection.join(',')},
     ${src ? 'if(m.blocked=false,0,1)' : 'if(m.blocked,2,0)'} as lane,
     case when m.blocked then '${unsafeLink}' ${src ? "when m.blocked is null then '" + noTranslation + "'" : ''} else '' end as link_error
     from ${side}_base d left join (select ${lookup.join(',')} from links group by ${fields.join(',')}) m on ${on}`)
  }
  const row = (
    await con.query("select count(*) as total,count(*) filter(issue<>'') as problems from links")
  ).get(0)!
  return { rows: Number(row.total), problems: Number(row.problems) }
}

export function linkRows(p: Project) {
  const k = keys(p)
  return `select ordinal,${k.map((i) => 'a' + i + ',b' + i).join(',')},issue from links where issue<>'' order by ordinal`
}
