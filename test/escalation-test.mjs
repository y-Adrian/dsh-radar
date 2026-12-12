// Sandbox escalation approvals must say what scope grows and which path is asked for.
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
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ callId: 'c1', name: 'Bash', arguments: JSON.stringify({ command: 'rm -rf build' }) }) })

let src = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
src = src.replace("    return {\n      inject: ['slots', 'locale'],", "    globalThis.__boardInternals = { ApprovalEntry }\n    return {\n      inject: ['slots', 'locale'],")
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

const render = async approval => {
  hookIndex = 0
  effects = []
  let tree = ApprovalEntry({ t, row: { id: 'A', title: 'alpha' }, approval })
  for (const fn of effects) fn()
  await new Promise(resolve => setImmediate(resolve))
  hookIndex = 0
  effects = []
  tree = ApprovalEntry({ t, row: { id: 'A', title: 'alpha' }, approval })
  for (const fn of effects) fn()
  const texts = []
  const buttons = []
  const visit = n => {
    if (n === null || n === undefined || typeof n === 'boolean') return
    if (typeof n === 'string' || typeof n === 'number') { texts.push(String(n)); return }
    if (Array.isArray(n)) { n.forEach(visit); return }
    if (n.type === 'button') buttons.push(n)
    if (n.props && n.props.children !== undefined) visit(n.props.children)
  }
  visit(tree)
  return { flat: texts.join(' | '), buttons }
}

const make = reason => ({ key: 'k', toolName: 'Bash', callId: 'c1', sessionId: 'A', answer: async () => {}, reason })

let out = await render(make('escalate sandbox to danger-full-access for /Users/debris/project'))
console.log('sandbox mode spelled out:', out.flat.includes('permSandbox → sandboxModeFullAccess'))
console.log('target path shown:', out.flat.includes('escalationTargetlabelSeparator/Users/debris/project'))
console.log('scope explained:', out.flat.includes('escalationExplain'))
console.log('actions intact:', out.buttons.length >= 2)

out = await render(make('escalate sandbox to workspace-write for /tmp'))
console.log('workspace-write mode:', out.flat.includes('sandboxModeWorkspaceWrite'))
