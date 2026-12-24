import { complex, sourceName, type Field, type Project } from './project'
import type { Column } from './inventory'
export const descriptions: Record<Field['op'], string> = {
  Text: 'Compare exactly',
  Trim: 'Remove leading and trailing spaces',
  Uppercase: 'Convert to upper case',
  Lowercase: 'Convert to lower case',
  Integer: 'Convert signed 64-bit integer text to canonical digits',
  Decimal: 'Compare fixed-point values with up to two decimal places',
  'DD/MM/YYYY': 'Day first → YYYY-MM-DD',
  'MM/DD/YYYY': 'Month first → YYYY-MM-DD',
  'ISO date': 'Validate YYYY-MM-DD',
  'UTC timestamp': 'ISO seconds with Z or ±HH:MM → UTC ending in Z',
  'Code map': 'Look up the exact source code. Unknown codes fail.',
  Default: 'Replace null only',
  Constant: 'Use the same literal on every row',
  'Split field': 'Take a delimited part, starting at 1. Missing parts fail.',
  'Join fields': 'Append another field. Null inputs produce null.',
  'If equal': 'Replace this value when another field matches. Otherwise keep it.'
}

export function initial(op: Field['op']) {
  switch (op) {
    case 'Decimal':
      return '0'
    case 'Join fields':
      return JSON.stringify(['0', ' '])
    case 'Split field':
      return JSON.stringify([',', '1'])
    case 'If equal':
      return JSON.stringify(['0', '', ''])
    default:
      return ''
  }
}

export function parameter(p: Project, i: number, changed: () => void) {
  const f = p.fields[i]
  const box = document.createElement('div')
  box.className = 'parameters'
  const parts: string[] = complex(f.op) ? JSON.parse(f.option) : [f.option]
  const labels: Partial<Record<Field['op'], string[]>> = {
    'If equal': ['When field', 'Equals', 'Then use'],
    'Join fields': ['Append field', 'Separator'],
    'Split field': ['Delimiter', 'Part number'],
    Default: ['Null fallback'],
    Constant: ['Constant'],
    'Code map': ['Code translations'],
    Decimal: ['Absolute tolerance']
  }
  labels[f.op]?.forEach((label, j) => {
    const choose = j === 0 && (f.op === 'If equal' || f.op === 'Join fields')
    const el = document.createElement(choose ? 'select' : f.op === 'Code map' ? 'textarea' : 'input')
    if (el instanceof HTMLSelectElement)
      p.headers[0].forEach((n, index) => el.add(new Option(n, String(index))))
    if (el instanceof HTMLTextAreaElement) el.placeholder = 'A=Active\nI=Inactive'
    el.value = parts[j]
    el.setAttribute('aria-label', label + ' ' + sourceName(p, i))
    el.oninput = () => {
      parts[j] = el.value
      f.option = complex(f.op) ? JSON.stringify(parts) : parts[0]
      changed()
    }
    const wrap = document.createElement('label')
    wrap.append(label, el)
    box.append(wrap)
  })
  if (f.op !== 'Text') box.append(descriptions[f.op])
  return box
}

const normal = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const aliases = [
  ['dob', 'birthdate', 'dateofbirth'],
  ['surname', 'lastname', 'familyname'],
  ['givenname', 'firstname'],
  ['studentno', 'studentid', 'learnerid'],
  ['email', 'emailaddress'],
  ['postcode', 'zipcode', 'postalcode']
]
function family(type: string) {
  if (/char|text|string/i.test(type)) return 'text'
  if (/int|numeric|decimal|number/i.test(type)) return 'numeric'
  if (/date|time/i.test(type)) return 'temporal'
  return type.toLowerCase()
}
export function suggestions(p: Project, columns?: [Column[], Column[]]) {
  const targets = p.headers[1].map(normal)
  return p.headers[0].map((name, i) => {
    const n = normal(name)
    const group = aliases.find((g) => g.includes(n))
    const a = columns?.[0][i]
    return targets
      .flatMap((value, j) => {
        const b = columns?.[1][j]
        const reasons: string[] = []
        let points = 0
        if (name === p.headers[1][j]) {
          points = 80
          reasons.push('Exact name')
        } else if (n && n === value) {
          points = 70
          reasons.push('Case or punctuation')
        } else if (group?.includes(value)) {
          points = 60
          reasons.push('Known name pair')
        } else if (n.length >= 4 && value.length >= 4 && (n.endsWith(value) || value.endsWith(n))) {
          points = 40
          reasons.push('Shared suffix')
        }
        if (a && b) {
          if (a.key && a.key.toLowerCase() === b.key.toLowerCase()) {
            points += 15
            reasons.push('Same key role')
          }
          if (a.type && b.type) {
            if (family(a.type) === family(b.type)) {
              points += 10
              reasons.push('Compatible types')
            } else {
              points -= 25
              reasons.push('Type change')
            }
          }
          if (a.reference && b.reference) {
            points += 5
            reasons.push('Both references')
          }
        }
        return points >= 25 ? [{ j, points, reasons }] : []
      })
      .sort((a, b) => b.points - a.points || a.j - b.j)
      .slice(0, 3)
  })
}

export function showSuggestions(
  p: Project,
  columns: [Column[], Column[]] | undefined,
  update: () => void
) {
  const body = document.getElementById('candidates')!
  body.replaceChildren()
  const used = new Set(p.fields.map((f) => f.target))
  const candidates = suggestions(p, columns)
  candidates.forEach((list, i) => {
    for (const { j, points, reasons } of list) {
      const tr = document.createElement('tr')
      const tied = list.length > 1 && list[0].points === list[1].points && points === list[0].points
      const confidence = tied ? 'Tie' : points >= 75 ? 'High' : points >= 50 ? 'Medium' : 'Low'
      for (const value of [p.headers[0][i], p.headers[1][j], confidence, reasons.join(' · ')]) {
        tr.insertCell().textContent = value
      }
      const cell = tr.insertCell()
      if (p.fields[i].target === j) cell.textContent = 'Selected'
      else if (used.has(j)) cell.textContent = 'In use'
      else {
        const button = document.createElement('button')
        button.textContent = 'Use'
        button.setAttribute('aria-label', 'Use ' + p.headers[1][j] + ' for ' + p.headers[0][i])
        button.onclick = () => {
          const field = p.fields[i]
          field.target = j
          if (field.key && p.crosswalk) {
            p.crosswalk.source = []
            p.crosswalk.target = []
          }
          update()
        }
        cell.append(button)
      }
      body.append(tr)
    }
  })
  document.getElementById('basis')!.textContent =
    (body.childElementCount
      ? 'Confidence is a heuristic based on ' +
        (columns ? 'names, catalogue types, keys and references.' : 'column names only.')
      : 'No likely matches found.') + ' Review each choice. No values were sampled.'
}

export function tableCandidates(
  source: import('./inventory').Table,
  targets: import('./inventory').Table[]
) {
  const base = (s: string) =>
    normal(s.split('.').at(-1)!)
      .replace(/uses$/, 'us')
      .replace(/(?<!u)s$/, '')
  const entity = base(source.name)
  const equivalent = [
    ['student', 'learner'],
    ['campus', 'site'],
    ['enrolment', 'registration'],
    ['invoice', 'charge'],
    ['payment', 'receipt']
  ]
  const columns = new Set(source.columns.map((c) => normal(c.name)))
  return targets
    .flatMap((t) => {
      const target = base(t.name)
      const reasons: string[] = []
      let score = 0
      if (entity && entity === target) {
        score = 80
        reasons.push('Same base table name')
      } else if (equivalent.some((g) => g.includes(entity) && g.includes(target))) {
        score = 60
        reasons.push('Known entity name pair')
      }
      const overlap = t.columns.filter((c) => columns.has(normal(c.name))).length
      if (overlap) {
        score += Math.round((40 * overlap) / Math.max(t.columns.length, source.columns.length))
        reasons.push(overlap + ' shared column name' + (overlap === 1 ? '' : 's'))
      }
      if (score < 30) return []
      if (score <= 40 && overlap < 2) return []
      return [{ name: t.name, score, reason: reasons.join(' · ') }]
    })
    .sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : 1))
    .slice(0, 3)
}
