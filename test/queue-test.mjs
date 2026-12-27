// Task queue: pure ordering helpers, host enqueueRun contract, and the board's queue UI.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'
import { enqueueRun } from '../index.js'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__boardInternals = { BoardPage, readQueue, writeQueue, loadQueueActive, storeQueueActive, sortQueueItems, nextQueueItem, makeQueueItem }\n${ANCHOR}`)

let slots = []
let hookIndex = 0
const effects = []
const shim = {
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect (fn) { effects.push(fn) },
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}
const store = new Map()
let copied = []
globalThis.window = {
  __ModuleLoader__: { load () {} },
  innerWidth: 1280,
  addEventListener () {},
  removeEventListener () {},
  localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)) }, removeItem: k => { store.delete(k) } },
  navigator: { clipboard: { writeText: text => { copied.push(text); return Promise.resolve() } } },
}
globalThis.document = { addEventListener () {}, removeEventListener () {}, hidden: false, title: '' }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ sessions: [] }) })
const fakeRequire = name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
;(0, eval)(src)
let loaded
globalThis.window.__ModuleLoader__ = { load (mod) { loaded = mod } }
;(0, eval)(src)
loaded.factory(fakeRequire, {})
const { BoardPage, readQueue, writeQueue, loadQueueActive, storeQueueActive, sortQueueItems, nextQueueItem, makeQueueItem } = globalThis.__boardInternals

function assert (cond, msg) { if (!cond) { console.error('FAIL', msg); process.exit(1) } }

// --- pure ordering helpers ---
const a = makeQueueItem('first', '', '/w')
const b = { ...makeQueueItem('second', 'S1', ''), priority: 1 }
const c = { ...makeQueueItem('third', '', ''), priority: 1 }
b.createdAt = 1000
c.createdAt = 500
const sorted = sortQueueItems([a, b, c])
assert(sorted[0].prompt === 'third' && sorted[1].prompt === 'second' && sorted[2].prompt === 'first', 'sort by priority then createdAt')
assert(nextQueueItem([a, b, c]).prompt === 'third', 'next item is the highest priority, oldest')
const done = { ...b, status: 'done' }
assert(nextQueueItem([a, done]) === a, 'done items are skipped')
assert(nextQueueItem([done]) === undefined, 'nothing queued')
assert(a.status === 'queued' && a.priority === 3 && a.sessionId === '' && a.cwd === '/w', 'makeQueueItem defaults')

// --- localStorage roundtrip ---
writeQueue([a, { ...done, startedAt: 5 }])
const loadedItems = readQueue()
assert(loadedItems.length === 2 && loadedItems[0].prompt === 'first', 'queue persists')
assert(loadedItems[1].status === 'done' && loadedItems[1].startedAt === 5, 'finished status persists')
store.set('dsh-radar:queue', 'not json')
assert(readQueue().length === 0, 'broken storage is ignored')
store.delete('dsh-radar:queue')
assert(loadQueueActive() === false, 'inactive by default')
storeQueueActive(true)
assert(loadQueueActive() === true, 'active flag persists')

// --- host enqueueRun with a fake session controller ---
function makeCtx (overrides = {}) {
  const calls = { created: [], prompted: [] }
  const ctx = {
    get (name) {
      if (name === 'sessionController') return {
        create: async request => { calls.created.push(request); return { sessionId: 'NEW1' } },
        prompt: async (request, signal) => { calls.prompted.push({ request, signal }); return { accepted: true } },
      }
      if (name === 'workspaceRegistry') return {
        list: () => [{ id: 'ws1', defaultEnvironmentId: 'e1' }],
        environments: { mainDirectory: id => (id === 'e1' ? '/work/api' : '/else') },
      }
      return undefined
    },
  }
  for (const [k, v] of Object.entries(overrides)) ctx[k] = v
  return { ctx, calls }
}
const t1 = makeCtx()
const r1 = await enqueueRun(t1.ctx, { prompt: '  do it  ', sessionId: 'S9' })
assert(r1.ok === true && r1.sessionId === 'S9', 'existing session id returned')
assert(t1.calls.created.length === 0 && t1.calls.prompted.length === 1, 'existing session not created again')
const p1 = t1.calls.prompted[0].request
assert(p1.sessionId === 'S9' && p1.mode === 'queue', 'prompt uses queue mode on the target')
assert(p1.content.length === 1 && p1.content[0].type === 'text' && p1.content[0].text === 'do it', 'prompt trimmed text')
assert(typeof p1.requestId === 'string' && p1.requestId.length > 0 && t1.calls.prompted[0].signal instanceof AbortSignal, 'request id and abort signal present')

const t2 = makeCtx()
const r2 = await enqueueRun(t2.ctx, { prompt: 'new work', cwd: '/work/api' })
assert(r2.sessionId === 'NEW1', 'created session returned')
assert(t2.calls.created[0].workspaceId === 'ws1' && t2.calls.created[0].cwd === undefined, 'matches workspace by cwd')
const t3 = makeCtx()
await enqueueRun(t3.ctx, { prompt: 'elsewhere', cwd: '/other' })
assert(t3.calls.created[0].cwd === '/other' && t3.calls.created[0].workspaceId === undefined, 'unknown cwd sent as cwd')

for (const [body, status] of [[{ prompt: '  ' }, 400], [{ prompt: 'x'.repeat(8001) }, 413]]) {
  let got
  try { await enqueueRun(makeCtx().ctx, body) } catch (error) { got = error.status }
  assert(got === status, `enqueueRun rejects with ${status}`)
}
let noController
try { await enqueueRun({ get: () => undefined }, { prompt: 'hi' }) } catch (error) { noController = error.status }
assert(noController === 503, 'missing controller -> 503')

// --- board UI shows the queue ---
store.delete('dsh-radar:queue-active')
store.set('dsh-radar:queue', JSON.stringify([{ ...a, prompt: 'queued prompt visible' }]))
slots = []; hookIndex = 0; effects.length = 0
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ sessions: [] }) })
const props = {
  t: key => key,
  useSessions: () => ({ phase: 'ready', ids: ['A'], byId: { A: { displayTitle: 'alpha', cwd: '/work/api', updatedAt: Date.now() - 60_000, blank: false, running: true } } }),
  useSessionStatus: () => undefined,
  useWorkspaces: () => [],
  openSession: () => {},
  closePanel: () => {},
  setPanelParam: () => {},
}
const tree = BoardPage(props)
const text = textOf(tree)
assert(text.includes('queueTitle'), 'queue section title present')
assert(text.includes('queueAdd') && text.includes('queueNewSession'), 'queue form visible when items exist')
assert(text.includes('queued prompt visible'), 'queued prompt listed')
assert(text.includes('queueStart'), 'start button shown while paused')
assert(text.includes('queueQueued'), 'queued status chip shown')

function textOf (node) {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (typeof node.type === 'function') return textOf(node.type(node.props))
  return textOf(node.props && node.props.children)
}
console.log('PASS task queue ordering, persistence, host enqueueRun, board UI')
