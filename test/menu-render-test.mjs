import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()

const listeners = {}
const fakeWindow = {
  __ModuleLoader__: { load (mod) { globalThis.loaded = mod } },
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener (name, fn) { (listeners[name] = listeners[name] || []).push(fn) },
  removeEventListener () {},
  dispatchEvent (event) { for (const fn of listeners[event.type] || []) fn(event) },
  AudioContext: class {},
  localStorage: { getItem: () => null, setItem: () => {} },
}
globalThis.window = fakeWindow
globalThis.document = { addEventListener () {}, removeEventListener () {} }
globalThis.Node = class Node {}
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.fetch = async () => ({
  ok: true,
  status: 200,
  json: async () => ({ callId: 'c1', name: 'Bash', arguments: JSON.stringify({ command: 'ls -la', description: '列出目录' }) }),
})

const src = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
let slots = []
let hookIndex = 0
let effects = []
const shim = {
  createElement: React.createElement,
  Fragment: React.Fragment,
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useEffect (fn) { effects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}
const fakeReact = { ...React, ...shim }
const fakeRequire = name => {
  if (name === 'react') return fakeReact
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
;(0, eval)(src)
const run = globalThis.loaded.factory(fakeRequire, {})
const registrations = []
run.apply({
  slots: { inject (n, f) { f() }, register (def, component) { registrations.push({ ...def, component }) } },
  locale: { register () {}, bind: () => key => key },
  get: () => undefined,
  inject: (n, f) => f({ effect (fn) { run.effects.push(fn) } }),
  effect: fn => run.effects.push(fn),
})
const overlay = registrations.find(r => r.id === 'session-board-approval-menu').component
const t = key => key

const render = () => {
  hookIndex = 0
  effects = []
  const out = overlay({ t })
  for (const fn of effects) fn()
  return out
}

render() // mount: registers the MENU_EVENT listener
const approval = { key: 'k1', toolName: 'Bash', callId: 'c1', answerable: true, answer: async () => {} }
fakeWindow.dispatchEvent({ type: 'dsh-session-board:approval-menu', detail: { approval, sessionId: 'A', sessionTitle: 'alpha', anchor: { left: 10, top: 10, right: 100, bottom: 40 }, anchorElement: null } })
render()
await new Promise(resolve => setImmediate(resolve))
let tree = render()
await new Promise(resolve => setImmediate(resolve))
tree = render()
await new Promise(resolve => setImmediate(resolve))
tree = render()

const texts = []
const pres = []
const visit = node => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') { texts.push(String(node)); return }
  if (Array.isArray(node)) { node.forEach(visit); return }
  if (typeof node.type === 'function') { visit(node.type(node.props)); return }
  if (node.type === 'pre') pres.push([].concat(node.props.children).join(''))
  if (node.props && node.props.children !== undefined) visit(node.props.children)
}
visit(tree)
const flat = texts.join(' | ')
console.log('panel rendered:', tree !== null)
console.log('summary present:', flat.includes('approvalDoCommandls -la'))
console.log('description field:', flat.includes('列出目录'), '| command field:', flat.includes('approvalFieldCommand'))
console.log('raw hidden by default:', pres.length === 0)
console.log('TEXT:', flat.slice(0, 220))
