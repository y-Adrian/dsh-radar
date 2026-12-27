// Content search UI: typing free text debounces one /search request, renders
// highlighted snippets, and filters (@ / status: / p:) are NOT sent as query.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__boardInternals = { BoardPage, highlightNodes }\n${ANCHOR}`)

let slots = []
let hookIndex = 0
let effects = []
const shim = {
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect (fn) { effects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}

const timers = new Map()
let nextTimer = 1
globalThis.setTimeout = (fn) => { const id = nextTimer++; timers.set(id, fn); return id }
globalThis.clearTimeout = (id) => { timers.delete(id) }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
const searchRequests = []
const base = Date.now() - 60_000
let loaded
globalThis.window = {
  __ModuleLoader__: { load (mod) { loaded = mod } },
  innerWidth: 1280,
  addEventListener () {},
  removeEventListener () {},
  localStorage: { getItem: () => null, setItem () {} },
  navigator: { clipboard: { writeText: async () => {} } },
}
globalThis.document = { addEventListener () {}, removeEventListener () {}, hidden: false }
let sessionsCalls = 0
globalThis.fetch = async (url, options = {}) => {
  if (String(url).includes('/plugins/dsh-radar/search')) {
    const body = JSON.parse(options.body)
    searchRequests.push(body)
    return {
      ok: true, status: 200,
      json: async () => ({
        query: body.q,
        results: [{ id: 'A', total: 1, hits: [{ role: 'assistant', turn: 1, time: base, snippet: 'we found the needle here in answer' }] }],
      }),
    }
  }
  if (String(url).includes('/plugins/dsh-radar/sessions')) {
    sessionsCalls += 1
    return {
      ok: true, status: 200,
      json: async () => ({ sessions: [{ id: 'A', summary: 'alpha summary', updatedAt: base, cwd: '/work/api' }] }),
    }
  }
  throw new Error('unexpected fetch ' + url)
}

let fake
const fakeRequire = name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  if (name === 'react-dom') return { createPortal: node => node }
  throw new Error('unexpected require ' + name)
}
;(0, eval)(src)
loaded.factory(fakeRequire, {})
const { BoardPage, highlightNodes } = globalThis.__boardInternals

// highlightNodes: wraps matched tokens in <mark> nodes.
const nodes = highlightNodes('we found the Needle here', ['needle'])
const marks = nodes.filter(n => n && typeof n === 'object' && n.type === 'mark')
if (marks.length !== 1 || String(marks[0].props.children).toLowerCase() !== 'needle') {
  console.error('FAIL highlightNodes did not mark the token', nodes)
  process.exit(1)
}
if (highlightNodes('plain text', ['zzz']) !== 'plain text') { console.error('FAIL highlightNodes changed unmatched text'); process.exit(1) }

const t = key => key
let pendingCleanups = []
const render = () => {
  for (const cleanup of pendingCleanups) cleanup()
  pendingCleanups = []
  hookIndex = 0
  effects = []
  const props = {
    t,
    useSessions: () => ({ phase: 'ready', ids: ['A'], byId: { A: { displayTitle: 'alpha', cwd: '/work/api', updatedAt: base, blank: false, running: true } } }),
    useSessionStatus: () => new Map([['A', { running: true }]]),
    useWorkspaces: () => [],
    openSession: () => {},
  }
  const tree = BoardPage(props)
  for (const fn of effects) {
    const cleanup = fn()
    if (typeof cleanup === 'function') pendingCleanups.push(cleanup)
  }
  return tree
}
const textOf = node => {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  return textOf(node.props && node.props.children)
}
const find = (node, test) => {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) { for (const child of node) { const hit = find(child, test); if (hit !== null) return hit } return null }
  if (test(node)) return node
  return find(node.props && node.props.children, test)
}
const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() }
const fireTimers = async () => { for (const [id, fn] of [...timers]) { timers.delete(id); fn() } await flush() }

render()
await flush()
render()
await flush()
if (sessionsCalls === 0) { console.error('FAIL sessions route was never fetched'); process.exit(1) }

// Type a free-text query into the search box.
const tree = render()
const input = find(tree, node => node.type === 'input' && node.props && node.props.placeholder === t('searchPlaceholder'))
if (input === null) { console.error('FAIL search input not found'); process.exit(1) }
input.props.onChange({ target: { value: 'needle' } })
render() // re-render with query = needle: schedules the debounce timer
await fireTimers()
const after = textOf(render())
if (searchRequests.length !== 1) { console.error('FAIL expected one search request, got', searchRequests.length); process.exit(1) }
if (searchRequests[0].q !== 'needle') { console.error('FAIL search request q mismatch', searchRequests[0]); process.exit(1) }
if (!after.includes('contentHits 1')) { console.error('FAIL hits header missing:', after.slice(0, 300)); process.exit(1) }
if (!after.includes('we found the') || !after.includes('needle') || !after.includes('here in answer')) { console.error('FAIL snippet missing:', after.slice(0, 400)); process.exit(1) }
const marked = find(render(), node => node.type === 'mark')
if (marked === null) { console.error('FAIL no <mark> in rendered snippet'); process.exit(1) }

// Filters belong to the client list filter, not to the content query.
searchRequests.length = 0
input.props.onChange({ target: { value: 'other @api p:2' } })
render()
await fireTimers()
if (searchRequests.length !== 1 || searchRequests[0].q !== 'other') {
  console.error('FAIL filter tokens leaked into the content query', searchRequests)
  process.exit(1)
}

console.log('PASS content-search UI (debounced request, highlighted snippets, filters excluded)')
