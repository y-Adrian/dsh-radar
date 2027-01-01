// Completed-but-unviewed sessions (DSH completionUnread) must stay in Done,
// even when the board never watched them transition from running.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__doneUnreadInternals = { BoardPage, rowIsDone, matches, buildRows }\n${ANCHOR}`)

let slots = []
let hookIndex = 0
let effects = []
const shim = {
  useState (init) {
    const i = hookIndex++
    if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init
    return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value }]
  },
  useRef (init) {
    const i = hookIndex++
    if (!(i in slots)) slots[i] = { current: init }
    return slots[i]
  },
  useEffect (fn) { effects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn },
}

const store = {}
const t = key => key
globalThis.window = {
  __ModuleLoader__: { load () {} },
  innerWidth: 1280,
  addEventListener () {},
  removeEventListener () {},
  localStorage: {
    getItem: key => (key in store ? store[key] : null),
    setItem: (key, value) => { store[key] = value },
  },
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
const { BoardPage, rowIsDone, matches, buildRows } = globalThis.__doneUnreadInternals

const sessions = {
  phase: 'ready',
  ids: ['A', 'B', 'C', 'D', 'E', 'F'],
  byId: {
    A: { displayTitle: 'alpha-unread', cwd: '/w', updatedAt: Date.now() - 30_000, blank: false },
    B: { displayTitle: 'beta-running', cwd: '/w', updatedAt: Date.now() - 20_000, blank: false },
    C: { displayTitle: 'gamma-idle', cwd: '/w', updatedAt: Date.now() - 10_000, blank: false },
    D: { displayTitle: 'delta-pending', cwd: '/w', updatedAt: Date.now() - 40_000, blank: false },
    E: { displayTitle: 'echo-unread', cwd: '/w', updatedAt: Date.now() - 50_000, blank: false },
    F: { displayTitle: 'foxtrot-approval-unread', cwd: '/w', updatedAt: Date.now() - 60_000, blank: false },
  },
}
const statuses = new Map([
  ['A', { running: false, completionUnread: true }],
  ['B', { running: true }],
  ['C', { running: false }],
  ['D', { running: false, pendingInteraction: { kind: 'question', answer: async () => {} } }],
  ['E', { running: false, completionUnread: true }],
  ['F', { running: false, completionUnread: true, pendingInteraction: { kind: 'approval', answer: async () => {} } }],
])
let opened = []
const props = {
  t,
  useSessions: sel => sel(sessions),
  useSessionStatus: sel => sel(statuses),
  openSession: id => { opened.push(id) },
  closePanel: () => {},
  setPanelParam: () => {},
}

function expand (node) {
  if (node === null || node === undefined || typeof node === 'boolean') return null
  if (typeof node === 'string' || typeof node === 'number') return node
  if (Array.isArray(node)) return node.map(expand)
  if (typeof node.type === 'function') return expand(node.type(node.props))
  if (node.props === undefined || node.props === null) return node
  const next = { ...node, props: { ...node.props } }
  if ('children' in node.props) next.props.children = expand(node.props.children)
  return next
}
function renderBoard (reset = true) {
  if (reset) { slots = []; effects = [] }
  hookIndex = 0
  effects = []
  return expand(BoardPage(props))
}
function textOf (node) {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).filter(Boolean).join(' ')
  return textOf(node.props && node.props.children)
}
function findAll (node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { node.forEach(child => findAll(child, predicate, out)); return out }
  if (predicate(node)) out.push(node)
  if (node.props && node.props.children !== undefined) findAll(node.props.children, predicate, out)
  return out
}
function sectionsOf (tree) {
  const map = {}
  for (const section of findAll(tree, node => node.type === 'section')) {
    const text = textOf(section)
    for (const key of ['kanbanDoing', 'kanbanReview', 'kanbanDone']) {
      if (text.includes(key)) map[key] = { node: section, text }
    }
  }
  return map
}
function findButton (tree, needle) {
  return findAll(tree, node => node.type === 'button' && textOf(node).includes(needle))[0] || null
}
function occurrences (text, needle) { return text.split(needle).length - 1 }
function assert (cond, msg) {
  if (!cond) { console.error('FAIL', msg); process.exit(1) }
}

// Pure model checks: DSH unread status and local markers both count as done,
// while live/pending states always win.
const rows = buildRows(sessions, statuses, { byId: {} })
const byId = Object.fromEntries(rows.map(row => [row.id, row]))
assert(byId.A.unread === true && byId.E.unread === true, 'buildRows exposes completionUnread')
assert(rowIsDone(byId.A) && rowIsDone({ finished: true }), 'unread and local marker both count as done')
assert(!rowIsDone(byId.B) && !rowIsDone(byId.C) && !rowIsDone(byId.D) && !rowIsDone(byId.F), 'running, idle, pending, approval+unread are not done')
assert(matches(byId.A, 'status:done') && matches(byId.E, 'status:done'), 'status:done includes unread completed sessions')
assert(!matches(byId.B, 'status:done') && !matches(byId.D, 'status:done') && !matches(byId.F, 'status:done'), 'status:done excludes non-done rows')

// Default board: background-completed unread rows render inside Done.
let tree = renderBoard()
let sections = sectionsOf(tree)
assert(sections.kanbanDone !== undefined, 'Done section exists')
assert(sections.kanbanDone.text.includes('alpha-unread') && sections.kanbanDone.text.includes('echo-unread'), 'unread completed rows appear in Done')
assert(occurrences(sections.kanbanDone.text, 'alpha-unread') === 1, 'unread row appears exactly once')
assert(sections.kanbanDone.text.includes('kanbanDone') && /\b2\b/.test(sections.kanbanDone.text), 'Done count is 2')
assert(!sections.kanbanDone.text.includes('gamma-idle') && !sections.kanbanDone.text.includes('beta-running') && !sections.kanbanDone.text.includes('foxtrot-approval-unread'), 'non-done rows are not in Done')
assert(sections.kanbanDoing.text.includes('beta-running') && !sections.kanbanDoing.text.includes('alpha-unread'), 'running row stays in Doing')
assert(sections.kanbanReview.text.includes('delta-pending') && sections.kanbanReview.text.includes('foxtrot-approval-unread'), 'pending approval stays in Needs you even with completionUnread')
let doneToggle = findButton(tree, 'doneHide')
assert(doneToggle !== null && textOf(doneToggle).includes('(2)'), 'Done toggle counts server-unread rows')

// Opening a row is still delegated to the host session opener.
const openButtons = findAll(tree, node => node.type === 'button' && textOf(node) === 'open')
assert(openButtons.length > 0, 'open buttons exist')
openButtons[0].props.onClick({ stopPropagation () {}, preventDefault () {} })
assert(opened.length === 1, 'open click calls openSession')

// Hide Done works for both local markers and server-unread rows.
doneToggle.props.onClick()
assert(store['dsh-radar:done-visible'] === '0', 'hide toggle persists')
tree = renderBoard(false)
sections = sectionsOf(tree)
assert(!sections.kanbanDone.text.includes('alpha-unread') && !sections.kanbanDone.text.includes('echo-unread'), 'hidden Done hides unread rows')
assert(sections.kanbanDoing.text.includes('beta-running'), 'hiding Done keeps active columns')
doneToggle = findButton(tree, 'doneHidden')
assert(doneToggle !== null && textOf(doneToggle).includes('(2)'), 'hidden Done toggle still reports count (2)')

// An explicit status:done search still reveals hidden completed rows.
const searchInput = findAll(tree, node => node.type === 'input' && node.props.placeholder === 'searchPlaceholder')[0]
assert(searchInput !== undefined, 'search input exists')
searchInput.props.onChange({ target: { value: 'status:done' } })
tree = renderBoard(false)
sections = sectionsOf(tree)
assert(sections.kanbanDone.text.includes('alpha-unread') && sections.kanbanDone.text.includes('echo-unread'), 'status:done search reveals hidden Done rows')
findAll(tree, node => node.type === 'input' && node.props.placeholder === 'searchPlaceholder')[0].props.onChange({ target: { value: '' } })
tree = renderBoard(false)
doneToggle = findButton(tree, 'doneHidden')
assert(doneToggle !== null && textOf(doneToggle).includes('(2)'), 'Done still hidden after clearing search')
doneToggle.props.onClick()
assert(store['dsh-radar:done-visible'] === '1', 'show toggle persists back')
tree = renderBoard(false)
sections = sectionsOf(tree)
assert(sections.kanbanDone.text.includes('alpha-unread') && sections.kanbanDone.text.includes('echo-unread'), 'Done rows come back after showing')

// Clearing local markers must not erase real DSH unread state.
store['dsh-radar:finished'] = JSON.stringify({ A: Date.now(), C: Date.now() })
tree = renderBoard()
sections = sectionsOf(tree)
assert(sections.kanbanDone.text.includes('alpha-unread') && sections.kanbanDone.text.includes('echo-unread') && sections.kanbanDone.text.includes('gamma-idle'), 'local marker + unread both render in Done')
assert(occurrences(sections.kanbanDone.text, 'alpha-unread') === 1, 'marker + unread does not duplicate the card')
doneToggle = findButton(tree, 'doneHide')
assert(textOf(doneToggle).includes('(3)'), 'Done count dedupes marker + unread (3 unique rows)')
const clear = findButton(tree, 'doneClear')
assert(clear !== null, 'clear button exists')
clear.props.onClick()
assert(store['dsh-radar:finished'] === '{}', 'clear removes local markers')
tree = renderBoard(false)
sections = sectionsOf(tree)
assert(!sections.kanbanDone.text.includes('gamma-idle'), 'local-only finished row leaves Done after clear')
assert(sections.kanbanDone.text.includes('alpha-unread') && sections.kanbanDone.text.includes('echo-unread'), 'server-unread rows remain Done after clearing local markers')
doneToggle = findButton(tree, 'doneHide')
assert(textOf(doneToggle).includes('(2)'), 'Done count after clear is 2')

// A stale local marker must not pull a running row out of Doing.
store['dsh-radar:finished'] = JSON.stringify({ B: Date.now() })
tree = renderBoard()
sections = sectionsOf(tree)
assert(sections.kanbanDoing.text.includes('beta-running'), 'running row wins over stale local done marker')
assert(!sections.kanbanDone.text.includes('beta-running'), 'stale marker does not place running row in Done')
doneToggle = findButton(tree, 'doneHide')
assert(textOf(doneToggle).includes('(2)'), 'stale running marker is not counted as done')

console.log('PASS done unread')
