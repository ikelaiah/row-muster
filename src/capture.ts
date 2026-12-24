import { identity, type Row, type Run } from './engine'
import type { LineageRun } from './lineage'
import { keys, values } from './plan'
import { acrossExports, check, sourceName } from './project'
import {
  comparable,
  digest,
  findingId,
  identified,
  lastSeen,
  maxHistory,
  type Assessment,
  type Finding,
  type Snapshot
} from './history'

export type CompletedRun = Run | LineageRun

export function subject(run: CompletedRun) {
  const r = run.report
  if ('plan' in r) return JSON.stringify(['Lineage', r.inventory, r.plan.name])
  return r.inventory
    ? JSON.stringify(['Pair', r.inventory.name, r.inventory.source, r.inventory.decision.target])
    : 'Quick compare'
}

// Object insertion order in imported projects does not change the meaning of a check.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)])
    )
  return value
}

type Key = Finding['key']
function collector(snapshot: Snapshot, runs: Snapshot[]) {
  const prior = lastSeen(runs, runs.length - 1)
  const watched = new Map<string, string[]>()
  const trackedChecks = new Set<string>()
  let evidenceLength = 0
  for (const [id, { finding: f }] of prior) {
    if (!identified(f)) continue
    trackedChecks.add(f.check)
    const key = JSON.stringify([f.check, f.key])
    const ids = watched.get(key) ?? []
    ids.push(id)
    watched.set(key, ids)
  }
  const findings = new Map<string, Finding>()
  const tested = new Set<string>(),
    excluded = new Set<string>(),
    blocked = new Set<string>()
  return {
    async channel(name: string, config: unknown, status: string, complete = true) {
      const assessment: Assessment = {
        name,
        signature: await digest(canonical(config)),
        status,
        complete
      }
      snapshot.checks.push(assessment)
      const track = trackedChecks.has(name)
      return {
        track,
        mark(key: Key, state: 'pass' | 'excluded' | 'blocked') {
          if (!track) return
          const ids = watched.get(JSON.stringify([name, key]))
          if (!ids) return
          for (const id of ids) {
            if (state === 'excluded') excluded.add(id)
            else if (state === 'blocked') blocked.add(id)
            else if (comparable(prior.get(id)!.check, assessment)) tested.add(id)
          }
        },
        fail(key: Key, category: string, details: unknown) {
          const f: Finding = { check: name, key, category, evidence: [] }
          const id = findingId(f)
          if (!findings.has(id)) {
            findings.set(id, f)
            evidenceLength += id.length
          }
          const value = JSON.stringify(details)
          // Stop oversized streams early. Check exact UTF-8 size before replacing the book.
          evidenceLength += value.length
          check(evidenceLength <= maxHistory, 'Finding evidence exceeds the 32 MiB history limit.')
          findings.get(id)!.evidence.push(value)
        }
      }
    },
    finish() {
      for (const f of findings.values()) f.evidence.sort()
      snapshot.findings = [...findings.values()]
      snapshot.passed = [...tested].filter(
        (id) => !findings.has(id) && !blocked.has(id) && !excluded.has(id)
      )
      snapshot.outside = [...excluded].filter(
        (id) => !findings.has(id) && !blocked.has(id) && !tested.has(id)
      )
      return snapshot
    }
  }
}
type Collector = ReturnType<typeof collector>

async function pairEvidence(run: Run, c: Collector) {
  const { project: p, checks } = run.report
  const { rules = [], profiling, ...mapping } = p
  const source = await c.channel('Source', mapping, 'Compared')
  const destination = await c.channel('Destination', mapping, 'Compared')
  const ids = keys(p),
    fields = values(p)
  const tuple = (r: Row, prefix: string) => ids.map((i) => r[prefix + i] as string | null)
  for await (const r of run.exceptions()) {
    const target = identity(p, r)
    const key = p.crosswalk ? tuple(r, 'original') : target
    const hasSource = Number(r.sc) + Number(r.ec) > 0
    const channel = hasSource ? source : destination
    if (r.status === 'Mismatch' || r.status === 'Matched') {
      for (const i of fields) {
        if (!r['diff' + i]) continue
        const field = sourceName(p, i) + ' → ' + p.headers[1][p.fields[i].target]
        source.fail(key, 'Mismatch · ' + field, {
          source: r['a' + i],
          expected: r['e' + i],
          destination: r['b' + i],
          target
        })
      }
      if (Number(r.tc) > 1) destination.fail(target, 'Excess duplicate', { copies: r.tc })
    } else {
      if (hasSource) source.mark(key, 'blocked')
      if (r.tc) destination.mark(target, 'blocked')
      channel.fail(hasSource ? key : target, String(r.status), {
        sourceRows: r.sc,
        destinationRows: r.tc,
        excluded: r.ec,
        target,
        ...(r.status === 'Invalid input' ? { fields: fields.map((i) => [r['a' + i], r['b' + i]]) } : {})
      })
    }
  }
  for (const side of [0, 1] as const) {
    const channel = side ? destination : source
    if (channel.track)
      for await (const r of run.coverage(side))
        channel.mark(identity(p, r), r.omitted ? 'excluded' : 'pass')
  }
  if (p.crosswalk) {
    const links = await c.channel('Crosswalk', mapping, 'Checked')
    for await (const r of run.badLinks())
      links.fail(tuple(r, 'a'), 'Invalid link', { destination: tuple(r, 'b'), issue: r.issue })
    if (links.track) for await (const r of run.validLinks()) links.mark(tuple(r, 'a'), 'pass')
  }
  const labels = new Set<string>()
  for (const [i, rule] of rules.entries()) {
    const label = 'Rule · ' + rule.name
    check(!labels.has(label), 'Give each business rule a unique name before recording history.')
    labels.add(label)
    const result = checks[i]
    const scope = {
      rule,
      headers: p.headers,
      empty: p.empty,
      exclude: p.exclude,
      keys: ids.map((k) => [k, p.fields[k].target])
    }
    const channel = await c.channel(label, scope, result.status, !!result.applicable)
    if (!result.applicable || (!channel.track && !result.failed)) continue
    const width = acrossExports(rule.kind) ? (rule.kind === 'Group totals' ? 1 : 2) : ids.length
    let failures = 0
    for await (const r of run.ruleEvidence(i)) {
      const key = Array.from({ length: width }, (_, j) => r['id' + j] as string | null)
      if (r.ok) channel.mark(key, 'pass')
      else {
        failures++
        channel.fail(key, rule.kind, { observed: r.observed, detail: r.detail })
      }
    }
    check(failures === result.failed, 'Rule evidence changed. Run the comparison again.')
  }
}

async function lineageEvidence(run: LineageRun, c: Collector) {
  const { plan, inputs, decisions, ledger } = run.report
  const config = {
    plan,
    schemas: inputs.map((i) => [i.name, i.columns]),
    scope: decisions.map(({ table, decision: d }) => [table, d.scope, d.column, d.equals, d.reason])
  }
  const checks = await Promise.all(
    ledger.map((t) =>
      c.channel(t.side + ' · ' + t.table, config, t.total ? 'Compared' : 'Empty export', !!t.total)
    )
  )
  const links = await c.channel('Lineage links', config, 'Checked')
  for await (const r of run.rows()) {
    const channel = r.link ? links : checks[Number(r.part)]
    const key: Key = r.link ? [String(r.part), r.rid as string | null] : [r.rid as string | null]
    if (r.status === 'Verified' || r.status === 'Linked') channel.mark(key, 'pass')
    else if (r.status === 'Excluded') channel.mark(key, 'excluded')
    else if (r.status === 'Pending verification') channel.mark(key, 'blocked')
    else {
      channel.mark(key, 'blocked')
      channel.fail(key, String(r.status), {
        parent: r.parent,
        reason: r.reason,
        value: r.attr,
        amount: r.amount,
        anchorTotal: r.anchor_total,
        memberTotal: r.member_total
      })
    }
  }
}

/** Capture on request while the completed worker still owns its evidence tables. */
export async function capture(run: CompletedRun, name: string, runs: Snapshot[]) {
  const r = run.report
  const last = runs.at(-1)
  check(name && !runs.some((s) => s.name === name), 'Choose a unique rehearsal name.')
  check(!last || subject(run) === last.subject, 'Start a separate history for this table pair or plan.')
  check(
    !last || r.time > last.time,
    'Record each run once, in completion order. Run it again for new evidence.'
  )
  const summary =
    'plan' in r
      ? r.state +
        ' · ' +
        r.summary.verified +
        ' verified · ' +
        r.summary.failures +
        ' exceptions · ' +
        r.summary.pending +
        ' pending · ' +
        r.audit.invalid +
        ' invalid links'
      : r.outcome +
        ' · ' +
        r.counts.matched +
        ' matched · ' +
        r.counts.exceptions +
        ' exception groups · ' +
        (r.translation?.problems ?? 0) +
        ' crosswalk issues'
  const c = collector(
    {
      name,
      subject: subject(run),
      time: r.time,
      version: r.version,
      engine: r.engine,
      inputs: r.inputs.map((i) => i.sha256Of4MiBBlockDigests),
      summary,
      checks: [],
      findings: [],
      passed: [],
      outside: []
    },
    runs
  )
  if ('rows' in run) await lineageEvidence(run, c)
  else await pairEvidence(run, c)
  return c.finish()
}
