// Refresh is push-driven: a session-list snapshot whose updatedAt/running moved
// schedules one debounced host fetch; a hidden tab defers to visibilitychange;
// a safety poll only covers missed pushes.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__boardInternals = { usePersisted }\n${ANCHOR}`)

// ---- Fake timers -------------------------------------------------------
let now = 0
let nextId = 1
const timers = new Map()
const setTimeoutShim = (fn, delay) => {
  const id = nextId++
  timers.set(id, { fn, due: now + delay })
  return id
}
const clearTimeoutShim = id => { timers.delete(id) }
const advance = async ms => {
  now += ms
  let fired = true
  while (fired) {
    fired = false
    for (const [id, timer] of [...timers].sort((a, b) => a[1].due - b[1].due)) {
      if (timer.due <= now) {
        timers.delete(id)
        fired = true
        timer.fn()
        await flush()
      }
    }
  }
}
const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve() }

// ---- Hook shim ---------------------------------------------------------
let slots = []
let hookIndex = 0
let cleanupList = []
let effects = []
const shim = {
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect (fn) { effects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}

const listeners = {}
const doc = {
  hidden: false,
  addEventListener (type, fn) { (listeners[type] ??= new Set()).add(fn) },
  removeEventListener (type, fn) { listeners[type]?.delete(fn) },
}

let fetchCount = 0
let fetchPayload = { sessions: [{ id: 'A', updatedAt: 1 }] }
globalThis.fetch = async () => {
  fetchCount += 1
  return { ok: true, json: async () => fetchPayload }
}
let loaded
globalThis.window = {
  __ModuleLoader__: { load (mod) { loaded = mod } },
  innerWidth: 1280,
  addEventListener () {},
  removeEventListener () {},
  localStorage: { getItem: () => null, setItem: () => {} },
}
globalThis.document = doc
globalThis.setTimeout = setTimeoutShim
globalThis.clearTimeout = clearTimeoutShim
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
;(0, eval)(src)
const fakeRequire = name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
loaded.factory(fakeRequire, {})
const usePersisted = globalThis.__boardInternals.usePersisted
if (typeof usePersisted !== 'function') {
  console.error('FAIL  usePersisted not exposed')
  process.exit(1)
}

const snapshot = (updatedAt, running = true) => ({
  phase: 'ready',
  ids: ['A'],
  byId: { A: { id: 'A', updatedAt, running } },
})

const render = sessions => {
  for (const cleanup of cleanupList) cleanup()
  cleanupList = []
  effects = []
  hookIndex = 0
  usePersisted(sessions, true)
  for (const fn of effects) {
    const cleanup = fn()
    if (typeof cleanup === 'function') cleanupList.push(cleanup)
  }
}

render(snapshot(1))
await flush()
if (fetchCount !== 1) { console.error('FAIL  initial render must fetch once, got', fetchCount); process.exit(1) }
if (slots[0].phase !== 'ready') { console.error('FAIL  state did not become ready:', slots[0].phase); process.exit(1) }

// An activity burst (updatedAt moved) has NOT fired yet: debounce coalesces it.
render(snapshot(2))
await flush()
if (fetchCount !== 1) { console.error('FAIL  refetch must wait for the debounce, got', fetchCount); process.exit(1) }
await advance(700)
if (fetchCount !== 2) { console.error('FAIL  activity did not trigger a refetch, got', fetchCount); process.exit(1) }

// Hidden tab: the burst is recorded but no request goes out.
doc.hidden = true
render(snapshot(3))
await advance(700)
if (fetchCount !== 2) { console.error('FAIL  hidden tab must not fetch, got', fetchCount); process.exit(1) }
doc.hidden = false
for (const fn of listeners.visibilitychange ?? []) fn()
await flush()
if (fetchCount !== 3) { console.error('FAIL  visibilitychange did not catch up, got', fetchCount); process.exit(1) }

// The safety poll still refreshes when pushes stop arriving.
await advance(30_000)
if (fetchCount !== 4) { console.error('FAIL  safety poll missing, got', fetchCount); process.exit(1) }

console.log('PASS  activity-test.mjs  (debounced push refresh, hidden defer, safety poll)')
