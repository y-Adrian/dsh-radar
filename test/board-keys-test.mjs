// Global shortcuts on the board: / focuses search, j/k move the selection,
// Enter opens the selected session, Esc clears it.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const src = raw.replace("    return {\n      inject: ['slots', 'locale'],", "    globalThis.__boardInternals = { BoardPage, SessionRow }\n    return {\n      inject: ['slots', 'locale'],")

let slots = []
let hookIndex = 0
let effects = []
let handlers = []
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
  innerWidth: 1280, innerHeight: 800,
  addEventListener (type, fn) { if (type === 'keydown') handlers.push(fn) },
  removeEventListener (type, fn) { handlers = handlers.filter(item => item !== fn) },
  localStorage: { getItem: () => null, setItem: () => {} },
  dispatchEvent () {},
}
globalThis.document = { hidden: false, addEventListener () {}, removeEventListener () {}, createElement: () => ({ style: {}, dataset: {}, appendChild () {}, remove () {}, setAttribute () {}, textContent: '' }), head: { appendChild () {} } }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) })
;(0, eval)(src)
const fakeRequire = name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
loaded.factory(fakeRequire, {})

const BoardPage = globalThis.__boardInternals.BoardPage
const SessionRow = globalThis.__boardInternals.SessionRow
const t = key => key
const sessions = { phase: 'ready', ids: ['A', 'B'], byId: {
  A: { displayTitle: 'alpha', cwd: '/w/a', updatedAt: 1000, blank: false },
  B: { displayTitle: 'beta', cwd: '/w/b', updatedAt: 2000, blank: false },
} }
const statuses = new Map([['A', { running: true }], ['B', { running: true }]])
const opened = []
const props = { t, useSessions: sel => sel(sessions), useSessionStatus: sel => sel(statuses), openSession: id => opened.push(id), sessionId: 'A' }

const cleanups = []
const render = () => {
  hookIndex = 0
  handlers = []
  effects = []
  const tree = BoardPage(props)
  for (const fn of cleanups) { try { fn() } catch {} }
  cleanups.length = 0
  for (const fn of effects) { const result = fn(); if (typeof result === 'function') cleanups.push(result) }
  return tree
}
const walk = (node, visit) => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') { visit(node); return }
  if (Array.isArray(node)) { node.forEach(child => walk(child, visit)); return }
  if (typeof node.type === 'function') { walk(node.type(node.props), visit); return }
  visit(node)
  if (node.props && node.props.children !== undefined) walk(node.props.children, visit)
}
const findInput = tree => {
  let found
  walk(tree, node => { if (found === undefined && node !== null && typeof node === 'object' && node.type === 'input') found = node })
  return found
}
const cards = tree => {
  const list = []
  walk(tree, node => { if (node !== null && typeof node === 'object' && node.props && node.props['data-column'] !== undefined) list.push(node) })
  return list
}
const press = (key, extra = {}) => {
  const handler = handlers[handlers.length - 1]
  if (handler === undefined) throw new Error('no keydown handler registered')
  handler({ key, target: { tagName: 'DIV' }, preventDefault () {}, stopPropagation () {}, ...extra })
}

let tree = render()
const input = findInput(tree)
const focusCalls = []
let searched = 0
input.props.ref.current = { focus () { focusCalls.push(true) }, select () { searched += 1 } }
press('/')
console.log('slash focuses search:', focusCalls.length === 1, searched === 1)

tree = render()
press('j')
tree = render()
const rowEls = []
walk(tree, node => { if (node !== null && typeof node === 'object' && typeof node.type === 'function' && node.type.name === 'SessionRow') rowEls.push(node) })
console.log('DEBUG row elements:', rowEls.length, rowEls.map(n => [n.props.row && n.props.row.id, n.props.selected]))
let list = cards(tree)
const selected = list.filter(card => String(card.props.style.outline).includes('2px'))
console.log('j selects first card:', selected.length === 1 && String(selected[0].props['aria-label']).includes('alpha'))
press('j')
tree = render()
list = cards(tree)
const outline = list.filter(card => String(card.props.style.outline).includes('2px'))
console.log('second j selects beta:', outline.length === 1 && String(outline[0].props['aria-label']).includes('beta'))
press('k')
tree = render()
list = cards(tree)
const back = list.filter(card => String(card.props.style.outline).includes('2px'))
console.log('k returns to alpha:', back.length === 1 && String(back[0].props['aria-label']).includes('alpha'))
press('Enter')
console.log('Enter opens selected session:', opened.join() === 'A')
press('Escape')
tree = render()
list = cards(tree)
console.log('Esc clears selection:', list.every(card => !String(card.props.style.outline).includes('2px')))

const ok = focusCalls.length === 1 && selected.length === 1 && outline.length === 1 && back.length === 1 && opened.join() === 'A'
if (!ok) { console.error('FAIL board keys'); process.exit(1) }
console.log('PASS board-keys')
process.exit(0)
