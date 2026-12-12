// Search syntax (@workspace, status:, p:) and the queue export entry point.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__boardInternals = { BoardPage, matches, parseQuery }\n${ANCHOR}`)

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

const copied = []
globalThis.window = {
  __ModuleLoader__: { load () {} },
  innerWidth: 1280,
  addEventListener () {},
  removeEventListener () {},
  localStorage: { getItem: () => null, setItem () {} },
  navigator: { clipboard: { writeText: text => { copied.push(text); return Promise.resolve() } } },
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
;(0, eval)(src)
loadedCheck()
function loadedCheck () {
  let loaded
  globalThis.window.__ModuleLoader__ = { load (mod) { loaded = mod } }
  ;(0, eval)(src)
  loaded.factory(fakeRequire, {})
}
const { BoardPage, matches, parseQuery } = globalThis.__boardInternals

const t = key => key
const row = (patch) => ({
  id: 'A', title: 'alpha', cwd: '/work/api', priority: 2, running: true, finished: false,
  status: undefined, updatedAt: Date.now() - 60_000, ...patch,
})

const api = row({})
const other = row({ id: 'B', title: 'beta', cwd: '/work/web', priority: 4, running: false })
const done = row({ id: 'C', title: 'gamma', running: false, finished: true })

assert(parseQuery('hello @api p:2').cwd === 'api', 'parses @workspace')
assert(parseQuery('status:running').status === 'running', 'parses status filter')
assert(parseQuery('p:3').priority === 3, 'parses priority filter')
assert(parseQuery('hello @api').terms.join() === 'hello', 'keeps free text only')

assert(matches(api, '@api') === true, 'cwd filter should match')
assert(matches(row({}), '@nope') === false, 'cwd filter rejects other workspaces')
assert(matches(row({}), '@api p:2') === true, 'combined filters')
assert(matches(row({}), 'status:running') === true, 'running status filter')
assert(matches(other, 'status:running') === false, 'non-running rejected')
assert(matches(done, 'status:done') === true, 'done status filter')
assert(matches(done, 'status:running') === false, 'done is not running')
assert(matches(row({}), 'alpha') === true, 'free text title')
assert(matches(row({}), 'zzz') === false, 'free text miss')

// The bar must expose the export chip, and clicking it copies Markdown.
Object.defineProperty(globalThis, 'navigator', { value: globalThis.window.navigator, configurable: true })
const text = textOf(renderBoard())
assert(text.includes('exportQueue'), 'export chip present: ' + text.slice(0, 160))
const chip = findButton(renderBoard(), 'exportQueue')
assert(chip !== null, 'export chip clickable')
if (chip !== null) chip.props.onClick()
assert(copied.length === 1 && copied[0].includes('# exportTitle'), 'clipboard markdown: ' + String(copied[0]).slice(0, 120))

function renderBoard () {
  slots = []; hookIndex = 0; effects.length = 0
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ sessions: [
    { id: 'A', summary: 'working', status: { running: true }, cwd: '/work/api' },
  ] }) })
  const props = {
    t,
    useSessions: () => ({ phase: 'ready', ids: ['A'], byId: { A: { displayTitle: 'alpha', cwd: '/work/api', updatedAt: Date.now() - 60_000, blank: false, running: true } } }),
    useSessionStatus: () => undefined,
    useWorkspaces: () => [{ id: 'ws1', active: true, project: { path: '/work/api' }, sessionIds: ['A'] }],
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
  const kids = node.props && node.props.children
  return textOf(kids)
}
function findButton (node, needle) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) { for (const child of node) { const hit = findButton(child, needle); if (hit !== null) return hit } return null }
  if (node.type === 'button' && textOf(node).includes(needle)) return node
  return findButton(node.props && node.props.children, needle)
}
function assert (cond, msg) { if (!cond) { console.error('FAIL', msg); process.exit(1) } }
console.log('PASS search syntax + export chip')
