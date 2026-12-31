// Shared runner timings vary. Fail on correctness checks and surface slow runs as warnings.
export function timing(label, elapsed, target) {
  if (elapsed >= target) console.warn('::warning::' + label + ' took ' + elapsed + ' ms against a ' + target + ' ms target')
}
