export type ProcessingOptions = { mode: string; target: number }

// These are routing thresholds, not memory guarantees. Parquet bytes alone can hide a large input.
const inputThreshold = 128 * 1024 * 1024
const cellThreshold = 8_000_000
export function storagePlan(mode: string, bytes: number, parquetCells: number) {
  if (mode === 'rescan' || mode === 'staged') return mode
  if (mode !== 'auto') throw new Error('Unknown storage mode')
  return bytes >= inputThreshold || parquetCells >= cellThreshold ? 'rescan' : 'staged'
}

// Rescans leave more room for each join, and larger partitions avoid repeated file reads.
const defaultTarget = 125_000
const rescanTarget = 250_000
const narrowFields = 12
export function partitionPlan(rows: number, width: number, requested: number, storage = 'staged') {
  if (
    !Number.isSafeInteger(rows) ||
    rows <= 0 ||
    !Number.isSafeInteger(width) ||
    width < 1 ||
    ![0, 25000, defaultTarget, rescanTarget].includes(requested)
  )
    throw new Error('Invalid partition plan')
  const capacity = storage === 'rescan' ? rescanTarget : defaultTarget
  const target = requested || Math.min(capacity, Math.floor((capacity * narrowFields) / width))
  return { partitions: Math.ceil(rows / target), target }
}
