// The inline dictionary must be complete in every language: a missing English
// key silently falls back to a raw `session-board.board.*` id in the UI.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React } = resolveReact()
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
if (!raw.includes(ANCHOR)) {
  console.error('FAIL  dictionary anchor not found; update the parity test')
  process.exit(1)
}
const src = raw.replace(ANCHOR, `    globalThis.__dicts = DICTS\n${ANCHOR}`)

let loaded
globalThis.window = { __ModuleLoader__: { load (mod) { loaded = mod } }, localStorage: { getItem: () => null, setItem: () => {} } }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
;(0, eval)(src)
const fakeRequire = name => {
  if (name === 'react') return React
  if (name === 'react/jsx-runtime') return React
  throw new Error('unexpected require ' + name)
}
loaded.factory(fakeRequire, {})

const dicts = globalThis.__dicts
if (dicts === undefined) {
  console.error('FAIL  DICTS was not captured')
  process.exit(1)
}
const languages = Object.keys(dicts)
if (languages.length < 2) {
  console.error(`FAIL  expected at least 2 languages, got ${languages.join(', ')}`)
  process.exit(1)
}
const base = languages[0]
const baseKeys = Object.keys(dicts[base]).sort()
let failed = false
for (const language of languages.slice(1)) {
  const keys = Object.keys(dicts[language]).sort()
  const missing = baseKeys.filter(key => !keys.includes(key))
  const extra = keys.filter(key => !baseKeys.includes(key))
  if (missing.length > 0) {
    failed = true
    console.error(`FAIL  ${language} misses keys: ${missing.join(', ')}`)
  }
  if (extra.length > 0) {
    failed = true
    console.error(`FAIL  ${language} has keys absent from ${base}: ${extra.join(', ')}`)
  }
}
for (const language of languages) {
  for (const key of Object.keys(dicts[language])) {
    const value = dicts[language][key]
    if (typeof value !== 'string' || value.trim() === '') {
      failed = true
      console.error(`FAIL  ${language}.${key} is not a non-empty string`)
    }
  }
}
if (failed) process.exit(1)
console.log(`PASS  dict-parity-test.mjs  (${languages.join('/')}: ${baseKeys.length} keys)`)
