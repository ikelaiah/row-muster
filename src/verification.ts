import type { Run } from './engine'
import type { LineageRun } from './lineage'
import { canonical, digest } from './history'
import { check, shape } from './project'

export type Report = Run['report'] | LineageRun['report']
const format = 'row-muster/result/1'
const formatVersion = '1.0.0'
export const resultLimit = 32 * 1024 * 1024

// Keep input order and every outcome field. Only observation time and execution metrics vary by run.
function comparable(report: Report) {
  const { time, ...rest } = report
  if ('processing' in rest) {
    const { processing, ...stable } = rest
    return stable
  }
  return rest
}

export function resultIdentity(report: Report) {
  return digest(canonical(comparable(report)))
}

export async function resultDocument(report: Report) {
  const kind = 'plan' in report ? 'lineage' : 'pair'
  const identity = await resultIdentity(report)
  const body = { format, formatVersion, kind, ...report, identity }
  return { ...body, checksum: await digest(canonical(body)) }
}

function validMetrics(metrics: Record<string, unknown>) {
  const counts = [
    'bytes',
    'width',
    'partitions',
    'target',
    'largestKey',
    'largestPartition',
    'sampledBytes',
    'elapsedMs'
  ]
  shape(metrics, ['storage', ...counts], 'Invalid processing details.')
  return (
    (metrics.storage === 'staged' || metrics.storage === 'rescan') &&
    counts.every((k) => Number.isSafeInteger(metrics[k]) && Number(metrics[k]) >= 0)
  )
}

const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))

/** The live run is authoritative. Never load configuration or outcomes from an evidence file. */
export async function verifyResult(file: File, current: Report) {
  check(file.size <= resultLimit, 'Choose JSON results up to 32 MiB.')
  const doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
  check(
    doc?.format === format && doc.formatVersion === formatVersion,
    'Unsupported result format. Choose JSON results from the same Row Muster release.'
  )
  const { checksum, ...body } = doc
  check(
    checksum === (await digest(canonical(body))),
    'Result checksum mismatch. Use the original JSON download.'
  )
  const { format: id, formatVersion: revision, kind, identity, ...saved } = body
  check(
    kind === ('plan' in current ? 'lineage' : 'pair'),
    'Different comparison type. Choose the corresponding pair or lineage results.'
  )
  check(
    typeof saved.time === 'string' &&
      Number.isFinite(Date.parse(saved.time)) &&
      new Date(saved.time).toISOString() === saved.time,
    'Invalid result time.'
  )
  check(
    kind === 'pair' ? validMetrics(saved.processing) : !Object.hasOwn(saved, 'processing'),
    'Invalid processing details.'
  )
  check(identity === (await digest(canonical(comparable(saved)))), 'Invalid result identity.')
  check(
    saved.version === current.version && saved.engine === current.engine,
    'Application or engine version differs. Use the original release.'
  )
  check(
    same(saved.inventory, current.inventory) &&
      ('plan' in current
        ? same(saved.plan, current.plan) && same(saved.decisions, current.decisions)
        : same(saved.project, current.project)),
    'Configuration or scope differs. Check the saved project, decisions and rules.'
  )
  check(
    same(saved.inputs, current.inputs),
    'Inputs differ. Check file contents, format and binding order.'
  )
  check(
    same(comparable(saved), comparable(current)),
    'Reported results differ. Review the ledgers and checks.'
  )
  return (
    'Run reproduced. Inputs, settings and reported results match. The original outcome was “' +
    ('plan' in current ? current.state : current.outcome) +
    '”.'
  )
}
