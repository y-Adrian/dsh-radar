// A Session that is still "running" but whose log has not changed for
// STALL_MS gets an amber "stalled?" tag; fresh or idle Sessions do not.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__boardInternals = { SessionRow }\n${ANCHOR}`)

const slots = []
let hookIndex = 0
const effects = []
const shim = {
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect (fn) { effects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}
let loaded
globalThis.window = { __ModuleLoader__: { load (mod) { loaded = mod } }, innerWidth: 1280, addEventListener () {}, removeEventListener () {}, localStorage: { getItem: () => null, setItem: () => {} } }
globalThis.document = { addEventListener () {}, removeEventListener () {} }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
;(0, eval)(src)
const fakeRequire = name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
loaded.factory(fakeRequire, {})
const SessionRow = globalThis.__boardInternals.SessionRow
const t = key => key
const now = 1_700_000_000_000
const sched = { niceOf: () => 0, runMsOf: () => 0, set: () => {} }
const render = (row, extra = {}) => {
  hookIndex = 0
  effects.length = 0
  return SessionRow({ t, row, rank: 1, current: false, expanded: false, onToggle: () => {}, onOpen: () => {}, sched, query: '', narrow: false, draggable: false, onDragStart: () => {}, manual: undefined, now, ...extra })
}
const collect = node => {
  const texts = []
  const tags = []
  const visit = n => {
    if (n === null || n === undefined || typeof n === 'boolean') return
    if (typeof n === 'string' || typeof n === 'number') { texts.push(String(n)); return }
    if (Array.isArray(n)) { n.forEach(visit); return }
    if (n.props && n.props.title === t('stallTitle')) tags.push(n)
    if (n.props && n.props.children !== undefined) visit(n.props.children)
  }
  visit(node)
  return { flat: texts.join(' | '), tags }
}

const base = { id: 'A', title: 'alpha', cwd: '/w', priority: 2, running: true, status: { running: true }, extras: { summary: 's', outline: [], messageCount: 2 } }
const stalled = collect(render({ ...base, updatedAt: now - 16 * 60_000 }))
const fresh = collect(render({ ...base, updatedAt: now - 60_000 }))
const idle = collect(render({ ...base, running: false, status: { running: false }, updatedAt: now - 16 * 60_000 }))

console.log('stalled tag shown:', stalled.flat.includes('stallTag'))
console.log('fresh row has no tag:', !fresh.flat.includes('stallTag'))
console.log('idle row has no tag:', !idle.flat.includes('stallTag'))
console.log('tag carries the explanation title:', stalled.tags.length === 1)

if (!stalled.flat.includes('stallTag') || fresh.flat.includes('stallTag') || idle.flat.includes('stallTag') || stalled.tags.length !== 1) {
  console.error('FAIL stall detection')
  process.exit(1)
}
console.log('PASS stall-detection')
