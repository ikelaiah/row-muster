import Ajv from 'ajv'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const schema = JSON.parse(readFileSync('public/row-muster-1.0.0.schema.json', 'utf8'))
const ajv = new Ajv({ strict: true })
const existing = ajv.compile(schema)
const batch = ajv.compile(JSON.parse(readFileSync('public/row-muster-batch-1.schema.json', 'utf8')))
export function contract(value) {
  const validate = value.format === 'row-muster/batch/1' ? batch : existing
  assert.ok(validate(value), JSON.stringify(validate.errors))
  return value
}
