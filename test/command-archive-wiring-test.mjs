// BoardPage must forward DSH's workspace archive list into CommandPanel so the
// command view can hide archived sessions and their subagent descendants.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const src = raw.replace("    return {\n      inject: ['slots', 'locale'],", "    globalThis.__boardInternals = { BoardPage, SessionRow }\n    return {\n      inject: ['slots', 'locale'],")

let slots = []
let hookIndex = 0
const shim = {
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect () {},
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}
let loaded
globalThis.window = {
  __ModuleLoader__: { load (mod) { loaded = mod } },
  innerWidth: 1280, innerHeight: 800,
  addEventListener () {}, removeEventListener () {},
  localStorage: { getItem: () => null, setItem: () => {} },
  dispatchEvent () {},
}
globalThis.document = { hidden: false, addEventListener () {}, removeEventListener () {}, createElement: () => ({ style: {}, dataset: {}, appendChild () {}, remove () {}, setAttribute () {}, textContent: '' }), head: { appendChild () {} } }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) })
;(0, eval)(src)
const fakeRequire = name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
loaded.factory(fakeRequire, {})

const BoardPage = globalThis.__boardInternals.BoardPage
const sessions = { phase: 'ready', ids: ['A', 'B'], byId: {
  A: { displayTitle: 'alpha', cwd: '/w/a', updatedAt: 1000, blank: false },
  B: { displayTitle: 'beta', cwd: '/w/a', updatedAt: 2000, blank: false },
} }
const statuses = new Map()
const base = { t: key => key, useSessions: sel => sel(sessions), useSessionStatus: sel => sel(statuses), openSession () {}, sessionId: 'A' }

const findCommandPanelElement = node => {
  if (node === null || node === undefined || typeof node !== 'object') return undefined
  if (node.props && 'archivedSessionIds' in node.props && typeof node.type === 'function') return node
  const children = Array.isArray(node) ? node : Array.isArray(node.props && node.props.children) ? node.props.children : [node.props && node.props.children]
  for (const child of children) {
    const hit = findCommandPanelElement(child)
    if (hit !== undefined) return hit
  }
  return undefined
}
const render = props => {
  hookIndex = 0
  slots = []
  return BoardPage(props)
}

let checks = 0
let passed = 0
const check = (label, ok) => { checks += 1; if (ok) passed += 1; else console.error('FAIL', label) }

const archived = ['B']
const workspaceSnapshot = { archivedSessionIds: archived, items: [{ workspaceId: 'w1', path: '/w/a', sessionIds: ['A'] }], pinnedSessionIds: [] }
let selectedFrom
const tree = render({ ...base, useWorkspaces: selector => { selectedFrom = selector(workspaceSnapshot); return selectedFrom } })
const panel = findCommandPanelElement(tree)
check('BoardPage renders CommandPanel', panel !== undefined)
check('hook snapshot yields archived ids', selectedFrom === workspaceSnapshot && Array.isArray(selectedFrom.archivedSessionIds) && selectedFrom.archivedSessionIds[0] === 'B')
check('archived ids reach CommandPanel by identity', panel !== undefined && panel.props.archivedSessionIds === archived)

const treeNoHook = render(base)
const panelNoHook = findCommandPanelElement(treeNoHook)
check('missing useWorkspaces is tolerated', panelNoHook !== undefined && panelNoHook.props.archivedSessionIds === undefined)

const treeEmpty = render({ ...base, useWorkspaces: selector => selector({ archivedSessionIds: [] }) })
const panelEmpty = findCommandPanelElement(treeEmpty)
check('empty archive list is forwarded', panelEmpty !== undefined && Array.isArray(panelEmpty.props.archivedSessionIds) && panelEmpty.props.archivedSessionIds.length === 0)

const treeArrayHook = render({ ...base, useWorkspaces: () => [] })
const panelArrayHook = findCommandPanelElement(treeArrayHook)
check('legacy array hook is tolerated without hiding anything', panelArrayHook !== undefined && Array.isArray(panelArrayHook.props.archivedSessionIds) && panelArrayHook.props.archivedSessionIds.length === 0)

console.log(`${passed}/${checks} command archive wiring checks passed`)
if (passed !== checks) process.exit(1)
