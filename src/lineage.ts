import { DuckDBDataProtocol, type AsyncDuckDBConnection } from '@duckdb/duckdb-wasm'
import { connect, database, fingerprint, limit, query, type Row } from './engine'
import {
  current,
  lineageEndpoints,
  names,
  ref,
  same,
  validateInventory,
  type Inventory,
  type LineagePlan,
  type Member
} from './inventory'
import { check, headers, version } from './project'
import { asMoney } from './rules'

export type LineageRun = Awaited<ReturnType<typeof reconcileLineage>>
export function linkHeaders(plan: LineagePlan, member: Member) {
  return [
    ...plan.anchor.key.map((_, i) => 'anchor_' + (i + 1)),
    ...member.key.map((_, i) => 'member_' + (i + 1))
  ]
}

// A quoted CSV tuple is injective even for commas, quotes and embedded newlines.
// Invalid tuples stay null so a missing identifier can never establish a link.
function tuple(cols: string[]) {
  const blank = cols.map((c) => '(' + c + ' is null or trim(' + c + ")='')").join(' or ')
  const key = cols.map((c) => `'"' || replace(${c},'"','""') || '"'`).join(" || ',' || ")
  return 'case when not (' + blank + ') then ' + key + ' end'
}

function csv(id: string, columns: string[]) {
  const fields = columns.map((_, i) => "'c" + i + "':'VARCHAR'")
  return `read_csv('${id}.csv',header=true,auto_detect=false,columns={${fields.join(',')}},
 delim=',',quote='"',escape='"',strict_mode=true,ignore_errors=false,allow_quoted_nulls=false)`
}

async function resolveLinks(con: AsyncDuckDBConnection) {
  // Aggregate both directions before joining to ensure a repeated edge never multiplies a record.
  await con.query(`create temp table identities as
  select part,rid,count(*) as copies,bool_or(omitted) as excluded, min(parent) as recorded_parent, bool_or(confirm_link) as confirm_link from raw group by part,rid`)
  await con.query(`create temp table audited as
 with edges as (select *, count(*) over(partition by part,rid) as uses,
 count(*) over(partition by part,rid,parent) as repeats from links)
 select e.*,concat_ws(' · ',
 if(e.rid is null or e.parent is null,'Blank link key',null),
 if(repeats>1,'Repeated link',null),
 if(uses>repeats,'Conflicting parents',null),
 if(a.copies is null,'Unknown anchor',null),
 if(m.copies is null,'Unknown member',null),
 if(a.copies>1 or m.copies>1,'Duplicate record key',null),
 if(m.confirm_link and m.recorded_parent is distinct from e.parent,'Parent differs from link CSV',null),
 if(a.excluded or m.excluded,'Excluded record linked',null)) as problem
 from edges e left join identities a on a.part=0 and a.rid=e.parent
 left join identities m on m.part=e.part and m.rid=e.rid`)
  await con.query(`create temp table records as
 with pointers as (select part,rid,if(count(*)=1,min(parent),null) as parent,
 bool_or(problem<>'') as broken from audited group by part,rid)
 select r.* exclude(parent),if(r.external_link,p.parent,r.parent) as parent,
 case when r.rid is null then 'Blank record key'
 when i.copies>1 then 'Duplicate record key'
 when p.broken then 'Invalid link CSV evidence'
 when (r.external_link or r.confirm_link) and p.parent is null and not r.omitted then 'Missing link CSV evidence'
 when not r.external_link and r.parent is null and not r.omitted then 'Blank parent key'
 else '' end as problem
 from raw r left join identities i using(part,rid) left join pointers p using(part,rid)`)
}

async function verifyGroups(con: AsyncDuckDBConnection, p: LineagePlan) {
  const split = p.kind === 'Split'
  const sum = !!p.anchor.amount,
    compare = !!p.anchor.value
  const counts = p.members.map((m, i) => {
    const n = `count(*) filter(part=${i + 1} and not omitted)`
    return (
      `case when ${n}<${m.min} then 'Below minimum' when ${n}>${m.max} then 'Above maximum' end` +
      ` || ' · table ${i + 1} (' || ${n}::varchar || ' expected ${m.min}–${m.max})'`
    )
  })
  await con.query(`create temp table grouped as
 with amounts as (select *,${sum ? asMoney('amount') : 'null::decimal(18,2)'} as money from records)
 select parent,count(*) filter(part=0) as anchors,
 count(*) filter(part>0 and not omitted) as members,
 bool_or(part=0 and omitted) as outside,
 bool_or(problem<>'') as broken,
 concat_ws(' / ',${counts.join(',')}) as cardinality_issue,
 ${compare ? "count(*) filter(not omitted and (attr is null or trim(attr)=''))>0 or min(attr) filter(not omitted)<>max(attr) filter(not omitted)" : 'false'} as different,
 count(*) filter(not omitted and money is null)>0 as invalid_money,
 sum(money) filter(part=0 and not omitted) as expected,
 sum(money) filter(part>0 and not omitted) as actual
 from amounts where parent is not null group by parent`)
  const noAnchor = split ? 'Unexpected' : 'Missing',
    noMember = split ? 'Missing' : 'Unexpected'
  const mismatch = sum ? 'abs(expected-actual)>cast(? as decimal(18,2))' : 'false'
  await query(
    con,
    `create temp table verdicts as
 with checks as (select g.*, ${mismatch} as unequal,
 b.parent is not null as bad_link from grouped g left join
 (select distinct parent from audited where problem<>'') b using(parent))
 select parent,expected::varchar as anchor_total,actual::varchar as member_total,
 case when broken or anchors>1 or bad_link then 'Unresolved'
 when anchors=0 then '${noAnchor}'
 when outside and members>0 then 'Excluded present'
 when outside then 'Excluded'
 when members=0 then '${noMember}'
 when cardinality_issue<>'' then 'Cardinality'
 when ${sum} and invalid_money then 'Unresolved'
 when different or unequal then 'Mismatched'
 else '${sum || compare ? 'Verified' : 'Pending verification'}' end as status,
 concat_ws(' · ',
 if(broken or anchors>1 or bad_link,'Ambiguous or invalid evidence',null),
 if(anchors=0,'No anchor record',null),
 if(outside and members>0,'Excluded source has destination records',null),
 if(members=0 and not outside,'No member records',null),
 if(not outside and anchors=1,nullif(cardinality_issue,''),null),
 if(different,'Values differ or are blank',null),
 if(${sum} and invalid_money,'Invalid decimal amount',null),
 if(unequal and not invalid_money,'Totals differ beyond tolerance',null)) as reason
 from checks`,
    sum ? [p.tolerance] : []
  )
  await con.query(`create temp table evidence as
 select r.part,r.ordinal,r.rid,r.parent,r.attr,r.amount,v.anchor_total,v.member_total,
 case when r.problem<>'' then 'Unresolved'
 when r.omitted and r.part>0 then 'Excluded'
 else coalesce(v.status,'Unresolved') end as status,
 case when r.problem<>'' then r.problem
 when r.omitted and r.part>0 then 'Source exclusion'
 else v.reason end as reason
 from records r left join verdicts v using(parent)`)
}

const issue = "status not in ('Verified','Excluded','Pending verification')"
export const evidenceColumns = [
  'part',
  'ordinal',
  'rid',
  'parent',
  'attr',
  'amount',
  'anchor_total',
  'member_total',
  'status',
  'reason'
]
function investigator(con: AsyncDuckDBConnection) {
  const base = `select *,false as link from evidence union all
 select part,ordinal,rid,parent,null,null,null,null,if(problem='','Linked','Invalid link'),problem,true from audited`
  const order = ' order by parent,link,part,ordinal'
  return {
    async page(filter: string, search: string, offset: number, parent?: string) {
      const conditions: string[] = [],
        args: string[] = []
      if (parent !== undefined) {
        conditions.push('parent=?')
        args.push(parent)
      } else {
        if (filter === 'Exceptions') conditions.push('(' + issue + " and status<>'Linked')")
        else if (filter === 'Links') conditions.push('link')
        else if (filter) {
          conditions.push('status=?')
          args.push(filter)
        }
        if (search) {
          conditions.push('(contains(rid,?) or contains(parent,?))')
          args.push(search, search)
        }
      }
      return query(
        con,
        'select * from (' +
          base +
          ') e ' +
          (conditions.length ? 'where ' + conditions.join(' and ') : '') +
          order +
          ' limit ' +
          (limit + 1) +
          ' offset ' +
          offset,
        args
      )
    },
    async *rows() {
      const reader = await con.send('select * from (' + base + ') e' + order)
      for await (const batch of reader) for (const row of batch) yield row.toJSON() as Row
    }
  }
}

export async function reconcileLineage(
  inventory: Inventory,
  index: number,
  files: ReadonlyMap<string, File>,
  manifests: ReadonlyMap<string, File>,
  signal: AbortSignal,
  progress: (text: string) => void
) {
  const model = validateInventory(inventory)
  const p = model.lineage![index]
  const tables = new Map(model.tables.map((t) => [ref(t), t]))
  const endpoints = lineageEndpoints(p)
  for (const [i, { id }] of endpoints.entries()) {
    check(files.has(id), 'Bind the CSV for ' + id + ' before running.')
    if (i) {
      const m = p.members[i - 1]
      check(
        (m.via.length && !m.confirm) || manifests.has(id),
        'Bind the link CSV for ' + id + ' before running.'
      )
    }
  }
  check(crypto.subtle, 'Use HTTPS or localhost for file fingerprinting.')
  signal.throwIfAborted()
  const db = database()
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', close)
    void db.terminate()
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    const con = await connect(db)
    const inputs: ({ name: string; columns: string[] } & Awaited<ReturnType<typeof fingerprint>>)[] = []
    async function bind(id: string, name: string, expected: string[], file?: File) {
      check(file, 'Bind the CSV for ' + name + ' before running.')
      check(same(await headers(file), expected), 'Check the CSV headers and order for ' + name + '.')
      inputs.push({ name, columns: expected, ...(await fingerprint(file, signal)) })
      signal.throwIfAborted()
      await db.registerFileHandle(id + '.csv', file, DuckDBDataProtocol.BROWSER_FILEREADER, true)
      return csv(id, expected)
    }
    await con.query(`create temp table raw(part integer, ordinal bigint, rid varchar, parent varchar,
 omitted boolean,attr varchar,amount varchar,external_link boolean,confirm_link boolean)`)
    await con.query('create temp table links(part integer,ordinal bigint,rid varchar,parent varchar)')
    const decisions = []
    for (const [part, { id, field: f, side }] of endpoints.entries()) {
      progress('Reading table ' + (part + 1) + ' of ' + endpoints.length)
      const table = tables.get(id)!
      const d = current(table)
      if (side === 'Source') decisions.push({ table: f.table, decision: d })
      const cols = names(table)
      const input = await bind('data' + part, id, cols, files.get(id))
      const col = (name: string) => (name ? 'c' + cols.indexOf(name) : 'null')
      const member = p.members[part - 1]
      const via = part ? member.via : f.key
      const excluded = d.scope === 'Partial'
      await query(
        con,
        `insert into raw select ${part},row_number() over(),${tuple(f.key.map(col))},
 ${via.length ? tuple(via.map(col)) : 'null'},${excluded ? 'coalesce(' + col(d.column) + '=?,false)' : 'false'},
 ${col(f.value)},${col(f.amount)},${!via.length},${member?.confirm ?? false} from ${input}`,
        excluded ? [d.equals] : []
      )
      if (!via.length || member?.confirm) {
        const headings = linkHeaders(p, member)
        const links = await bind('links' + part, 'Links for ' + id, headings, manifests.get(id))
        const columns = headings.map((_, j) => 'c' + j)
        const n = p.anchor.key.length
        await con.query(
          `insert into links select ${part},row_number() over(),${tuple(columns.slice(n))},${tuple(columns.slice(0, n))} from ${links}`
        )
      }
    }
    progress('Checking identities and link evidence')
    await resolveLinks(con)
    progress('Reconciling lineage groups')
    await verifyGroups(con, p)
    const tally = await query(
      con,
      'select part,status,count(*) as n from evidence group by part,status order by part,status'
    )
    const counts = await query(con, 'select part,count(*) as n from raw group by part')
    const ledger = endpoints.map(({ field, side }, i) => {
      const rows = tally.filter((t) => t.part === i)
      const total = Number(counts.find((t) => t.part === i)?.n ?? 0)
      check(
        total === rows.reduce((n, r) => n + Number(r.n), 0),
        'Record accounting failed. Results withheld.'
      )
      return {
        side,
        table: field.table,
        total,
        counts: Object.fromEntries(rows.map((r) => [String(r.status), Number(r.n)])) as Record<
          string,
          number
        >
      }
    })
    await con.query(
      'drop table links;drop table identities;drop table raw;drop table records;drop table grouped;drop table verdicts'
    )
    const [audit] = await query(
      con,
      "select count(*) as links,count(*) filter(problem<>'') as invalid from audited"
    )
    const [summary] = await query(
      con,
      `select count(*) filter(${issue}) as failures,count(*) filter(status='Verified') as verified,count(*) filter(status='Pending verification') as pending from evidence`
    )
    const state =
      summary.failures || audit.invalid
        ? 'Exceptions'
        : summary.pending || !summary.verified || ledger.some((l) => !l.total)
          ? 'Incomplete'
          : 'Matched'
    const report = {
      version,
      engine: await db.getVersion(),
      time: new Date().toISOString(),
      inventory: model.name,
      plan: structuredClone(p),
      decisions,
      inputs,
      ledger,
      audit,
      summary,
      state
    }
    return { report, ...investigator(con), close }
  } catch (error) {
    close()
    throw error
  }
}
