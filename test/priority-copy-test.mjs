// Priority dots are display-only. Footer, tooltip and run-clock title must say
// so plainly, in both languages, without scheduler jargon.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React } = resolveReact()
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
if (!raw.includes(ANCHOR)) {
  console.error('FAIL  dictionary anchor not found; update priority-copy-test.mjs')
  process.exit(1)
}
const src = raw.replace(ANCHOR, `    globalThis.__dicts = DICTS\n${ANCHOR}`)

let loaded
globalThis.window = { __ModuleLoader__: { load (mod) { loaded = mod } }, localStorage: { getItem: () => null, setItem: () => {} } }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
;(0, eval)(src)
loaded.factory(name => {
  if (name === 'react' || name === 'react/jsx-runtime') return React
  throw new Error('unexpected require ' + name)
}, {})

const dicts = globalThis.__dicts
if (dicts === undefined) {
  console.error('FAIL  DICTS was not captured')
  process.exit(1)
}

let failed = false
const fail = message => { failed = true; console.error('FAIL  ' + message) }
const banned = /CFS|vruntime|virtual run|虚拟运行时间|调度器|scheduler/i
for (const language of ['zh', 'en']) {
  const dict = dicts[language]
  if (dict === undefined) { fail('missing dictionary ' + language); continue }
  for (const key of ['schedHint', 'prioHint', 'runTimeTitle']) {
    if (banned.test(dict[key] || '')) fail(`${language}.${key} still uses scheduler jargon: ${dict[key]}`)
  }
}

const zh = dicts.zh || {}
const en = dicts.en || {}
if (!zh.schedHint?.includes('仅影响同组显示')) fail('zh footer must say dots only affect display within the same group')
if (!zh.schedHint?.includes('不改变实际执行、提醒或接力队列')) fail('zh footer must say execution, alerts and the task queue are unaffected')
if (!en.schedHint?.includes('only change display order within a group')) fail('en footer must say dots only affect display within the same group')
if (!en.schedHint?.includes('not execution, alerts or the task queue')) fail('en footer must say execution, alerts and the task queue are unaffected')
if (zh.schedHint.length > 80) fail('zh footer hint should stay compact')
if (en.schedHint.length > 180) fail('en footer hint should stay compact')
if (!zh.prioHint?.includes('只影响同一分组内的显示顺序')) fail('zh dot tooltip must mark the priority as display-only')
if (!en.prioHint?.includes('only changes the display order within the same group')) fail('en dot tooltip must mark the priority as display-only')

if (failed) process.exit(1)
console.log('PASS  priority-copy-test.mjs  (zh/en footer and tooltip are display-only and jargon-free)')
