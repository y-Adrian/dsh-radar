// Token chip + expanded-card message timeline.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const src = raw.replace("    return {\n      inject: ['slots', 'locale'],", "    globalThis.__boardInternals = { SessionRow }\n    return {\n      inject: ['slots', 'locale'],")

let slots = []
let hookIndex = 0
let effects = []
const shim = {
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect (fn) { effects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() }, useCallback (fn) { hookIndex++; return fn() },
}
let loaded
const now = Date.now()
globalThis.fetch = async () => ({
  ok: true,
  status: 200,
  json: async () => ({ session: 'A', outline: [{ turn: 1, prompt: 'p1', response: 'r1' }], messages: [
    { role: 'user', text: 'hello', time: now - 60_000 },
    { role: 'assistant', text: 'world', time: now - 30_000 },
  ] }),
})
globalThis.window = { addEventListener () {}, removeEventListener () {}, localStorage: { getItem: () => null, setItem: () => {} }, __ModuleLoader__: { load (mod) { loaded = mod } } }
globalThis.document = { addEventListener () {}, removeEventListener () {}, createElement: () => ({ style: {}, dataset: {}, appendChild () {}, remove () {}, setAttribute () {}, textContent: '' }), head: { appendChild () {} } }
;(0, eval)(src)
loaded.factory(name => name === 'react' ? { ...React, ...shim } : jsxRuntime, {})
const SessionRow = globalThis.__boardInternals.SessionRow

const t = key => key
const base = { id: 'A', title: 'alpha', cwd: '/w/a', priority: 4, running: true, updatedAt: now, extras: { summary: 's', outlineCount: 1, usage: { input: 8000, output: 4000, total: 12000 } } }
const props = extra => ({ t, row: base, rank: 1, current: false, selected: false, expanded: false, onToggle: () => {}, onOpen: () => {}, sched: { niceOf: () => 0, runMsOf: () => 0, set: () => {} }, query: '', narrow: false, draggable: false, onDragStart: () => {}, manual: undefined, column: 'doing', now, onMove: () => {}, ...extra })

const walk = (node, visit) => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') { visit(node); return }
  if (Array.isArray(node)) { node.forEach(c => walk(c, visit)); return }
  if (typeof node.type === 'function') { walk(node.type(node.props), visit); return }
  visit(node)
  if (node.props && node.props.children !== undefined) walk(node.props.children, visit)
}
const texts = tree => { const out = []; walk(tree, n => { if (typeof n === 'string') out.push(n) }); return out }

const cleanups = []
const render = (p) => {
  hookIndex = 0
  effects = []
  const tree = SessionRow(p)
  for (const fn of cleanups) { try { fn() } catch {} }
  cleanups.length = 0
  for (const fn of effects) { const result = fn(); if (typeof result === 'function') cleanups.push(result) }
  return tree
}

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }

let tree = render(props({}))
check('usage chip shows compact total', texts(tree).some(text => text === '12k tok'))

tree = render(props({ expanded: true }))
await new Promise(resolve => setTimeout(resolve, 20))
tree = render(props({ expanded: true }))
const all = texts(tree)
check('outline still renders', all.includes('p1'))
check('timeline title renders', all.includes('timelineTitle'))
check('timeline lists user and assistant text', all.includes('hello') && all.includes('world'))

console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
