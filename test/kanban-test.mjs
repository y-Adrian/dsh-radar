import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'
const { React, jsxRuntime } = resolveReact()
const src = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
let loaded
const fakeRequire = name => { if (name === 'react') return React; if (name === 'react/jsx-runtime') return jsxRuntime; throw new Error(name) }
globalThis.window = { __ModuleLoader__: { load (mod) { loaded = mod } }, localStorage: { getItem: key => (globalThis.__ls[key] === undefined ? null : globalThis.__ls[key]), setItem: (key, value) => { globalThis.__ls[key] = value } } }
globalThis.setInterval = () => 0
const hookOverrides = {
  useState: init => { let value = typeof init === 'function' ? init() : init; return [value, (next) => { value = typeof next === 'function' ? next(value) : next }] },
  useMemo: fn => fn(),
  useEffect: () => {},
  useRef: init => ({ current: init }),
  useCallback: fn => fn,
}
for (const [key, value] of Object.entries(hookOverrides)) React[key] = value
;(0, eval)(src)
const factory = loaded.factory
const ctx = { slots: { inject (n, fn) { fn() }, register (d, c) { if (d.name === 'main') ctx.main = { ...d, component: c } } }, locale: { register (ns, d) { ctx.dicts = d }, bind: () => key => key } }
const scope = { effect () {}, inject (names, fn) { fn(scope) }, sidebarRightTabs: { register () {} } }
const run = factory(fakeRequire, { offsetWidth: 0, offsetHeight: 0 })
run.apply({ ...ctx, get: () => undefined, inject: (n, fn) => fn(scope), effect: fn => run.effects.push(fn) })
if (!ctx.main) { console.error('NO MAIN'); process.exit(1) }
const sessions = { phase: 'ready', ids: ['A', 'B', 'C'], byId: {
  A: { displayTitle: 'alpha-task', cwd: '/w', updatedAt: 1000, blank: false },
  B: { displayTitle: 'beta-task', cwd: '/w', updatedAt: 2000, blank: false },
  C: { displayTitle: 'gamma-idle', cwd: '/w', updatedAt: 3000, blank: false },
} }
const statuses = new Map([['A', { running: true }], ['B', { running: false, pendingInteraction: { kind: 'approval' } }], ['C', { running: false }]])
globalThis.__ls = { 'dsh-session-board:collapsed': '{"done":true}' }
const t = key => (ctx.dicts && ctx.dicts.zh && ctx.dicts.zh[key] !== undefined ? ctx.dicts.zh[key] : key)
const props = { t, useSessions: sel => sel(sessions), useSessionStatus: sel => sel(statuses), openSession: () => {}, sessionId: 'A' }
const tree = ctx.main.component(props)
const texts = [], sections = [], cards = [], drops = []
const walk = node => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') { texts.push(String(node)); return }
  if (Array.isArray(node)) { node.forEach(walk); return }
  if (typeof node.type === 'function') { walk(node.type(node.props)); return }
  if (node.props && typeof node.props.onDrop === 'function') { sections.push(node); drops.push(node.props.onDrop) }
  if (node.props && node.props.draggable === true) cards.push(node)
  if (node.props && node.props.children !== undefined) walk(node.props.children)
}
walk(tree)
const flat = texts.join(' | ')
console.log('fused groups:', drops.length, '(expect 3: no todo column)')
console.log('column label keys present:', ['kanbanDoing', 'kanbanReview', 'kanbanDone'].every(label => flat.includes(label)), '| todo column gone:', !flat.includes('kanbanTodo'))
console.log('draggable rows:', cards.length, '(expect 2: alpha + beta)')
console.log('drop handlers:', drops.length, '(expect 3)')
console.log('titles:', flat.includes('alpha-task'), flat.includes('beta-task'), '| idle gamma hidden:', !flat.includes('gamma-idle'))
console.log('collapsed done chevron:', flat.includes('▸'))
const labels = cards.map(card => { let out = ''; const visit = n => { if (n && typeof n === 'object' && !Array.isArray(n) && n.props && n.props.children !== undefined) { if (typeof n.props.children === 'string' && n.props.children.length > 0) out += n.props.children; [].concat(n.props.children).forEach(visit) } }; visit(card); return out })
const doneSection = sections[0]
const dropped = []
try {
  doneSection.props.onDrop({ preventDefault () {}, dataTransfer: { getData: () => 'A' } })
  dropped.push(JSON.parse(globalThis.__ls['dsh-session-board:kanban'] || '{}'))
} catch (error) { dropped.push(String(error && error.message)) }
console.log('drag drop saved:', JSON.stringify(dropped[0]))
console.log('card texts:', JSON.stringify(labels))
console.log('FLAT:', flat.slice(0, 400))

// ---- override TTL, manual tag, collapsed alert
const renderFlat = () => {
  const texts2 = []
  const walk2 = node => {
    if (node === null || node === undefined || typeof node === 'boolean') return
    if (typeof node === 'string' || typeof node === 'number') { texts2.push(String(node)); return }
    if (Array.isArray(node)) { node.forEach(walk2); return }
    if (typeof node.type === 'function') { walk2(node.type(node.props)); return }
    if (node.props && node.props.children !== undefined) walk2(node.props.children)
  }
  walk2(ctx.main.component(props))
  return texts2.join(' | ')
}
globalThis.__ls = { 'dsh-session-board:kanban': JSON.stringify({ A: { column: 'done', at: 0 } }) }
const expired = renderFlat()
console.log('expired override ignored:', expired.includes('kanbanDoing | 1'), '| no manual tag:', !expired.includes('manualTag'))
globalThis.__ls = { 'dsh-session-board:kanban': JSON.stringify({ A: { column: 'done', at: Date.now() } }) }
const active = renderFlat()
console.log('active override applied:', active.includes('kanbanDone | 1'), '| manual tag shown:', active.includes('manualTag'))
globalThis.__ls = { 'dsh-session-board:collapsed': JSON.stringify({ review: true }) }
const collapsedAlert = renderFlat()
console.log('collapsed review keeps an alert badge:', collapsedAlert.includes('⚠ 1'))
