// Cards are keyboard-operable: focus a row and Alt+Left/Right changes its
// kanban column without a drag gesture.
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
;(0, eval)(src)
const fakeRequire = name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
loaded.factory(fakeRequire, {})
const SessionRow = globalThis.__boardInternals.SessionRow
if (typeof SessionRow !== 'function') {
  console.error('FAIL  SessionRow not exposed')
  process.exit(1)
}

const t = key => key
const row = { id: 'A', title: 'alpha', cwd: '/w', status: { running: true }, priority: 2, extras: { summary: 's', outline: [], messageCount: 3 }, finished: false }
const sched = { niceOf: () => 0, runMsOf: () => 0, set: () => {} }

function render (props) {
  hookIndex = 0
  effects.length = 0
  return SessionRow({ t, row, rank: 1, current: false, expanded: false, onToggle: () => {}, onOpen: () => {}, sched, query: '', narrow: false, draggable: false, onDragStart: () => {}, manual: undefined, ...props })
}

const moves = []
const card = render({ column: 'doing', onMove: (id, column) => moves.push([id, column]) })
if (card.props.tabIndex !== 0) {
  console.error('FAIL  card is not focusable (tabIndex != 0)')
  process.exit(1)
}

const key = (name, opts = {}) => {
  const event = { key: name, altKey: opts.alt === true, preventDefault () { this.defaultPrevented = true }, stopPropagation () {} }
  card.props.onKeyDown(event)
  return event
}

key('ArrowRight', { alt: true })
if (moves.length !== 1 || moves[0][0] !== 'A' || moves[0][1] !== 'review') {
  console.error('FAIL  Alt+Right did not move the card to review:', JSON.stringify(moves))
  process.exit(1)
}
const plain = key('ArrowRight')
if (moves.length !== 1 || plain.defaultPrevented === true) {
  console.error('FAIL  a plain arrow key must not move the card')
  process.exit(1)
}
key('ArrowLeft', { alt: true })
// doing is the first column: there is nothing to the left, so no move fires.
if (moves.length !== 1) {
  console.error('FAIL  Alt+Left from the first column must be a no-op, got', JSON.stringify(moves))
  process.exit(1)
}

const last = render({ column: 'done', onMove: (id, column) => moves.push([id, column]) })
const atLast = { key: 'ArrowRight', altKey: true, preventDefault () { this.defaultPrevented = true }, stopPropagation () {} }
last.props.onKeyDown(atLast)
if (moves.length !== 1) {
  console.error('FAIL  Alt+Right on the last column must be a no-op')
  process.exit(1)
}

console.log('PASS  keyboard-test.mjs  (Alt+Left/Right moves columns, edges clamp)')
