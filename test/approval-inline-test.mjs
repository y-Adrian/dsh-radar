import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()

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

globalThis.window = { __ModuleLoader__: { load (mod) { globalThis.loaded = mod } }, innerWidth: 1280, innerHeight: 800, addEventListener () {}, removeEventListener () {} }
globalThis.document = { addEventListener () {}, removeEventListener () {} }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}

let fetchMode = 'detail'
let fetchPayload = { command: 'ls -la', description: '列出目录' }
globalThis.fetch = async () => {
  if (fetchMode === 'none') return { ok: false, status: 404, json: async () => ({}) }
  return { ok: true, status: 200, json: async () => ({ callId: 'c1', name: 'Bash', arguments: JSON.stringify(fetchPayload) }) }
}

let src = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
src = src.replace("    return {\n      inject: ['slots', 'locale'],", "    globalThis.__boardInternals = { ApprovalEntry, describeToolCall }\n    return {\n      inject: ['slots', 'locale'],")
;(0, eval)(src)
const run = globalThis.loaded.factory(fakeRequire, {})
run.apply({
  slots: { inject (n, f) { f() }, register () {} },
  locale: { register () {}, bind: () => key => key },
  get: () => undefined,
  effect: fn => run.effects.push(fn),
})
const { ApprovalEntry } = globalThis.__boardInternals
const t = key => key

const render = (props) => {
  hookIndex = 0
  effects = []
  const out = ApprovalEntry(props)
  for (const fn of effects) fn()
  return out
}
const collect = node => {
  const texts = []
  const buttons = []
  const visit = n => {
    if (n === null || n === undefined || typeof n === 'boolean') return
    if (typeof n === 'string' || typeof n === 'number') { texts.push(String(n)); return }
    if (Array.isArray(n)) { n.forEach(visit); return }
    if (n.type === 'button') buttons.push(n)
    if (n.props && n.props.children !== undefined) visit(n.props.children)
  }
  visit(node)
  return { texts, buttons }
}

const approval = { key: 'k1', toolName: 'Bash', callId: 'c1', sessionId: 'A', answer: async () => {}, reason: 'Approve the command' }
const row = { id: 'A', title: 'alpha' }

fetchMode = 'detail'
let tree = render({ t, row, approval })
await new Promise(r => setImmediate(r))
tree = render({ t, row, approval })
await new Promise(r => setImmediate(r))
tree = render({ t, row, approval })
let out = collect(tree)
const flat = out.texts.join(' | ')
console.log('inline summary:', flat.includes('approvalDoCommandls -la'))
console.log('inline note:', flat.includes('列出目录'))
console.log('reason suppressed:', !flat.includes('Approve the command'))

fetchMode = 'none'
slots = []
await new Promise(r => setImmediate(r))
tree = render({ t, row: { id: 'B', title: 'beta' }, approval: { ...approval, callId: 'c2', reason: 'Approve the command' } })
await new Promise(r => setImmediate(r))
tree = render({ t, row: { id: 'B', title: 'beta' }, approval: { ...approval, callId: 'c2', reason: 'Approve the command' } })
out = collect(tree)
console.log('fallback reason:', out.texts.join(' | ').includes('Approve the command'))
const rejectButton = out.buttons.find(b => b.props.children === 'approvalReject')
let answered = null
await tree && rejectButton.props.onClick({ stopPropagation () {} })
console.log('buttons intact:', out.buttons.length >= 2)

// plugin_manager style args from a real session log
fetchMode = 'detail'
fetchPayload = { action: 'install_bundle', target: '/Users/debris/cursor/AI-Advanced/dsh-forknote-branch' }
slots = []
await new Promise(r => setImmediate(r))
tree = render({ t, row: { id: 'C', title: 'cursor' }, approval: { key: 'k3', toolName: 'plugin_manager', callId: 'c3', sessionId: 'C', answer: async () => {}, reason: 'plugin_manager' } })
await new Promise(r => setImmediate(r))
tree = render({ t, row: { id: 'C', title: 'cursor' }, approval: { key: 'k3', toolName: 'plugin_manager', callId: 'c3', sessionId: 'C', answer: async () => {}, reason: 'plugin_manager' } })
out = collect(tree)
const pluginFlat = out.texts.join(' | ')
console.log('plugin summary:', pluginFlat.includes('/Users/debris/cursor/AI-Advanced/dsh-forknote-branch'))
console.log('plugin permission line:', pluginFlat.includes('permPlugin'))
console.log('plugin reason suppressed:', !pluginFlat.includes('reason'))
console.log('plugin flat:', pluginFlat)
