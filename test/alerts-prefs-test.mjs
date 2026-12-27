// Alert preferences: DND, muted workspaces, priority threshold, merged
// notifications and the pending-count title badge.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')

let slots = []
let hookIndex = 0
let effects = []
const shim = {
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect (fn) { effects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}
const shown = []
class FakeNotification {
  static permission = 'granted'
  constructor (title, options) { shown.push({ title, body: options && options.body, tag: options && options.tag }) }
}
globalThis.Notification = FakeNotification
let loaded
const store = new Map()
globalThis.window = {
  __ModuleLoader__: { load (mod) { loaded = mod } },
  innerWidth: 1280, innerHeight: 800,
  addEventListener () {}, removeEventListener () {},
  localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
  dispatchEvent () {}, requestAnimationFrame: fn => { fn(); return 0 }, cancelAnimationFrame: () => {},
}
globalThis.document = { hidden: true, title: 'DSH', addEventListener () {}, removeEventListener () {}, createElement: () => ({ style: {}, dataset: {}, appendChild () {}, remove () {}, setAttribute () {}, textContent: '' }), head: { appendChild () {} } }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.setTimeout = () => 0
globalThis.clearTimeout = () => {}
globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) })
// Access BoardPage through the same eval scope trick used by the other tests.
const src = raw.replace("    return {\n      inject: ['slots', 'locale'],", "    globalThis.__boardInternals = { BoardPage }\n    return {\n      inject: ['slots', 'locale'],")
;(0, eval)(src)
loaded.factory(name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}, {})
const Board = globalThis.__boardInternals.BoardPage

const t = key => (key === 'notifyMergedTitle' ? 'notifyMergedTitle:{n}' : key)
const sessions = {
  phase: 'ready',
  ids: ['A', 'B'],
  byId: {
    A: { displayTitle: 'alpha', cwd: '/w/a', updatedAt: 1000, blank: false },
    B: { displayTitle: 'beta', cwd: '/w/b', updatedAt: 900, blank: false },
  },
}
let statuses = new Map([['A', { running: true }], ['B', { running: true }]])
const props = { t, useSessions: sel => sel(sessions), useSessionStatus: sel => sel(statuses), openSession: () => {}, sessionId: 'A' }

const cleanups = []
const render = () => {
  hookIndex = 0
  effects = []
  const tree = Board(props)
  for (const fn of cleanups) { try { fn() } catch {} }
  cleanups.length = 0
  for (const fn of effects) { const result = fn(); if (typeof result === 'function') cleanups.push(result) }
  return tree
}

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }

const fresh = (prefs, initialStatuses) => {
  for (const fn of cleanups) { try { fn() } catch {} }
  cleanups.length = 0
  slots = []
  hookIndex = 0
  effects = []
  shown.length = 0
  globalThis.document.title = 'DSH'
  store.clear()
  if (prefs !== undefined) store.set('dsh-radar:alert-prefs', JSON.stringify(prefs))
  statuses = new Map(initialStatuses)
  render()
}

// 1. DND suppresses notifications but the title badge still counts pending.
fresh({ dnd: true, muted: {}, maxPriority: 5 }, [['A', { running: true }], ['B', { running: true }]])
statuses.set('A', { running: true, pendingInteraction: { key: 'k1', kind: 'approval' } })
render()
check('dnd suppresses alerts', shown.length === 0)
check('dnd keeps title badge', globalThis.document.title === '⚠1 · DSH')

// 2. Muted workspace A is silent; workspace B still notifies.
fresh({ dnd: false, muted: { a: true }, maxPriority: 5 }, [['A', { running: true }], ['B', { running: true }]])
statuses.set('A', { running: true, pendingInteraction: { key: 'k2', kind: 'approval' } })
render()
check('muted workspace silent', shown.length === 0)
statuses.set('B', { running: true, pendingInteraction: { key: 'k3', kind: 'approval' } })
render()
check('other workspace notifies', shown.length === 1 && shown[0].body === 'beta' && shown[0].title === 'notifyApproval')

// 3. Priority threshold: approval (P0) passes maxPriority 1, question (P2) does not.
fresh({ dnd: false, muted: {}, maxPriority: 1 }, [['A', { running: true }], ['B', { running: true }]])
statuses.set('A', { running: true, pendingInteraction: { key: 'k4', kind: 'approval' } })
render()
check('top priority still notifies', shown.length === 1)
statuses.set('B', { running: true, pendingInteraction: { key: 'k5', kind: 'question' } })
render()
check('low priority suppressed', shown.length === 1)

// 4. Two events in one pass merge into one notification; badge counts both.
fresh({ dnd: false, muted: {}, maxPriority: 5 }, [['A', { running: true }], ['B', { running: true }]])
statuses.set('A', { running: true, pendingInteraction: { key: 'k6', kind: 'approval' } })
statuses.set('B', { running: true, pendingInteraction: { key: 'k7', kind: 'approval' } })
render()
check('merged into one notification', shown.length === 1 && shown[0].title === 'notifyMergedTitle:2' && shown[0].tag === 'dsh-radar:batch')
check('merged body lists both', shown.length === 1 && shown[0].body === 'notifyApproval: alpha\nnotifyApproval: beta')
check('merged badge count', globalThis.document.title === '⚠2 · DSH')

// 5. Clearing pending restores the title.
statuses.set('A', { running: true })
statuses.set('B', { running: true })
render()
check('title restored when nothing pending', globalThis.document.title === 'DSH')

console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
