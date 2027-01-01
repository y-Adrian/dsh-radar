// Finished-marker archive: the toggle hides done cards, clear drops markers.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__boardInternals = { BoardPage }\n${ANCHOR}`)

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

const store = { 'dsh-radar:finished': JSON.stringify({ A: Date.now() - 1000 }) }
const t = key => key
globalThis.window = {
  __ModuleLoader__: { load () {} },
  innerWidth: 1280,
  addEventListener () {},
  removeEventListener () {},
  localStorage: { getItem: key => (key in store ? store[key] : null), setItem: (key, value) => { store[key] = value } },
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
const { BoardPage } = globalThis.__boardInternals

function renderBoard () {
  slots = []; hookIndex = 0; effects.length = 0
  const props = {
    t,
    useSessions: () => ({ phase: 'ready', ids: ['A'], byId: { A: { displayTitle: 'alpha', cwd: '/w', updatedAt: Date.now() - 60_000, blank: false, running: false } } }),
    useSessionStatus: () => undefined,
    useWorkspaces: () => [{ id: 'ws1', active: true, project: { path: '/w' }, sessionIds: ['A'] }],
    openSession: () => {},
    closePanel: () => {},
    setPanelParam: () => {},
  }
  return BoardPage(props)
}
function textOf (node) {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  return textOf(node.props && node.props.children)
}
function findButton (node, needle) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) { for (const child of node) { const hit = findButton(child, needle); if (hit !== null) return hit } return null }
  if (node.type === 'button' && textOf(node).includes(needle)) return node
  return findButton(node.props && node.props.children, needle)
}
function countKey (node, key) {
  if (node === null || node === undefined || typeof node !== 'object') return 0
  if (Array.isArray(node)) return node.reduce((sum, child) => sum + countKey(child, key), 0)
  let count = node.key === key ? 1 : 0
  return count + countKey(node.props && node.props.children, key)
}
function assert (cond, msg) { if (!cond) { console.error('FAIL', msg); process.exit(1) } }

let tree = renderBoard()
assert(countKey(tree, 'A') === 1, 'finished card starts visible')
assert(textOf(tree).includes('doneHide'), 'done hide action present')

const toggle = findButton(tree, 'doneHide')
assert(toggle !== null, 'toggle clickable')
toggle.props.onClick()
assert(store['dsh-radar:done-visible'] === '0', 'toggle persists hidden state')

// Re-render with the hidden preference: done cards disappear.
slots = []; hookIndex = 0; effects.length = 0
tree = renderBoard()
assert(countKey(tree, 'A') === 0, 'hidden done card not rendered')
assert(textOf(tree).includes('doneHidden'), 'hidden state offers an explicit show action')

// A stale hide preference from older builds must not hide Done after upgrade.
delete store['dsh-radar:done-visible']
store['dsh-radar:show-done'] = '0'
slots = []; hookIndex = 0; effects.length = 0
tree = renderBoard()
assert(countKey(tree, 'A') === 1, 'legacy hidden preference is ignored')

const clear = findButton(tree, 'doneClear')
assert(clear !== null, 'clear chip present')
clear.props.onClick()
assert(store['dsh-radar:finished'] === '{}', 'clear drops finished markers')

console.log('PASS done archive')
