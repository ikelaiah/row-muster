import Ajv from 'ajv'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const schema = JSON.parse(readFileSync('public/row-muster-1.0.0.schema.json', 'utf8'))
const validate = new Ajv({ strict: true }).compile(schema)
export function contract(value) {
  assert.ok(validate(value), JSON.stringify(validate.errors))
  return value
}
