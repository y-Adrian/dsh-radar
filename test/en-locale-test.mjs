// The UI is fully translatable: with the English dictionary bound, the board
// renders no Chinese from our own strings (session titles aside).
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__boardInternals = { BoardPage, DICTS }\n${ANCHOR}`)

let slots = []
let hookIndex = 0
const effects = []
const shim = {
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect (fn) { effects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}

globalThis.window = {
  __ModuleLoader__: { load () {} },
  innerWidth: 1280,
  addEventListener () {},
  removeEventListener () {},
  localStorage: { getItem: () => null, setItem () {} },
}
globalThis.document = { addEventListener () {}, removeEventListener () {}, hidden: false }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ sessions: [] }) })

const fakeRequire = name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
let loaded
globalThis.window.__ModuleLoader__ = { load (mod) { loaded = mod } }
;(0, eval)(src)
loaded.factory(fakeRequire, {})
const { BoardPage, DICTS } = globalThis.__boardInternals

const en = DICTS.en
const t = key => (en[key] !== undefined ? en[key] : key)

const tree = BoardPage({
  t,
  useSessions: () => ({ phase: 'ready', ids: ['A'], byId: { A: { displayTitle: 'alpha', cwd: '/w', updatedAt: Date.now() - 60_000, blank: false, running: true } } }),
  useSessionStatus: () => new Map([['A', { running: true, pendingInteraction: { kind: 'approval', key: 'k', sessionId: 'A', toolName: 'bash' } }]]),
  useWorkspaces: () => [{ id: 'ws1', active: true, project: { path: '/w' }, sessionIds: ['A'] }],
  openSession: () => {},
  closePanel: () => {},
  setPanelParam: () => {},
})
function textOf (node) {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  return textOf(node.props && node.props.children)
}
function assert (cond, msg) { if (!cond) { console.error('FAIL', msg); process.exit(1) } }

const text = textOf(tree)
assert(!/[\u4e00-\u9fff]/.test(text), 'board shows Chinese with the en dictionary: ' + text.slice(0, 200))
assert(text.includes(en.exportQueue), 'export chip uses en dictionary')

// Every zh key must have an English counterpart; locale files stay in sync.
const missing = Object.keys(DICTS.zh).filter(key => DICTS.en[key] === undefined)
assert(missing.length === 0, 'en dictionary misses keys: ' + missing.join(', '))

console.log('PASS en locale')
