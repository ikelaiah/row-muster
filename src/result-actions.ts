import { download } from './export'
import { InputError, check } from './project'
import { reviewExport } from './report'
import { resultDocument, resultLimit, verifyResult, type Report } from './verification'

/** Keep the rerun verdict separate from the comparison outcome, including after a failed import. */
export function resultActions(id: string, jsonId: string) {
  const choose = document.getElementById(id) as HTMLButtonElement
  const file = document.getElementById(id + 'File') as HTMLInputElement
  const status = document.getElementById(id + 'Status')!
  const save = document.getElementById(jsonId) as HTMLButtonElement
  let current: Report | undefined
  function notice(text: string, failed = false) {
    status.textContent = text
    status.classList.toggle('problem', failed)
  }
  async function work(report: Report, action: () => Promise<void>) {
    choose.disabled = save.disabled = true
    try {
      await action()
    } catch (error) {
      if (report === current)
        notice(
          error instanceof InputError
            ? error.message
            : 'Unable to process results. Check the JSON file and available memory.',
          true
        )
    } finally {
      if (report === current) choose.disabled = save.disabled = false
    }
  }
  choose.onclick = () => file.click()
  file.onchange = () => {
    const selected = file.files?.[0]
    file.value = ''
    const report = current
    if (!selected || !report) return
    notice('Checking earlier results…')
    return work(report, async () => {
      const message = await verifyResult(selected, report)
      if (report === current) notice(message)
    })
  }
  save.onclick = async () => {
    const report = current
    if (!report) return
    const lineage = 'plan' in report
    if ((await reviewExport(lineage ? 'lineage' : 'pair', 'JSON')) !== 'full' || report !== current)
      return
    await work(report, async () => {
      const document = await resultDocument(report)
      const blob = new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' })
      check(
        blob.size <= resultLimit,
        'JSON results exceed 32 MiB. Reduce the scope or download an HTML report.'
      )
      if (report === current) download(lineage ? 'lineage-results.json' : 'results.json', blob)
    })
  }
  return (report: Report | undefined) => {
    current = report
    choose.disabled = save.disabled = !report
    file.value = ''
    notice(report ? 'To check a rerun, choose JSON results saved from the earlier comparison.' : '')
  }
}
