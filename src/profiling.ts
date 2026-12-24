import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm'
import { mapped, sourceIndex, type Project } from './project'
import { rawTable, asMoney } from './rules'
import type { Row } from './engine'

export interface FieldProfile {
  side: string
  column: string
  rows: number
  distinct: number
  nulls: number
  empty: number
  shortest: number | null
  longest: number | null
  leadingZeros: number
  suspectEncoding: number
  excessScale: number
  overflow: number
  invalidDates: number
  order: string
  findings: string[]
}
export interface Distribution {
  minimum: string | null
  maximum: string | null
  frequent: Row[]
}

async function columnProfile(
  con: AsyncDuckDBConnection,
  p: Project,
  side: number,
  column: number,
  mapping?: number
) {
  const op = mapping === undefined ? 'Text' : p.fields[mapping].op
  const isDate = ['ISO date', 'DD/MM/YYYY', 'MM/DD/YYYY'].includes(op)
  const format =
    side || op === 'ISO date' || !isDate ? '%Y-%m-%d' : op === 'DD/MM/YYYY' ? '%d/%m/%Y' : '%m/%d/%Y'
  const parsed = "try_strptime(x,'" + format + "')::date"
  const validDate = `case when strftime(${parsed},'${format}')=x and year(${parsed})>0 then ${parsed} end`
  const order = isDate ? 'Date' : op === 'Decimal' || op === 'Integer' ? 'Number' : 'Text'
  const value = isDate
    ? validDate
    : op === 'Decimal'
      ? asMoney('x')
      : op === 'Integer'
        ? "case when regexp_full_match(x,'[+-]?[0-9]+') then try_cast(x as bigint) end"
        : 'x'
  const count = (where: string) => `coalesce(sum(n) filter(${where}),0)::double`
  // One histogram at a time bounds intermediate state to a single column.
  await con.query(
    `create temp table histogram as select c${column} as x,count(*) as n from ${rawTable(p, side)} group by x`
  )
  const metrics = (
    await con.query(`select coalesce(sum(n),0)::double as total,count(x) as kinds,
   ${count('x is null')} as missing,${count("x=''")} as empty_text,
   min(length(x)) as shortest,max(length(x)) as longest,
   min(${value})::varchar as lo,max(${value})::varchar as hi,
   ${count("regexp_full_match(x,'0[0-9]+')")} as zeros,
   ${count("contains(x,'�') or contains(x,'Ã©') or contains(x,'â€™') or contains(x,'ï»¿')")} as encoding_risk,
   ${count("regexp_full_match(x,'-?[0-9]+[.][0-9]{3,}')")} as extra_scale,
   ${count("regexp_full_match(x,'-?[0-9]+([.][0-9]+)?') and try_cast(x as decimal(18,2)) is null")} as overflow_count,
   ${count((isDate ? 'x is not null' : "regexp_full_match(x,'[0-9]{4}-[0-9]{2}-[0-9]{2}')") + ' and (' + validDate + ') is null')} as invalid_dates
   from histogram`)
  ).get(0)!
  const frequent = (
    await con.query('select x,n from histogram where x is not null order by n desc,x limit 5')
  )
    .toArray()
    .map((r) => r.toJSON() as Row)
  await con.query('drop table histogram')
  const profile: FieldProfile = {
    side: side ? 'Destination' : 'Source',
    column: p.headers[side][column],
    rows: metrics.total,
    distinct: metrics.kinds,
    nulls: metrics.missing,
    empty: metrics.empty_text,
    shortest: metrics.shortest,
    longest: metrics.longest,
    leadingZeros: metrics.zeros,
    suspectEncoding: metrics.encoding_risk,
    excessScale: metrics.extra_scale,
    overflow: metrics.overflow_count,
    invalidDates: metrics.invalid_dates,
    order,
    findings: []
  }
  const notes = profile.findings
  if (profile.suspectEncoding) notes.push('Possible encoding damage · ' + profile.suspectEncoding + '.')
  if (profile.invalidDates)
    notes.push('Invalid ' + (isDate ? 'dates' : 'ISO-shaped dates') + ' · ' + profile.invalidDates + '.')
  if (profile.excessScale)
    notes.push('More than two decimal places · ' + profile.excessScale + '. Check rounding.')
  if (profile.overflow) notes.push('Outside decimal(18,2) · ' + profile.overflow + '. Check precision.')
  if (profile.leadingZeros)
    notes.push('Digit strings starting with zero · ' + profile.leadingZeros + '.')
  if (profile.nulls && profile.empty) notes.push('Both null and empty text occur.')
  return { profile, distribution: { minimum: metrics.lo, maximum: metrics.hi, frequent } }
}

export async function analyse(con: AsyncDuckDBConnection, p: Project, progress: (s: string) => void) {
  const advanced: FieldProfile[] = []
  const distributions: Distribution[] = []
  if (p.profiling) {
    const source = new Map<number, FieldProfile>()
    for (const side of [0, 1]) {
      const fields = new Map<number, number>()
      for (const i of mapped(p)) {
        const index = side ? p.fields[i].target : sourceIndex(p, i)
        if (!fields.has(index)) fields.set(index, i)
      }
      for (const column of p.headers[side].keys()) {
        const mapping = fields.get(column)
        if (mapping === undefined && p.profiling === 'mapped') continue
        progress('Profiling ' + (side ? 'destination' : 'source') + ' column ' + (column + 1))
        const { profile, distribution } = await columnProfile(con, p, side, column, mapping)
        if (!side) source.set(column, profile)
        else if (mapping !== undefined) {
          const original = source.get(sourceIndex(p, mapping))!
          if (original.leadingZeros * profile.rows > profile.leadingZeros * original.rows)
            profile.findings.push(
              'Lower share of leading zeros than in ' + original.column + '. Check for lost padding.'
            )
          if (
            original.longest !== null &&
            profile.longest !== null &&
            original.longest > profile.longest
          )
            profile.findings.push('Shorter maximum than ' + original.column + '. Check for truncation.')
        }
        advanced.push(profile)
        distributions.push(distribution)
      }
    }
  }
  return { advanced, distributions }
}
