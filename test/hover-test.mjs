import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const src = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')

const slots = []
let hookIndex = 0
let effects = []
const shim = {
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect (fn) { effects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}
const fakeReact = { ...React, ...shim }
let loaded
globalThis.window = {
  __ModuleLoader__: { load (mod) { loaded = mod } },
  innerWidth: 1280, innerHeight: 800,
  addEventListener () {}, removeEventListener () {},
  localStorage: { getItem: () => null, setItem: () => {} },
}
globalThis.document = { addEventListener () {}, removeEventListener () {} }
globalThis.Node = class Node {}
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ sessions: [] }) })

const fakeRequire = name => {
  if (name === 'react') return fakeReact
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
;(0, eval)(src)
const run = loaded.factory(fakeRequire, {})
const regs = []
run.apply({
  slots: { inject (n, f) { f() }, register (def, c) { regs.push({ ...def, component: c }) } },
  locale: { register () {}, bind: () => key => key },
  get: () => undefined,
  inject: (n, f) => f({ effect (fn) { run.effects.push(fn) } }),
  effect: fn => run.effects.push(fn),
})
const main = regs.find(r => r.name === 'main' && r.key === 'session-board')
const sessions = { phase: 'ready', ids: ['A', 'B'], byId: { A: { displayTitle: 'alpha-task', cwd: '/w', updatedAt: 1000 }, B: { displayTitle: 'beta-task', cwd: '/w', updatedAt: 2000 } } }
const statuses = new Map([['A', { running: true }], ['B', { running: true }]])
const t = key => key
const props = { t, useSessions: sel => sel(sessions), useSessionStatus: sel => sel(statuses), openSession: () => {}, sessionId: 'A' }

const render = (override) => {
  hookIndex = 0
  effects = []
  const out = main.component(override || props)
  for (const fn of effects) fn()
  return out
}

const findCards = tree => {
  const cards = []
  const visit = node => {
    if (node === null || node === undefined || typeof node === 'boolean') return
    if (Array.isArray(node)) { node.forEach(visit); return }
    if (typeof node.type === 'function') { visit(node.type(node.props)); return }
    if (node.props) {
      if (typeof node.props.onMouseEnter === 'function' && node.props.style && node.props.style.borderRadius === '10px' && node.props.style.padding === '10px 12px') {
        const texts = []
        const collect = n => {
          if (n === null || n === undefined || typeof n === 'boolean') return
          if (typeof n === 'string' || typeof n === 'number') { texts.push(String(n)); return }
          if (Array.isArray(n)) { n.forEach(collect); return }
          if (typeof n.type === 'function') { collect(n.type(n.props)); return }
          if (n.props && n.props.children !== undefined) collect(n.props.children)
        }
        collect(node.props.children)
        cards.push({ node, text: texts.join(' ') })
      }
    }
    if (node.props && node.props.children !== undefined) visit(node.props.children)
  }
  visit(tree)
  return cards
}

render()
let cards = findCards(render())
console.log('cards found:', cards.length, '| names:', cards.map(c => c.text).join(' ; '))
const beta = cards.find(c => c.text.includes('beta-task'))
console.log('beta initial bg:', beta && beta.node.props.style.background, '| shadow:', beta && beta.node.props.style.boxShadow)
beta.node.props.onMouseEnter()
let tree = render()
cards = findCards(tree)
const betaHovered = cards.find(c => c.text.includes('beta-task'))
console.log('beta hover bg:', betaHovered.node.props.style.background, '| shadow:', betaHovered.node.props.style.boxShadow, '| transform:', betaHovered.node.props.style.transform)
betaHovered.node.props.onMouseLeave()
tree = render()
cards = findCards(tree)
const betaLeft = cards.find(c => c.text.includes('beta-task'))
console.log('beta after leave bg:', betaLeft.node.props.style.background, '| shadow:', JSON.stringify(betaLeft.node.props.style.boxShadow))

const findApproval = tree => {
  const found = []
  const visit = node => {
    if (node === null || node === undefined || typeof node === 'boolean') return
    if (Array.isArray(node)) { node.forEach(visit); return }
    if (typeof node.type === 'function') { visit(node.type(node.props)); return }
    if (node.props && node.props.title === 'approvalOpenHint') found.push(node)
    if (node.props && node.props.children !== undefined) visit(node.props.children)
  }
  visit(tree)
  return found
}

render()
cards = findCards(render())
const alpha = cards.find(c => c.text.includes('alpha-task'))
console.log('alpha(current) initial bg:', alpha.node.props.style.background, '| shadow:', alpha.node.props.style.boxShadow)
alpha.node.props.onMouseEnter()
cards = findCards(render())
const alphaHovered = cards.find(c => c.text.includes('alpha-task'))
console.log('alpha(current) hover shadow:', alphaHovered.node.props.style.boxShadow, '| transform:', alphaHovered.node.props.style.transform, '| bg:', alphaHovered.node.props.style.background)
alphaHovered.node.props.onMouseLeave()
cards = findCards(render())
const alphaLeft = cards.find(c => c.text.includes('alpha-task'))
console.log('alpha(current) after leave shadow:', JSON.stringify(alphaLeft.node.props.style.boxShadow))

const approvalStatuses = new Map([
  ['A', { running: true }],
  ['B', { running: false, pendingInteraction: { key: 'k1', kind: 'approval', toolName: 'Bash', answerable: true, answer: async () => {} } }],
])
const approvalProps = { ...props, useSessionStatus: sel => sel(approvalStatuses) }

render(approvalProps)
const rowsWithApproval = findCards(render(approvalProps))
const approval = findApproval(render(approvalProps))
console.log('approval entries:', approval.length)
if (approval.length > 0) {
  const before = approval[0].props.style.background
  approval[0].props.onMouseEnter()
  const hover = findApproval(render(approvalProps))
  console.log('approval hover bg:', before, '->', hover[0].props.style.background, '| shadow:', hover[0].props.style.boxShadow)
  hover[0].props.onMouseLeave()
  const left = findApproval(render(approvalProps))
  console.log('approval after leave bg:', left[0].props.style.background)
}
process.exit(0)
