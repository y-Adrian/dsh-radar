// Task queue: pure ordering helpers, host enqueueRun contract, and the board's queue UI.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'
import { enqueueRun } from '../index.js'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__boardInternals = { BoardPage, readQueue, writeQueue, loadQueueActive, storeQueueActive, sortQueueItems, nextQueueItem, makeQueueItem, parseChainSteps, queueChainOf }\n${ANCHOR}`)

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
const { BoardPage, readQueue, writeQueue, loadQueueActive, storeQueueActive, sortQueueItems, nextQueueItem, makeQueueItem, parseChainSteps, queueChainOf } = globalThis.__boardInternals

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

// --- relay steps: parsing, chain progress, defaults ---
assert(parseChainSteps('  next one  \n\n  next two\r\n').join('|') === 'next one|next two', 'relay lines are trimmed, blank lines dropped')
assert(parseChainSteps(['', '  ', 'only'].join('\n')).length === 1, 'blank relay text yields no steps')
assert(parseChainSteps(Array.from({ length: 60 }, (_, i) => `s${i}`).join('\n')).length === 50, 'relay steps are capped at 50')
assert(parseChainSteps(null).length === 0 && parseChainSteps(42).length === 0, 'non-string relay text is ignored')
const chained = makeQueueItem('step 1', 'S1', '', ['  step 2 ', '', 7, 'step 3'])
assert(chained.followUps.length === 2 && chained.followUps[0] === 'step 2' && chained.followUps[1] === 'step 3' && chained.step === 0, 'makeQueueItem stores cleaned follow-ups')
assert(queueChainOf(chained).step === 1 && queueChainOf(chained).total === 3, 'chain progress starts at 1/3')
assert(queueChainOf({ ...chained, followUps: ['step 3'], step: 1 }).step === 2 && queueChainOf({ ...chained, followUps: ['step 3'], step: 1 }).total === 3, 'chain progress advances in place')
assert(queueChainOf(a).step === 1 && queueChainOf(a).total === 1, 'plain queue items have a single step')
assert(queueChainOf({ followUps: null, step: -4 }).step === 1 && queueChainOf({ followUps: null, step: -4 }).total === 1, 'bad legacy chain fields fall back')

// --- localStorage roundtrip ---
writeQueue([a, { ...done, startedAt: 5 }])
const loadedItems = readQueue()
assert(loadedItems.length === 2 && loadedItems[0].prompt === 'first', 'queue persists')
assert(loadedItems[1].status === 'done' && loadedItems[1].startedAt === 5, 'finished status persists')
assert(loadedItems[0].followUps.length === 0 && loadedItems[0].step === 0, 'legacy items get empty relay defaults')
writeQueue([{ ...chained, followUps: ['  kept  ', '', 9, 'last'], step: 2 }])
const cleanedChain = readQueue()[0]
assert(cleanedChain.followUps.length === 2 && cleanedChain.followUps[0] === 'kept' && cleanedChain.followUps[1] === 'last' && cleanedChain.step === 2, 'readQueue cleans relay fields')
for (const badStep of [-1, 1.5, 'x', null]) {
  store.set('dsh-radar:queue', JSON.stringify([{ ...chained, step: badStep }]))
  assert(readQueue()[0].step === 0, 'readQueue normalizes bad step')
}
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

// --- shared board-render helpers (only expand QueuePanel; other rows may use hooks) ---
function textOf (node) {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (typeof node.type === 'function') return textOf(node.type(node.props))
  return textOf(node.props && node.props.children)
}
function findQueuePanel (node) {
  let found
  const visit = current => {
    if (found !== undefined || current === null || current === undefined || current === false || current === true) return
    if (typeof current === 'string' || typeof current === 'number') return
    if (Array.isArray(current)) { current.forEach(visit); return }
    if (typeof current.type === 'function') {
      if (current.type.name === 'QueuePanel') found = current
      return
    }
    visit(current.props && current.props.children)
  }
  visit(node)
  assert(found !== undefined, 'QueuePanel rendered')
  return found
}
function queueView (tree) {
  const panel = findQueuePanel(tree)
  return panel.type(panel.props)
}
function collectElements (node, predicate, out = []) {
  if (node === null || node === undefined || node === false || node === true) return out
  if (typeof node === 'string' || typeof node === 'number' || Array.isArray(node)) {
    if (Array.isArray(node)) node.forEach(child => collectElements(child, predicate, out))
    return out
  }
  if (typeof node.type === 'function') return out
  if (predicate(node)) out.push(node)
  collectElements(node.props && node.props.children, predicate, out)
  return out
}
function buttonWithText (root, key, exact = false) {
  const buttons = collectElements(root, node => node.type === 'button' && (exact ? textOf(node).trim() === key : textOf(node).includes(key)))
  assert(buttons.length >= 1, `button ${key} present`)
  return buttons[0]
}
function chipSteps (root) {
  return collectElements(root, node => node.props !== undefined && node.props['data-queue-step'] !== undefined)
    .map(node => node.props['data-queue-step'])
}
function renderTree (boardProps) {
  hookIndex = 0
  effects.length = 0
  return BoardPage(boardProps)
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

// --- board UI: queue section, relay toggle, chain chip ---
store.delete('dsh-radar:queue-active')
store.set('dsh-radar:queue', JSON.stringify([{ ...a, prompt: 'queued prompt visible', followUps: ['relay second'], step: 0 }]))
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
let tree = BoardPage(props)
let qview = queueView(tree)
let text = textOf(qview)
assert(text.includes('queueTitle'), 'queue section title present')
assert(text.includes('queueAdd') && text.includes('queueNewSession'), 'queue form visible when items exist')
assert(text.includes('queued prompt visible'), 'queued prompt listed')
assert(text.includes('queueStart'), 'start button shown while paused')
assert(text.includes('queueQueued'), 'queued status chip shown')
assert(text.includes('queueChain') && chipSteps(qview).join(',') === '1/2', 'chained item shows 1/2 chip')
assert(text.includes('queueThenToggle') && !text.includes('queueThenHint'), 'relay toggle starts collapsed')
assert(!text.includes('queueThenPlaceholder'), 'relay textarea hidden while collapsed')
buttonWithText(qview, 'queueThenToggle').props.onClick()
tree = renderTree(props)
qview = queueView(tree)
text = textOf(qview)
assert(text.includes('queueThenHint') && text.includes('queueThenToggle'), 'relay toggle opens hint')
let areas = collectElements(qview, node => node.type === 'textarea')
assert(areas.length === 2 && areas.some(node => node.props.placeholder === 'queueThenPlaceholder'), 'relay textarea appears when opened')
areas.find(node => node.props.placeholder === 'queuePlaceholder').props.onChange({ target: { value: 'primary task' } })
areas.find(node => node.props.placeholder === 'queueThenPlaceholder').props.onChange({ target: { value: ' follow one \n\n follow two \n' } })
tree = renderTree(props)
qview = queueView(tree)
text = textOf(qview)
assert(text.includes('queueThenToggle · 2'), 'relay toggle shows parsed step count')
const addButton = buttonWithText(qview, 'queueAdd', true)
assert(addButton.props.disabled === false, 'add enabled with primary text')
addButton.props.onClick()
tree = renderTree(props)
qview = queueView(tree)
text = textOf(qview)
const storedAfterAdd = readQueue()
assert(storedAfterAdd.length === 2 && storedAfterAdd[0].prompt === 'queued prompt visible', 'existing item kept')
const added = storedAfterAdd[1]
assert(added.prompt === 'primary task' && added.followUps.length === 2 && added.followUps[0] === 'follow one' && added.followUps[1] === 'follow two' && added.step === 0 && added.status === 'queued', 'add stores cleaned relay follow-ups')
assert(chipSteps(qview).sort().join(',') === '1/2,1/3', 'new chain shows 1/3 chip')
areas = collectElements(qview, node => node.type === 'textarea')
assert(areas.find(node => node.props.placeholder === 'queuePlaceholder').props.value === '' && areas.find(node => node.props.placeholder === 'queueThenPlaceholder').props.value === '', 'both inputs clear after add')
assert(text.includes('queueThenToggle') && !text.includes('queueThenToggle ·'), 'relay count clears after add')

// --- driver: finish a step -> send next to same session -> done ---
const QUEUE_URL = '/plugins/dsh-radar/queue'
let fetchCalls = []
let queueReplies = []
function mockFetch () {
  globalThis.fetch = async (url, init = {}) => {
    if (url === QUEUE_URL) {
      fetchCalls.push({ url, method: init.method, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
      const reply = queueReplies.length > 0 ? queueReplies.shift() : { ok: true, status: 200, body: { ok: true, sessionId: 'S1' } }
      return { ok: reply.ok, status: reply.status, json: async () => reply.body }
    }
    return { ok: true, status: 200, json: async () => ({ sessions: [] }) }
  }
}
function runDriver () {
  const driver = effects.find(fn => typeof fn === 'function' && String(fn).includes('advanceQueueAfterRun'))
  assert(driver !== undefined, 'queue driver effect present')
  driver()
}
function resetBoard (rows) {
  store.set('dsh-radar:queue', JSON.stringify(rows))
  storeQueueActive(true)
  slots = []; hookIndex = 0; effects.length = 0
}
let statusMap = new Map()
const driverProps = { ...props, useSessionStatus: () => statusMap }

resetBoard([makeQueueItem('first step', '', '', ['second step'])])
fetchCalls = []; queueReplies = []; mockFetch()
tree = renderTree(driverProps)
runDriver()
await flush()
assert(fetchCalls.length === 1 && fetchCalls[0].url === QUEUE_URL && fetchCalls[0].method === 'POST', 'queued relay sends first step')
assert(fetchCalls[0].body.prompt === 'first step' && fetchCalls[0].body.sessionId === undefined && fetchCalls[0].body.cwd === '', 'first step uses original new-session payload')
let relay = readQueue()[0]
assert(relay.status === 'running' && relay.sessionId === 'S1' && relay.prompt === 'first step' && relay.followUps.length === 1 && relay.step === 0, 'first step running with relay intact')
statusMap = new Map([['S1', { running: true }]])
tree = renderTree(driverProps)
runDriver()
assert(readQueue()[0].seenRunning === true, 'running session observed')
statusMap = new Map([['S1', { running: false }]])
tree = renderTree(driverProps)
runDriver()
await flush()
assert(fetchCalls.length === 2 && fetchCalls[1].body.prompt === 'second step' && fetchCalls[1].body.sessionId === 'S1', 'next relay step sent to the same session')
assert(fetchCalls[1].body.cwd === undefined, 'relay payload carries no cwd')
relay = readQueue()[0]
assert(relay.status === 'running' && relay.prompt === 'second step' && relay.followUps.length === 0 && relay.step === 1 && relay.seenRunning === false && relay.error === '', 'relay cursor advanced and restarted running')
statusMap = new Map([['S1', { running: true }]])
tree = renderTree(driverProps)
runDriver()
statusMap = new Map([['S1', { running: false }]])
tree = renderTree(driverProps)
runDriver()
await flush()
relay = readQueue()[0]
assert(relay.status === 'done' && relay.endedAt > 0 && relay.prompt === 'second step' && relay.step === 1, 'final relay step marks done')
assert(fetchCalls.length === 2, 'no extra send after the chain finishes')

// --- failed relay send keeps the cursor so Retry sends the failed step, not the previous one ---
statusMap = new Map()
resetBoard([makeQueueItem('retry first', '', '', ['retry second'])])
fetchCalls = []; queueReplies = [{ ok: true, status: 200, body: { ok: true, sessionId: 'S2' } }]; mockFetch()
tree = renderTree(driverProps)
runDriver()
await flush()
assert(readQueue()[0].sessionId === 'S2' && fetchCalls[0].body.prompt === 'retry first', 'retry scenario starts first step')
statusMap = new Map([['S2', { running: true }]])
tree = renderTree(driverProps)
runDriver()
statusMap = new Map([['S2', { running: false }]])
queueReplies.push({ ok: false, status: 500, body: { error: 'boom' } })
tree = renderTree(driverProps)
runDriver()
await flush()
let failed = readQueue()[0]
assert(fetchCalls.length === 2 && fetchCalls[1].body.prompt === 'retry second' && fetchCalls[1].body.sessionId === 'S2', 'failed send targeted next step on same session')
assert(failed.status === 'failed' && failed.error === 'boom' && failed.prompt === 'retry second' && failed.followUps.length === 0 && failed.step === 1 && failed.endedAt > 0, 'failed send records error with cursor advanced')
tree = renderTree(driverProps)
qview = queueView(tree)
assert(chipSteps(qview).join(',') === '2/2', 'failed row keeps its chain progress')
buttonWithText(qview, 'queueRetry', true).props.onClick()
tree = renderTree(driverProps)
qview = queueView(tree)
assert(readQueue()[0].status === 'queued' && readQueue()[0].prompt === 'retry second' && readQueue()[0].step === 1, 'retry requeues failed next step')
assert(textOf(qview).includes('queuePause') && !textOf(qview).includes('queueRetry'), 'active queue hides retry after requeue')
queueReplies.push({ ok: true, status: 200, body: { ok: true, sessionId: 'S2' } })
runDriver()
await flush()
const retried = readQueue()[0]
assert(fetchCalls.length === 3 && fetchCalls[2].body.prompt === 'retry second' && fetchCalls[2].body.sessionId === 'S2', 'retry sends the failed next step to the original session')
assert(retried.status === 'running' && retried.error === '' && retried.prompt === 'retry second' && retried.step === 1 && retried.followUps.length === 0, 'retry resumes relay running')

// --- active queue explains its idle state, defaults new sessions to the active workspace, and reports network failures clearly ---
resetBoard([])
storeQueueActive(true)
const workspaceProps = {
  ...props,
  sessionId: 'A',
  useWorkspaces: selector => selector({
    items: [{ workspaceId: 'W1', title: 'api', path: '/work/api', sessionIds: ['A'] }],
    archivedSessionIds: [],
  }),
}
tree = renderTree(workspaceProps)
qview = queueView(tree)
buttonWithText(qview, 'queueTitle').props.onClick()
tree = renderTree(workspaceProps)
qview = queueView(tree)
text = textOf(qview)
assert(text.includes('queueIdleActive'), 'running queue with no queued work explains how to add a task')
assert(collectElements(qview, node => node.type === 'input' && typeof node.props.placeholder === 'string' && node.props.placeholder.includes('queueCwdDefault')).length === 1, 'new-session path field shows the default active workspace')
let queueAreas = collectElements(qview, node => node.type === 'textarea')
queueAreas.find(node => node.props.placeholder === 'queuePlaceholder').props.onChange({ target: { value: 'default cwd task' } })
tree = renderTree(workspaceProps)
qview = queueView(tree)
buttonWithText(qview, 'queueAdd', true).props.onClick()
assert(readQueue()[0].cwd === '/work/api', 'new queue item defaults to the active workspace path')
storeQueueActive(false)

resetBoard([makeQueueItem('legacy blank cwd', '', '')])
fetchCalls = []; queueReplies = []; mockFetch()
tree = renderTree(workspaceProps)
runDriver()
await flush()
assert(fetchCalls.length === 1 && fetchCalls[0].body.cwd === '/work/api', 'driver fills a blank legacy cwd from the active workspace at run time')

resetBoard([makeQueueItem('network failure', '', '/w')])
globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
tree = renderTree(driverProps)
runDriver()
await flush()
failed = readQueue()[0]
assert(failed.status === 'failed' && failed.error === 'queueNetworkError', 'network failures show an actionable localized message')

console.log('PASS task queue ordering, relay parsing, persistence, host enqueueRun, board relay UI and driver')
