// Runs every *-test.mjs in this folder and fails on the first broken one.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const dir = new URL('.', import.meta.url).pathname
const files = fs.readdirSync(dir)
  .filter(name => name.endsWith('-test.mjs'))
  .sort()

let failed = 0
for (const file of files) {
  const started = Date.now()
  const result = spawnSync(process.execPath, [path.join(dir, file)], { encoding: 'utf8' })
  const tail = `${result.stdout || ''}${result.stderr || ''}`.trim().split('\n').slice(-2).join(' | ')
  const ok = result.status === 0
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${file}  (${Date.now() - started}ms)  ${tail}`)
}
console.log(`\n${files.length - failed}/${files.length} test files passed`)
process.exit(failed === 0 ? 0 : 1)
