// A session that stops running with unread output plays a softer completion
// tone once; the notice can be turned off with localStorage
// dsh-session-board:notify-done = "0".
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__boardInternals = { ApprovalAlert }\n${ANCHOR}`)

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

const tones = []
class FakeAudioContext {
  constructor () { this.state = 'running'; this.currentTime = 0; this.destination = {} }
  createGain () { return { gain: { setValueAtTime () {}, exponentialRampToValueAtTime () {} }, connect () {} } }
  createOscillator () {
    const tone = { type: 'sine', frequency: { value: 0, setValueAtTime (value) { tone.frequency.value = value; tones.push(value) } }, connect () {}, start () {}, stop () {} }
    return tone
  }
  resume () { return Promise.resolve() }
}

const store = {}
let notifyDone = '1'
let loaded
globalThis.window = {
  __ModuleLoader__: { load (mod) { loaded = mod } },
  innerWidth: 1280,
  AudioContext: FakeAudioContext,
  addEventListener () {},
  removeEventListener () {},
  localStorage: { getItem: key => (key === 'dsh-session-board:notify-done' ? notifyDone : (key in store ? store[key] : null)), setItem: (key, value) => { store[key] = value } },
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
const ApprovalAlert = globalThis.__boardInternals.ApprovalAlert
if (typeof ApprovalAlert !== 'function') {
  console.error('FAIL  ApprovalAlert not exposed')
  process.exit(1)
}

let statuses = new Map([['A', { running: true }], ['B', { running: true }]])
const props = { useSessionStatus: sel => sel(statuses) }
const render = () => {
  hookIndex = 0
  effects.length = 0
  ApprovalAlert(props)
  for (const fn of effects) fn()
}

// Baseline pass: running sessions are recorded, nothing rings.
render()
if (tones.length !== 0) {
  console.error('FAIL  the baseline render must stay silent, got tones', tones)
  process.exit(1)
}

// A finishes with unread output: the completion tone (roughly 659/523 Hz) rings.
statuses = new Map([['A', { running: false, completionUnread: true }], ['B', { running: true }]])
render()
const completion = tones.filter(freq => Math.abs(freq - 659.25) < 1 || Math.abs(freq - 523.25) < 1)
if (completion.length < 2) {
  console.error('FAIL  no completion tone for a finished unread session, got', tones)
  process.exit(1)
}

// The same completion must not ring twice on the next tick.
const before = tones.length
render()
if (tones.length !== before) {
  console.error('FAIL  completion tone repeated for the same session')
  process.exit(1)
}

// Opting out keeps the alert silent.
notifyDone = '0'
tones.length = 0
statuses = new Map([['C', { running: true }]])
render()
statuses = new Map([['C', { running: false, completionUnread: true }]])
render()
if (tones.length !== 0) {
  console.error('FAIL  notify-done=0 must silence the completion tone, got', tones)
  process.exit(1)
}

console.log('PASS  chime-test.mjs  (completion tone once, opt-out respected)')
