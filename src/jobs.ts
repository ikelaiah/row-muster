// Terminating a worker can leave its pending query unresolved. Stop waiting for that
// query as soon as its owner aborts, including while fetching the first result page.
export async function waitForJob<T>(signal: AbortSignal, task: Promise<T>): Promise<T> {
  let rejectAbort: (reason: unknown) => void
  const stopped = new Promise<never>((_, reject) => {
    rejectAbort = reject
  })
  const stop = () => rejectAbort(signal.reason)
  signal.addEventListener('abort', stop, { once: true })
  try {
    if (signal.aborted) stop()
    const result = await Promise.race([task, stopped])
    signal.throwIfAborted()
    return result
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
