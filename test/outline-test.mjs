// Expanding a card fetches its outline once; collapsed cards never fetch.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__boardInternals = { SessionRow }\n${ANCHOR}`)

const slots = []
let hookIndex = 0
let effects = []
const shim = {
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect (fn) { effects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}

let outlineFetches = 0
let loaded
globalThis.window = {
  __ModuleLoader__: { load (mod) { loaded = mod } },
  innerWidth: 1280,
  addEventListener () {},
  removeEventListener () {},
  localStorage: { getItem: () => null, setItem: () => {} },
}
globalThis.document = { addEventListener () {}, removeEventListener () {} }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.fetch = async (url) => {
  if (String(url).includes('/plugins/dsh-session-board/outline')) {
    outlineFetches += 1
    return {
      ok: true,
      status: 200,
      json: async () => ({ session: 'A', outline: [{ turn: 1, prompt: 'hello-turn', response: 'hi' }, { turn: 2, prompt: 'second-turn', response: 'ok' }] }),
    }
  }
  throw new Error(`unexpected fetch ${url}`)
}

const fakeRequire = name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
;(0, eval)(src)
loaded.factory(fakeRequire, {})
const SessionRow = globalThis.__boardInternals.SessionRow
if (typeof SessionRow !== 'function') {
  console.error('FAIL  SessionRow not exposed')
  process.exit(1)
}

const t = key => key
const row = { id: 'A', title: 'alpha', cwd: '/w', status: { running: true }, priority: 2, extras: { summary: 'sum', outlineCount: 2 }, finished: false }
const sched = { niceOf: () => 0, runMsOf: () => 0, set: () => {} }
let pendingCleanups = []
const render = props => {
  for (const cleanup of pendingCleanups) cleanup()
  pendingCleanups = []
  hookIndex = 0
  effects = []
  const tree = SessionRow({ t, row, rank: 1, current: false, expanded: false, onToggle: () => {}, onOpen: () => {}, sched, query: '', narrow: false, draggable: false, onDragStart: () => {}, column: 'doing', manual: undefined, ...props })
  for (const fn of effects) {
    const cleanup = fn()
    if (typeof cleanup === 'function') pendingCleanups.push(cleanup)
  }
  return tree
}
const textOf = node => {
  if (node === null || node === undefined || typeof node !== 'object') return ''
  const children = node.props?.children
  if (Array.isArray(children)) return children.map(textOf).join(' ')
  if (typeof children === 'string' || typeof children === 'number') return String(children)
  return ''
}
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve() }

const collapsed = textOf(render({ expanded: false }))
if (outlineFetches !== 0) { console.error('FAIL  a collapsed card must not fetch, got', outlineFetches); process.exit(1) }
if (collapsed.includes('hello-turn')) { console.error('FAIL  collapsed card rendered outline content'); process.exit(1) }
if (!collapsed.includes('outline · 2')) { console.error('FAIL  collapsed card lost the outline count:', collapsed); process.exit(1) }

render({ expanded: true })
await flush()
if (outlineFetches !== 1) { console.error('FAIL  expanding must fetch the outline once, got', outlineFetches); process.exit(1) }

const expanded = textOf(render({ expanded: true }))
if (!expanded.includes('hello-turn') || !expanded.includes('second-turn')) {
  console.error('FAIL  expanded card did not render fetched outline:', expanded)
  process.exit(1)
}
if (outlineFetches !== 1) { console.error('FAIL  the loaded outline must be cached in the card, got', outlineFetches); process.exit(1) }

console.log('PASS  outline-test.mjs  (lazy on expand, one fetch, cached)')
