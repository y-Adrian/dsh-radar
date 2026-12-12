// Desktop reminders: while the tab is hidden, a background Session that starts
// waiting for the user (approval / question / plan review) raises a system
// Notification; the first pass after load stays silent.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const src = raw.replace("    return {\n      inject: ['slots', 'locale'],", "    globalThis.__boardInternals = { BoardPage }\n    return {\n      inject: ['slots', 'locale'],")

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
globalThis.window = {
  __ModuleLoader__: { load (mod) { loaded = mod } },
  innerWidth: 1280, innerHeight: 800,
  addEventListener () {}, removeEventListener () {},
  localStorage: { getItem: () => null, setItem: () => {} },
  dispatchEvent () {}, requestAnimationFrame: fn => { fn(); return 0 }, cancelAnimationFrame: () => {},
}
globalThis.document = { hidden: true, addEventListener () {}, removeEventListener () {}, createElement: () => ({ style: {}, dataset: {}, appendChild () {}, remove () {}, setAttribute () {}, textContent: '' }), head: { appendChild () {} } }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.setTimeout = () => 0
globalThis.clearTimeout = () => {}
globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) })
;(0, eval)(src)
loaded.factory(name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}, {})

const BoardPage = globalThis.__boardInternals.BoardPage
const t = key => key
const sessions = { phase: 'ready', ids: ['A'], byId: { A: { displayTitle: 'alpha', cwd: '/w/a', updatedAt: 1000, blank: false } } }
const statuses = new Map([['A', { running: true }]])
const props = { t, useSessions: sel => sel(sessions), useSessionStatus: sel => sel(statuses), openSession: () => {}, sessionId: 'A' }

const cleanups = []
const render = () => {
  hookIndex = 0
  effects = []
  const tree = BoardPage(props)
  for (const fn of cleanups) { try { fn() } catch {} }
  cleanups.length = 0
  for (const fn of effects) { const result = fn(); if (typeof result === 'function') cleanups.push(result) }
  return tree
}

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }

render() // first pass: establishes the baseline, must stay silent
check('first pass silent', shown.length === 0)

statuses.set('A', { running: true, pendingInteraction: { key: 'k1', kind: 'approval' } })
render()
check('approval notified', shown.length === 1 && shown[0].title === 'notifyApproval' && shown[0].body === 'alpha')
check('tag per session', shown[0].tag === 'dsh-radar:A')

statuses.set('A', { running: true, pendingInteraction: { key: 'k2', kind: 'question' } })
render()
check('question notified once', shown.length === 2 && shown[1].title === 'notifyQuestion')

statuses.set('A', { running: true })
render()
check('clearing pending stays silent', shown.length === 2)

console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
