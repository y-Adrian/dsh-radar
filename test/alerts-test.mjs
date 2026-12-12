// The header alert menu: completion/approval chime toggles and the stalled
// threshold are persisted, and the approval chime is silenced by the flag.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__boardInternals = { BoardPage, ApprovalAlert, stallMs, doneNotifyEnabled, approvalNotifyEnabled }\n${ANCHOR}`)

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

const store = {}
const tones = []
class FakeAudioContext {
  constructor () { this.state = 'running'; this.currentTime = 0; this.destination = {} }
  createGain () { return { gain: { setValueAtTime () {}, exponentialRampToValueAtTime () {} }, connect () {} } }
  createOscillator () {
    const tone = { type: 'sine', frequency: { setValueAtTime (v) { tones.push(v) } }, connect () {}, start () {}, stop () {} }
    return tone
  }
  resume () { return Promise.resolve() }
}

let loaded
globalThis.window = {
  __ModuleLoader__: { load (mod) { loaded = mod } },
  innerWidth: 1280,
  AudioContext: FakeAudioContext,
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
;(0, eval)(src)
loaded.factory(fakeRequire, {})
const { BoardPage, ApprovalAlert, stallMs, doneNotifyEnabled, approvalNotifyEnabled } = globalThis.__boardInternals

const t = key => key
const sessions = { phase: 'ready', ids: ['A'], byId: { A: { displayTitle: 'alpha', cwd: '/w', updatedAt: 1000, blank: false } } }
const statuses = new Map([['A', { running: true }]])
const render = () => {
  hookIndex = 0
  effects = []
  const tree = BoardPage({ t, useSessions: sel => sel(sessions), useSessionStatus: sel => sel(statuses), openSession: () => {}, sessionId: 'A' })
  for (const fn of effects) fn()
  return tree
}
const walk = (node, visit) => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') { visit({ text: String(node) }); return }
  if (Array.isArray(node)) { node.forEach(child => walk(child, visit)); return }
  if (typeof node.type === 'function') { walk(node.type(node.props), visit); return }
  visit(node)
  if (node.props && node.props.children !== undefined) walk(node.props.children, visit)
}
const findByTitle = (tree, title) => {
  let found
  walk(tree, node => { if (found === undefined && node !== null && typeof node === 'object' && node.props && node.props.title === title) found = node })
  return found
}
const findByText = (tree, text) => {
  let found
  walk(tree, node => { if (found === undefined && node !== null && typeof node === 'object' && node.props && node.props.children === text) found = node })
  return found
}
const textOf = node => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node.props && node.props.children !== undefined) return textOf(node.props.children)
  return ''
}
const findButtonWithText = (tree, text) => {
  let found
  walk(tree, node => {
    if (found !== undefined || node === null || typeof node !== 'object' || !node.props) return
    if (node.type === 'button' && textOf(node).includes(text)) found = node
  })
  return found
}

// open the menu
let tree = render()
findByTitle(tree, 'alerts').props.onClick()
tree = render()
if (findByText(tree, 'alertsTitle') === undefined) { console.error('FAIL menu did not open'); process.exit(1) }

// stalled threshold choice
const choice = findButtonWithText(tree, '30alertsMinutes')
if (choice === undefined) { console.error('FAIL stall choice missing'); process.exit(1) }
choice.props.onClick()
if (store['dsh-radar:stall-minutes'] !== '30') { console.error('FAIL stall setting not stored'); process.exit(1) }
if (stallMs() !== 30 * 60_000) { console.error('FAIL stallMs not applied', stallMs()); process.exit(1) }

// chime toggles
findButtonWithText(tree, 'alertsDone').props.onClick()
if (store['dsh-radar:notify-done'] !== '0' || doneNotifyEnabled() !== false) { console.error('FAIL done toggle'); process.exit(1) }
findButtonWithText(tree, 'alertsApproval').props.onClick()
if (store['dsh-radar:notify-approval'] !== '0' || approvalNotifyEnabled() !== false) { console.error('FAIL approval toggle'); process.exit(1) }

// approval chime respects the flag
const runAlert = alertStatuses => {
  hookIndex = 0
  effects = []
  ApprovalAlert({ useSessionStatus: sel => sel(alertStatuses) })
  for (const fn of effects) fn()
}
const baseline = new Map([['A', { running: true }]])
const waiting = new Map([['A', { running: true, pendingInteraction: { key: 'ap:1', kind: 'approval' } }]])
tones.length = 0
slots = []
runAlert(baseline)
runAlert(waiting)
runAlert(waiting) // muted by dsh-radar:notify-approval=0
if (tones.length !== 0) { console.error('FAIL muted approval chime still played', tones.length); process.exit(1) }
store['dsh-radar:notify-approval'] = '1'
const waiting2 = new Map([['A', { running: true, pendingInteraction: { key: 'ap:2', kind: 'approval' } }]])
runAlert(waiting2)
if (tones.length === 0) { console.error('FAIL enabled approval chime did not play'); process.exit(1) }

console.log(JSON.stringify({ stallMinutes: 30, doneSound: doneNotifyEnabled(), approvalSound: approvalNotifyEnabled(), chimeTones: tones.length }))
// Activity-driven paths can leave a debounce timer scheduled; the assertions
// are done, so exit without waiting for any dangling timers.
process.exit(0)

