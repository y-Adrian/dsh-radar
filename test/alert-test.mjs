import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()

const src = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
let loaded
let slots = []
let hookIndex = 0
let effects = []
const hookShim = {
  createElement: React.createElement,
  Fragment: React.Fragment,
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useEffect (fn) { outerEffects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}
let outerEffects = []
const fakeReact = { ...React, ...hookShim }
const fakeRequire = name => {
  if (name === 'react') return fakeReact
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
globalThis.window = { __ModuleLoader__: { load (mod) { loaded = mod } } }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}

// minimal AudioContext recorder
const audio = { starts: 0, contexts: 0 }
class FakeAudioContext {
  constructor () { audio.contexts++; this.state = 'running'; this.currentTime = 0; this.destination = {} }
  createGain () {
    return { gain: { setValueAtTime () {}, exponentialRampToValueAtTime () {} }, connect () {} }
  }
  createOscillator () {
    return {
      type: 'sine',
      frequency: { setValueAtTime () {} },
      connect () {},
      start () { audio.starts++ },
      stop () {},
    }
  }
  resume () { return Promise.resolve() }
}
globalThis.window.AudioContext = FakeAudioContext

;(0, eval)(src)
const run = loaded.factory(fakeRequire, { offsetWidth: 0, offsetHeight: 0 })
const registrations = []
const ctx = {
  slots: { inject (name, fn) { fn() }, register (def, component) { registrations.push({ ...def, component }) } },
  locale: { register () {}, bind: () => key => key },
}
run.apply({ ...ctx, get: () => undefined, inject: (names, fn) => fn({ effect (fn) { run.effects.push(fn) } }), effect: (fn) => run.effects.push(fn) })

const alertReg = registrations.find(r => r.id === 'session-board-approval-alert')
if (!alertReg) { console.error('NO ALERT REG', registrations.map(r => r.id)); process.exit(1) }
const Alert = alertReg.component

const render = statusesMap => {
  hookIndex = 0
  outerEffects = []
  const props = { useSessionStatus: sel => sel(statusesMap) }
  const out = Alert(props)
  for (const effect of outerEffects) effect()
  return out
}

const approval = key => ({ kind: 'approval', pendingInteraction: { kind: 'approval', key } })
const mapOf = obj => new Map(Object.entries(obj))

render(mapOf({ A: { running: true } }))                       // mount, nothing pending
console.log('after mount starts:', audio.starts, '(expect 0)')
render(mapOf({ A: approval('call-1') }))                      // first approval
console.log('after first approval starts:', audio.starts, '(expect 2)')
render(mapOf({ A: approval('call-1'), B: { running: false } })) // same approval, no chime
console.log('after same approval starts:', audio.starts, 'unchanged (expect 2)')
render(mapOf({ A: approval('call-1'), B: approval('call-2') })) // second approval chimes
console.log('after second approval starts:', audio.starts, '(expect 4)')
render(mapOf({ A: approval('call-1'), B: approval('call-2'), C: { kind: 'question', pendingInteraction: { kind: 'question', key: 'q-1' } } }))
console.log('question does not chime, starts:', audio.starts, '(expect 4)')
