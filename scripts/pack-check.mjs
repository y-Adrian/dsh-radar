// Release self-check: packs the tarball without writing it and asserts that
// every shipped file exists and that source/test scaffolding stays out.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = new URL('../', import.meta.url).pathname
const shotNames = ['zh-overview', 'zh-queue', 'zh-reminders', 'zh-command', 'zh-cost', 'zh-ask', 'en-overview', 'en-queue', 'en-reminders', 'en-command', 'en-cost', 'en-ask']
const required = [
  'package.json', 'index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'CHANGELOG.md',
  'docs/index.html',
  ...shotNames.map(name => `docs/screenshots/${name}.png`),
]
const forbidden = ['src/', 'test/', 'scripts/', 'node_modules/', 'package-lock.json']

const cacheDir = path.join(os.tmpdir(), `npm-pack-check-${process.pid}`)
const result = spawnSync('npm', ['pack', '--dry-run', '--json', '--cache', cacheDir], { cwd: root, encoding: 'utf8' })
if (result.status !== 0) {
  console.error('FAIL  npm pack failed:', (result.stderr || result.stdout || '').split('\n').slice(0, 3).join(' '))
  process.exit(1)
}
// prepack output shares stdout with the JSON payload
const match = result.stdout.match(/\[\s*\{/)
let payload
try {
  if (match === null || match.index === undefined) throw new Error('no JSON payload')
  payload = JSON.parse(result.stdout.slice(match.index))
} catch {
  console.error('FAIL  npm pack did not return JSON:', result.stdout.slice(0, 200))
  process.exit(1)
}
const entries = Array.isArray(payload[0]?.files) ? payload[0].files : []
const files = entries.map(entry => (typeof entry === 'string' ? entry : entry.path)).filter(Boolean)
const problems = []
for (const name of required) {
  if (!files.includes(name)) problems.push(`missing ${name}`)
  else if (fs.statSync(path.join(root, name)).size === 0) problems.push(`empty ${name}`)
}
for (const bad of forbidden) {
  const hit = files.find(name => name.startsWith(bad))
  if (hit !== undefined) problems.push(`forbidden ${hit}`)
}
if (files.length < 10 || files.length > 40) problems.push(`unexpected file count ${files.length}`)
const totalKb = Math.round((payload[0]?.size ?? 0) / 1024)
// The tarball bundles docs screenshots and assets (all binary), which now
// exceed 5 MB with twelve captures. Keep a generous ceiling so refreshed
// screenshots fit while still catching accidental bloat.
if (totalKb > 6144) problems.push(`tarball too large: ${totalKb}kB`)
if (problems.length > 0) {
  console.error('FAIL  pack-check:', problems.join('; '))
  process.exit(1)
}
console.log(`PASS  pack-check.mjs  (${files.length} files, ${totalKb}kB tarball, required files present, no src/test leaked)`)
