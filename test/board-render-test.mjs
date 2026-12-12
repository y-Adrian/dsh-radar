import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()

const src = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
let loaded
const fakeRequire = name => {
  if (name === 'react') return React
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
globalThis.window = { __ModuleLoader__: { load (mod) { loaded = mod } } }
// stub intervals so the CFS timer does not keep the process alive
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
const slots = []
let slotIndex = 0
const hookOverrides = {
  useState: init => {
    const index = slotIndex++
    if (!(index in slots)) slots[index] = typeof init === 'function' ? init() : init
    return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value }]
  },
  useMemo: fn => { slotIndex++; return fn() },
  useEffect: () => { slotIndex++ },
  useRef: init => { const index = slotIndex++; if (!(index in slots)) slots[index] = { current: init }; return slots[index] },
  useCallback: fn => { slotIndex++; return fn },
}
for (const [key, value] of Object.entries(hookOverrides)) React[key] = value
;(0, eval)(src)
const factory = loaded.factory
const instance = { offsetWidth: 0, offsetHeight: 0 }
const run = factory(fakeRequire, instance)
const registrations = []
let dicts
const ctx = {
  slots: {
    inject (name, fn) { fn() },
    register (def, component) { registrations.push({ ...def, component }) },
  },
  locale: {
    register (ns, d) { dicts = d },
    bind: () => key => key,
  },
}
const scope = { effect (fn) { run.effects.push(fn) }, inject (names, fn) { fn(scope) }, sidebarRightTabs: { register () {} } }
run.inject = run.inject || []
const origInject = run.inject
run.inject = []
run.effects = []
run.apply({ ...ctx, get: () => undefined, inject: (names, fn) => fn(scope), effect: (fn) => run.effects.push(fn) })

const main = registrations.find(r => r.name === 'main' && r.key === 'session-board')
console.log('REG KEYS', registrations.map(r => Object.keys(r).join('+')))
if (!main) { console.error('NO MAIN REG'); process.exit(1) }

let hookIndex = 0
const hooks = {
  useState (init) { return typeof init === 'function' ? init() : init },
  useMemo (fn) { return fn() },
  useEffect () {},
  useRef (init) { return { current: init } },
  useCallback (fn) { return fn },
}
const shim = {
  h: React.createElement, createElement: React.createElement, Fragment: React.Fragment,
  useState: hooks.useState, useMemo: hooks.useMemo, useEffect: hooks.useEffect,
  useRef: hooks.useRef, useCallback: hooks.useCallback,
}
const sessions = {
  phase: 'ready',
  ids: ['A', 'B', 'A', 'C', 'D'],
  byId: {
    A: { displayTitle: 'alpha-task', cwd: '/w', updatedAt: 1000, blank: false },
    B: { displayTitle: 'beta-task', cwd: '/w', updatedAt: 2000, blank: false },
    C: { displayTitle: 'gamma-idle', cwd: '/w', updatedAt: 3000, blank: false },
    D: { displayTitle: 'delta-unread', cwd: '/w', updatedAt: 4000, blank: false },
  },
}
const answered = []
const statuses = new Map([
  ['A', { running: true }],
  ['B', { running: false, pendingInteraction: { kind: 'approval', answer: async outcome => { answered.push(outcome) } } }],
  ['C', { running: false }],
  ['D', { running: false, completionUnread: true }],
])
const t = key => (dicts && dicts.zh && dicts.zh[key] !== undefined ? dicts.zh[key] : key)
const props = {
  t,
  useSessions: sel => sel(sessions),
  useSessionStatus: sel => sel(statuses),
  openSession: () => {},
  sessionId: 'A',
}
const tree = main.component(props)
const texts = []
const pills = []
const prios = []
const walk = node => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') { texts.push(String(node)); return }
  if (Array.isArray(node)) { node.forEach(walk); return }
  if (typeof node.type === 'function') { walk(node.type(node.props)); return }
  if (node.props && node.props['data-prio'] !== undefined) {
    const dot = [].concat(node.props.children).find(child => child && child.props && child.props.style && child.props.style.borderRadius === '50%')
    prios.push({ prio: node.props['data-prio'], active: node.props['data-active'], slotWidth: node.props.style.width, dotOpacity: dot && dot.props.style.opacity, halo: dot && dot.props.style.boxShadow })
  }
  if (node.props && node.props['data-tone'] !== undefined) {
    pills.push({ tone: node.props['data-tone'], text: [].concat(node.props.children).join(''), width: node.props.style.width, bg: node.props.style.background })
  }
  if (node.props && node.props.children !== undefined) walk(node.props.children)
}
walk(tree)
const flat = texts.join(' | ')
console.log('TEXT:', flat)
console.log('DEDUPE alpha rows:', texts.filter(x => x === 'alpha-task').length, '(expect 1) | total rows counted:', texts.filter(x => x === 'beta-task').length + texts.filter(x => x === 'alpha-task').length + texts.filter(x => x === 'gamma-idle').length + texts.filter(x => x === 'delta-unread').length, '(expect 4)')
const pageChildren = [].concat(tree.props.children)
const last = pageChildren[pageChildren.length - 1]
console.log('PAGE children:', pageChildren.length, '| hint in footer:', String([].concat(last.props.children)[0].props.children) === 'schedHint')
console.log('HINT in scroll?', flat.includes('schedHint') && texts[texts.length-1] === 'schedHint')
console.log('has alpha(A):', flat.includes('alpha-task'))
console.log('has beta(B):', flat.includes('beta-task'))
console.log('has gamma-idle(C):', flat.includes('gamma-idle'))
console.log('has delta(D):', flat.includes('delta-unread'))
console.log('current tag:', flat.includes('当前'))
console.log('ranks:', (flat.match(/#\d+/g) || []).join(','))
console.log('PILLS:', JSON.stringify(pills))
console.log('PRIOS:', JSON.stringify(prios))

// --- inline approval actions (approve / reject inside the box) ---
const buttons = []
const collectButtons = node => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (Array.isArray(node)) { node.forEach(collectButtons); return }
  if (typeof node.type === 'function') { collectButtons(node.type(node.props)); return }
  if (node.type === 'button' && node.props && typeof node.props.onClick === 'function') buttons.push(node)
  if (node.props && node.props.children !== undefined) collectButtons(node.props.children)
}
collectButtons(tree)
const labelOf = node => [].concat(node.props.children).join('')
const rejectBtn = buttons.find(node => labelOf(node).includes('approvalReject'))
const allowBtn = buttons.find(node => labelOf(node).includes('approvalAllow'))
console.log('inline buttons found:', buttons.length, '| reject:', Boolean(rejectBtn), '| allow:', Boolean(allowBtn))
const fakeEvent = () => { let stopped = false; return { stopPropagation () { stopped = true }, get stopped () { return stopped } } }
rejectBtn.props.onClick(fakeEvent())
allowBtn.props.onClick(fakeEvent())
await new Promise(resolve => setImmediate(resolve))
console.log('answers sent:', JSON.stringify(answered), '(expect ["rejected","allowed-once"])')

// --- scenario 2: finished-but-unopened local marker keeps the row visible ---
const renderWithStorage = storage => {
  globalThis.window.localStorage = {
    getItem: key => (key === 'dsh-session-board:finished' ? JSON.stringify(storage) : null),
    setItem: () => {},
  }
  const tree = main.component(props)
  const found = { texts: [], pills: [] }
  const visit = node => {
    if (node === null || node === undefined || typeof node === 'boolean') return
    if (typeof node === 'string' || typeof node === 'number') { found.texts.push(String(node)); return }
    if (Array.isArray(node)) { node.forEach(visit); return }
    if (typeof node.type === 'function') { visit(node.type(node.props)); return }
    if (node.props && node.props['data-tone'] !== undefined) {
      found.pills.push({ tone: node.props['data-tone'], text: [].concat(node.props.children).join('') })
    }
    if (node.props && node.props.children !== undefined) visit(node.props.children)
  }
  visit(tree)
  return { flat: found.texts.join(' | '), pills: found.pills }
}

const marked = renderWithStorage({ C: Date.now() })
const donePills = list => list.filter(p => p.tone === 'ok').length
const runningPills = list => list.filter(p => p.tone === 'info').length
console.log('MARKED has gamma-idle(C):', marked.flat.includes('gamma-idle'))
console.log('MARKED done-pills:', donePills(marked.pills), '(expect 2: unread D + finished C) | running-pills:', runningPills(marked.pills))
const stale = renderWithStorage({ A: Date.now(), C: Date.now() })
console.log('STALE has alpha:', stale.flat.includes('alpha-task'), '| done-pills:', donePills(stale.pills), '(expect 2) | running-pills:', runningPills(stale.pills), '(expect 1: running beats stale marker)')
