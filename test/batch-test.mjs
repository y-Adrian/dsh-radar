// Batch selection: pick two cards, snooze them, reprioritize them.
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

const store = {}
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

const sessions = {
  phase: 'ready',
  ids: ['A', 'B'],
  byId: {
    A: { displayTitle: 'alpha', cwd: '/w', updatedAt: Date.now() - 60_000, blank: false, running: true },
    B: { displayTitle: 'beta', cwd: '/w', updatedAt: Date.now() - 60_000, blank: false, running: true },
  },
}
function renderBoard () {
  hookIndex = 0; effects.length = 0
  return BoardPage({
    t,
    useSessions: () => sessions,
    useSessionStatus: () => new Map([['A', { running: true }], ['B', { running: true }]]),
    useWorkspaces: () => [{ id: 'ws1', active: true, project: { path: '/w' }, sessionIds: ['A', 'B'] }],
    openSession: () => {},
    closePanel: () => {},
    setPanelParam: () => {},
  })
}
function textOf (node) {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  return textOf(node.props && node.props.children)
}
function rowElements (node, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) rowElements(child, out); return out }
  if (node.props && node.props.checkable === true) out.push(node)
  rowElements(node.props && node.props.children, out)
  return out
}
function allButtons (node, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) allButtons(child, out); return out }
  if (node.type === 'button') out.push(node)
  allButtons(node.props && node.props.children, out)
  return out
}
function assert (cond, msg) { if (!cond) { console.error('FAIL', msg); process.exit(1) } }

let tree = renderBoard()
const selectChip = allButtons(tree).find(b => textOf(b).includes('select'))
assert(selectChip !== undefined, 'select chip present')
selectChip.props.onClick()
tree = renderBoard()
const checks = rowElements(tree)
assert(checks.length === 2, 'two checkable rows: ' + checks.length)
checks[0].props.onCheck()
checks[1].props.onCheck()
tree = renderBoard()
assert(textOf(tree).includes('select 2'), 'selection count: ' + textOf(tree).slice(0, 120))

const snooze = allButtons(tree).find(b => textOf(b).includes('batchSnooze'))
assert(snooze !== undefined, 'batch snooze present')
snooze.props.onClick()
assert(JSON.parse(store['dsh-radar:snooze'] || '{}').A > Date.now() - 1000, 'A snoozed: ' + store['dsh-radar:snooze'])

// Both are snoozed now; restore them, then reprioritize one card.
tree = renderBoard()
const restore = allButtons(tree).find(b => textOf(b).includes('snoozeRestore'))
assert(restore !== undefined, 'restore chip present after snooze')
restore.props.onClick()
tree = renderBoard()
const checkA = rowElements(tree)[0]
checkA.props.onCheck()
tree = renderBoard()
const mid = allButtons(tree).find(b => textOf(b) === 'prioMid')
assert(mid !== undefined, 'priority chip present')
mid.props.onClick()
assert(JSON.parse(store['dsh-radar:sched'] || '{"byId":{}}').byId.A !== undefined, 'A got a schedule entry: ' + store['dsh-radar:sched'])

console.log('PASS batch selection')
