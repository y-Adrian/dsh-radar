// The client module id MUST equal the package name: the DSH client roster
// dispatches by package id, and a mismatch makes the module "import failed"
// (and, when retried, "duplicate factory registration").
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
const match = /__ModuleLoader__\.load\(\{\s*id:\s*'([^']+)'/.exec(client)
assert.ok(match, 'client.js must register through window.__ModuleLoader__.load with a literal id')
assert.equal(match[1], pkg.name, `client module id "${match[1]}" must equal package name "${pkg.name}"`)
console.log(JSON.stringify({ moduleId: match[1], packageName: pkg.name }))
