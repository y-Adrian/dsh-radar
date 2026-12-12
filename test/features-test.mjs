// Board-level features: workspace chips, 30-minute snooze, read-only batch approve.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__boardInternals = { SessionRow, BoardPage }\n${ANCHOR}`)

let slots = []
let hookIndex = 0
let effects = []
let pendingCleanups = []
const shim = {
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect (fn) { effects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}

let loaded
globalThis.window = {
  __ModuleLoader__: { load (mod) { loaded = mod } },
  innerWidth: 1280,
  addEventListener () {},
  removeEventListener () {},
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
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
const { BoardPage } = globalThis.__boardInternals
if (typeof BoardPage !== 'function') {
  console.error('FAIL  BoardPage not exposed')
  process.exit(1)
}

const t = key => key
const textOf = node => {
  if (node === null || node === undefined) return ''
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (typeof node !== 'object') return ''
  return textOf(node.props?.children)
}
const collect = (node, out) => {
  if (node === null || node === undefined) return out
  if (Array.isArray(node)) { node.forEach(child => collect(child, out)); return out }
  if (typeof node !== 'object') return out
  if (typeof node.type === 'function' || typeof node.type === 'string') out.push(node)
  collect(node.props?.children, out)
  return out
}
const findByText = (tree, text) => collect(tree, []).find(node => textOf(node) === text)
const rowTitles = tree => collect(tree, []).filter(node => typeof node.type === 'function' && node.type.name === 'SessionRow').map(node => node.props.row.title)
const byTitle = (tree, title) => collect(tree, []).find(node => node.props?.title === title)

const reset = () => {
  for (const cleanup of pendingCleanups) cleanup()
  pendingCleanups = []
  hookIndex = 0
  slots = []
  effects = []
}

const sessions = {
  phase: 'ready',
  ids: ['A', 'B'],
  byId: {
    A: { displayTitle: 'alpha', cwd: '/w/proj-a', updatedAt: 1000 },
    B: { displayTitle: 'beta', cwd: '/w/proj-b', updatedAt: 2000 },
  },
}
const statuses = new Map([['A', { running: true }], ['B', { running: true }]])
const render = () => {
  for (const cleanup of pendingCleanups) cleanup()
  pendingCleanups = []
  hookIndex = 0
  effects = []
  const tree = BoardPage({ t, useSessions: sel => sel(sessions), useSessionStatus: sel => sel(statuses), openSession: () => {}, sessionId: 'A' })
  for (const fn of effects) {
    const cleanup = fn()
    if (typeof cleanup === 'function') pendingCleanups.push(cleanup)
  }
  return tree
}

/* 1. workspace chips filter the queue */
reset()
let tree = render()
if (!rowTitles(tree).includes('alpha') || !rowTitles(tree).includes('beta')) {
  console.error('FAIL  both sessions should be listed:', rowTitles(tree))
  process.exit(1)
}
const chipB = findByText(tree, 'proj-b 1')
if (chipB === undefined) { console.error('FAIL  workspace chip proj-b missing'); process.exit(1) }
chipB.props.onClick()
tree = render()
if (rowTitles(tree).includes('alpha') || !rowTitles(tree).includes('beta')) {
  console.error('FAIL  workspace filter did not narrow to proj-b:', rowTitles(tree))
  process.exit(1)
}
findByText(tree, 'workspaceAll 2').props.onClick()
tree = render()
if (!rowTitles(tree).includes('alpha') || !rowTitles(tree).includes('beta')) {
  console.error('FAIL  clearing the workspace filter failed:', rowTitles(tree))
  process.exit(1)
}

/* 2. snooze hides one card until unsnoozed */
const alphaRow = collect(tree, []).find(node => typeof node.type === 'function' && node.type.name === 'SessionRow' && node.props.row.id === 'A')
if (alphaRow === undefined || typeof alphaRow.props.onSnooze !== 'function') {
  console.error('FAIL  row did not receive a snooze handler')
  process.exit(1)
}
alphaRow.props.onSnooze('A')
tree = render()
if (rowTitles(tree).includes('alpha')) {
  console.error('FAIL  snoozed card still rendered:', rowTitles(tree))
  process.exit(1)
}
const restore = findByText(tree, '⏸ snoozeRestore (1)')
if (restore === undefined) { console.error('FAIL  unsnooze chip missing:', textOf(tree)); process.exit(1) }
restore.props.onClick()
tree = render()
if (!rowTitles(tree).includes('alpha')) {
  console.error('FAIL  unsnooze did not bring the card back:', rowTitles(tree))
  process.exit(1)
}

/* 3. batch approve only counts read-only approvals and needs a second click */
reset()
const answered = []
const statusesApproval = new Map([
  ['A', { running: true, pendingInteraction: { kind: 'approval', toolName: 'Read', callId: 'c1', answer: option => answered.push(['A', option]) } }],
  ['B', { running: true, pendingInteraction: { kind: 'approval', toolName: 'Bash', callId: 'c2', answer: option => answered.push(['B', option]) } }],
])
const renderApprovals = () => {
  hookIndex = 0
  effects = []
  const tree2 = BoardPage({ t, useSessions: sel => sel(sessions), useSessionStatus: sel => sel(statusesApproval), openSession: () => {}, sessionId: 'A' })
  for (const fn of effects) {
    const cleanup = fn()
    if (typeof cleanup === 'function') pendingCleanups.push(cleanup)
  }
  return tree2
}
let approvalTree = renderApprovals()
const batch = findByText(approvalTree, 'batchReadOnly (1)')
if (batch === undefined) { console.error('FAIL  batch button should count only read-only:', textOf(approvalTree)); process.exit(1) }
batch.props.onClick()
if (answered.length !== 0) { console.error('FAIL  first click must only arm, answered', answered); process.exit(1) }
approvalTree = renderApprovals()
const confirm = findByText(approvalTree, 'batchConfirm (1)')
if (confirm === undefined) { console.error('FAIL  confirm state missing:', textOf(approvalTree)); process.exit(1) }
confirm.props.onClick()
if (answered.length !== 1 || answered[0][0] !== 'A' || answered[0][1] !== 'allowed-once') {
  console.error('FAIL  batch approve answered the wrong requests:', answered)
  process.exit(1)
}

console.log('PASS  features-test.mjs  (workspace filter, snooze, read-only batch approve)')
process.exit(0)
