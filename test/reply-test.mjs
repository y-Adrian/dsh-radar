// Inline reply: the card exposes a composer that POSTs text to the plugin route
// without switching to the conversation page.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'
import { foldSession } from '../index.js'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const src = raw.replace("    return {\n      inject: ['slots', 'locale'],", "    globalThis.__boardInternals = { SessionRow }\n    return {\n      inject: ['slots', 'locale'],")

let slots = []
let hookIndex = 0
const shim = {
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect () {}, useMemo (fn) { hookIndex++; return fn() }, useCallback (fn) { hookIndex++; return fn() },
}
const calls = []
globalThis.fetch = async (url, options) => { calls.push({ url, body: JSON.parse(options.body) }); return { ok: true, status: 200, json: async () => ({ ok: true }) } }
let loaded
globalThis.window = { addEventListener () {}, removeEventListener () {}, localStorage: { getItem: () => null, setItem: () => {} }, innerWidth: 1280, __ModuleLoader__: { load (mod) { loaded = mod } } }
globalThis.document = { addEventListener () {}, removeEventListener () {}, createElement: () => ({ style: {}, dataset: {}, appendChild () {}, remove () {}, setAttribute () {}, textContent: '' }), head: { appendChild () {} } }
;(0, eval)(src)
loaded.factory(name => name === 'react' ? { ...React, ...shim } : jsxRuntime, {})
const SessionRow = globalThis.__boardInternals.SessionRow

const t = key => key
const row = { id: 'A', title: 'alpha', cwd: '/w/a', priority: 4, running: true, updatedAt: 1000, extras: { summary: 's', outline: [], messageCount: 1 } }
const props = { t, row, rank: 1, current: false, selected: false, expanded: false, onToggle: () => {}, onOpen: () => {}, onSnooze: () => {}, sched: { niceOf: () => 0, runMsOf: () => 0, set: () => {} }, query: '', narrow: false, draggable: false, onDragStart: () => {}, manual: undefined, column: 'doing', now: Date.now(), onMove: () => {} }
const walk = (node, visit) => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') return
  if (Array.isArray(node)) { node.forEach(c => walk(c, visit)); return }
  if (typeof node.type === 'function') { walk(node.type(node.props), visit); return }
  visit(node)
  if (node.props && node.props.children !== undefined) walk(node.props.children, visit)
}
const findButton = (tree, text) => { let found; walk(tree, n => { if (found === undefined && n !== null && typeof n === 'object' && n.type === 'button' && n.props.children === text) found = n }); return found }
const findTag = (tree, tag) => { let found; walk(tree, n => { if (found === undefined && n !== null && typeof n === 'object' && n.type === tag) found = n }); return found }

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }

hookIndex = 0; slots = []
let tree = SessionRow(props)
check('composer hidden initially', findTag(tree, 'textarea') === undefined)

const toggle = findButton(tree, '↩')
check('reply toggle present', toggle !== undefined)
toggle.props.onClick()
hookIndex = 0
tree = SessionRow(props)
const input = findTag(tree, 'textarea')
check('composer appears', input !== undefined)

input.props.onChange({ target: { value: 'hello there' } })
hookIndex = 0
tree = SessionRow(props)
const send = findButton(tree, 'replySend')
check('send enabled after typing', send !== undefined && send.props.disabled === false)
send.props.onClick()
await new Promise(resolve => setTimeout(resolve, 20))
check('posted to route', calls.length === 1 && calls[0].url === '/plugins/dsh-radar/reply')
check('posted session and text', calls[0].body.session === 'A' && calls[0].body.text === 'hello there')

// The card detail reads the folded summary, which must follow the latest real
// user instruction rather than staying on the first prompt.
const base = Date.now() - 1000
const folded = foldSession({ events: [
  { type: 'user/message', time: base, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'first request' }] } },
  { type: 'assistant/message', time: base + 100, data: { message: { content: [{ type: 'text', text: 'first answer' }] } } },
  { type: 'user/message', time: base + 200, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'latest instruction' }] } },
  { type: 'user/message', time: base + 300, data: { source: { kind: 'time-context' }, content: [{ type: 'text', text: '<system-reminder>Time sampled.</system-reminder>' }] } },
] })
const textOf = node => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (typeof node.type === 'function') return textOf(node.type(node.props))
  return textOf(node.props?.children)
}
hookIndex = 0; slots = []
const latestTree = SessionRow({ ...props, expanded: false, row: { ...row, title: 'stable title', extras: folded } })
const latestText = textOf(latestTree)
check('card detail shows latest user instruction', latestText.includes('latest instruction'))
check('card detail does not keep the first prompt', !latestText.includes('first request'))
check('card detail does not show synthetic framework context', !latestText.includes('Time sampled'))

console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
