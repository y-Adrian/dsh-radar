// Command view: AgentTeams team/task bottleneck projection, subagent lineage
// merging, graceful polling and the read-only host lineage route.
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { resolveReact } from './react-env.mjs'
import { apply, collectLineage, foldSession } from '../index.js'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__commandInternals = { DICTS, teamCommandInfo, commandTaskVisual, commandMemberActivity, commandBottleneckText, commandTeamStats, buildCommandRoots, commandCounts, commandFetchJson, loadCommandOpen, storeCommandOpen, useCommandData, CommandPanel }
${ANCHOR}`)

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }

// ----------------------------------------------------------------------
// Host: foldSession lineage fields + collectLineage projection
// ----------------------------------------------------------------------
{
  const folded = foldSession({ session: { id: 'C', parentSession: 'P', delegationDepth: 2, cwd: '/w' }, events: [] })
  check('foldSession keeps parentSession', folded.parentSession === 'P')
  check('foldSession keeps positive delegationDepth', folded.delegationDepth === 2)
  const plain = foldSession({ session: { id: 'P', origin: 'subagent', parentSession: '', delegationDepth: 0 }, events: [] })
  check('foldSession normalizes empty lineage fields', plain.parentSession === undefined && plain.delegationDepth === undefined && plain.origin === 'subagent')
}
{
  const records = [
    null,
    {},
    { header: { id: 'unrelated', title: 'ordinary', cwd: '/w' } },
    { header: { id: 'root', title: 'Root', cwd: '/w', createdAt: 10 } },
    { header: { id: 'sub1', parentSession: 'root', origin: 'subagent', delegationDepth: 1, cwd: '/w', createdAt: 20 } },
    { header: { id: 'sub1', parentSession: 'wrong', origin: 'subagent', delegationDepth: 9, createdAt: 99 } },
    { header: { id: 'sub2', parentSession: 'sub1', origin: 'subagent', delegationDepth: 2, createdAt: 30 } },
    { header: { id: 'orphan', parentSession: 'missing-parent', origin: 'subagent', createdAt: 40 } },
  ]
  const lineage = collectLineage(records)
  const byId = new Map(lineage.map(item => [item.id, item]))
  check('lineage includes ancestors and linked descendants', lineage.length === 4 && byId.has('root') && byId.has('sub1') && byId.has('sub2') && byId.has('orphan') && !byId.has('unrelated'))
  check('lineage keeps parent links and depth', byId.get('sub1').parentSession === 'root' && byId.get('sub1').delegationDepth === 1 && byId.get('sub2').delegationDepth === 2)
  check('lineage keeps unresolved parent id for client fallback', byId.get('orphan').parentSession === 'missing-parent')
  check('lineage deduplicates by id and drops private payload', lineage.filter(item => item.id === 'sub1').length === 1 && byId.get('sub1').delegationDepth === 1 && byId.get('root').title === undefined && byId.get('root').events === undefined)
  const cyclic = collectLineage([
    { header: { id: 'a', parentSession: 'b' } },
    { header: { id: 'b', parentSession: 'a' } },
  ])
  check('lineage survives a parent cycle', cyclic.length === 2)
  check('collectLineage tolerates non-array', collectLineage(undefined).length === 0)
}
{
  const registry = []
  const hostRecords = [
    { header: { id: 'root', title: 'Root' } },
    { header: { id: 'sub', parentSession: 'root', origin: 'subagent', delegationDepth: 1 } },
  ]
  const ctx = {
    get(name) {
      if (name === 'webServer') return { register(route) { registry.push(route); return () => {} } }
      if (name === 'connection') return { requestRejection: () => undefined }
      if (name === 'sessionQuery') return { readSession() {}, listSessions: async () => hostRecords }
      return undefined
    },
    effect(fn) { fn(); return () => {} },
    logger: { warn() {} },
  }
  apply(ctx)
  const route = registry.find(item => item.path === '/plugins/dsh-radar/lineage')
  check('lineage route registered as exact protected GET', route !== undefined && route.kind === 'exact' && route.auth === 'required')
  const invoke = async (method, headers = {}) => {
    const req = Readable.from([])
    req.method = method
    req.headers = headers
    const res = {
      status: 0, headers: undefined, body: '',
      writeHead(status, responseHeaders) { this.status = status; this.headers = responseHeaders },
      end(chunk) { this.body = chunk === undefined ? '' : String(chunk) },
    }
    await route.handler(req, res, { principal: { kind: 'owner' } })
    return { status: res.status, headers: res.headers, json: res.body === '' ? undefined : JSON.parse(res.body) }
  }
  const first = await invoke('GET')
  check('lineage route returns compact sessions', first.status === 200 && first.json.sessions.length === 2 && first.json.sessions[1].parentSession === 'root')
  check('lineage route sends ETag', typeof first.headers.etag === 'string' && first.headers['cache-control'] === 'no-store')
  const cached = await invoke('GET', { 'if-none-match': first.headers.etag })
  check('lineage route honours If-None-Match', cached.status === 304)
  const wrong = await invoke('POST')
  check('lineage route rejects write methods', wrong.status === 405)
  const denied = await (async () => {
    const req = Readable.from([])
    req.method = 'GET'
    req.headers = {}
    const res = { writeHead(status) { this.status = status }, end() {} }
    await route.handler(req, res, { principal: { kind: 'guest' } })
    return res.status
  })()
  check('lineage route stays owner-only', denied === 403)
}

// ----------------------------------------------------------------------
// Client environment + hook shim
// ----------------------------------------------------------------------
let slots = []
let hookIndex = 0
let effects = []
const shim = {
  useState(init) {
    const i = hookIndex++
    if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init
    return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }]
  },
  useRef(init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect(fn) { effects.push(fn) },
  useMemo(fn) { hookIndex++; return fn() },
  useCallback(fn) { hookIndex++; return fn() },
}
const store = new Map()
const docListeners = {}
const winListeners = {}
const intervals = []
globalThis.window = {
  __ModuleLoader__: { load() {} },
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener(name, fn) { (winListeners[name] = winListeners[name] || []).push(fn) },
  removeEventListener(name, fn) { winListeners[name] = (winListeners[name] || []).filter(item => item !== fn) },
  requestAnimationFrame(fn) { fn(); return 0 },
  cancelAnimationFrame() {},
  localStorage: {
    getItem(key) { return store.has(key) ? store.get(key) : null },
    setItem(key, value) { store.set(key, String(value)) },
    removeItem(key) { store.delete(key) },
  },
  navigator: { clipboard: { writeText: () => Promise.resolve() } },
}
globalThis.document = {
  hidden: false,
  title: 'DSH',
  addEventListener(name, fn) { (docListeners[name] = docListeners[name] || []).push(fn) },
  removeEventListener(name, fn) { docListeners[name] = (docListeners[name] || []).filter(item => item !== fn) },
  createElement: () => ({ style: {}, dataset: {}, appendChild() {}, remove() {}, setAttribute() {}, textContent: '' }),
  head: { appendChild() {} },
}
globalThis.setInterval = fn => { intervals.push({ fn, cleared: false }); return intervals.length }
globalThis.clearInterval = id => { if (intervals[id - 1]) intervals[id - 1].cleared = true }
globalThis.setTimeout = () => 0
globalThis.clearTimeout = () => {}
let fetchCalls = []
let fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({}) })
globalThis.fetch = async (url, options) => { fetchCalls.push({ url, options }); return fetchImpl(url, options) }

let loaded
;(0, eval)(src)
globalThis.window.__ModuleLoader__ = { load(mod) { loaded = mod } }
;(0, eval)(src)
loaded.factory(name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}, {})
const internals = globalThis.__commandInternals
const {
  teamCommandInfo, commandTaskVisual, commandMemberActivity, commandBottleneckText,
  commandTeamStats, buildCommandRoots, commandCounts, loadCommandOpen, storeCommandOpen,
  useCommandData, CommandPanel,
} = internals

const COMMAND_TEAMS_ROUTE = '/plugins/dsh-agent-teams/state?summary=1'
const COMMAND_TEAMS_FALLBACK_ROUTE = '/plugins/dsh-radar/teams'
const COMMAND_LINEAGE_ROUTE = '/plugins/dsh-radar/lineage'
const response = (status, payload) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => {
    if (payload instanceof Error) throw payload
    return payload
  },
})
const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve()
  await new Promise(resolve => setImmediate(resolve))
  for (let i = 0; i < 4; i += 1) await Promise.resolve()
}

// ----------------------------------------------------------------------
// Pure team/task helpers
// ----------------------------------------------------------------------
const team1 = {
  workspace: '/w/alpha',
  teamId: 't1',
  name: 'Alpha',
  description: 'Ship the command view',
  captainSessionId: 'C1',
  phase: 'running',
  members: [
    { id: 'M1', name: 'worker', role: 'dev', activity: 'working', done: 2, total: 4, unread: 2, currentTask: 't2' },
    { id: 'M2', name: 'reviewer', role: 'qa', activity: 'idle', currentTask: 't3', done: 1, total: 2, unread: 0 },
  ],
  tasks: [
    { id: 't1', subject: 'Setup', status: 'completed', assignee: 'worker', dependencies: [], updatedAt: 10 },
    { id: 't2', subject: 'Build', status: 'in_progress', assignee: 'worker', dependencies: ['t1'], updatedAt: 20 },
    { id: 't3', subject: 'Review', status: 'pending', assignee: 'reviewer', dependencies: ['t2'], updatedAt: 30 },
    { id: 't4', subject: 'Publish', status: 'pending', dependencies: ['t3', 'missing'], updatedAt: 40 },
    { id: 't5', subject: 'Hotfix', status: 'failed', assignee: 'reviewer', dependencies: [], updatedAt: 50 },
  ],
  captainInbox: [{ id: 'm1' }],
}
const translate = key => ({
  commandSummary: 'summary:{teams}/{agents}',
  teamWaitingOn: 'waiting:{deps}',
  teamWaitingDependency: 'waiting-dependency',
  teamWaitingOnEmpty: '',
  teamUnread: 'unread {n}',
  teamDependencyMissing: 'missing#{id}',
  teamStatusBlocked: 'blocked:{task}:{deps}',
  teamStatusStalled: 'stalled:{task}:{who}',
  teamStatusPlan: 'plan:{task}',
  teamStatusFailed: 'failed:{task}',
  teamStatusProgress: 'progress:{task}',
  teamStatusPending: 'pending:{task}',
  teamStatusHalted: 'halted',
  teamStatusEmpty: 'empty',
  teamStatusDone: 'done',
  teamCurrentTask: 'now:',
}[key] ?? key)

{
  const info = teamCommandInfo(team1)
  check('team info includes all tasks', info.tasks.length === 5)
  check('waiting tasks derived from unfinished dependencies', info.waiting.length === 2 && info.waiting[0].task.id === 't3' && info.waiting[0].dependencies[0].task.id === 't2')
  check('missing dependencies are kept', info.waitingById.get('t4').length === 2 && info.waitingById.get('t4')[1].task === undefined)
  check('failed task is not counted as waiting', info.waiting.every(item => item.task.id !== 't5'))
  check('active task is not stalled while its member works', info.active.length === 1 && info.stalled.length === 0)
  check('members and counts', info.members.length === 2 && info.done === 1 && info.failed.length === 1 && info.unread === 3)
  check('bottleneck prefers blocked work', info.bottleneck.kind === 'blocked' && info.bottleneck.task.id === 't3')
  const text = commandBottleneckText(team1, info, translate)
  check('bottleneck names task and dependency owner', text.includes('blocked:Review') && text.includes('@worker · Build'))
  const stats = commandTeamStats(info, translate)
  check('team stats include active/blocked/done/unread', stats.includes('teamTaskRunning 1') && stats.includes('teamBlocked 2') && stats.includes('teamTaskDone 1/5') && stats.includes('unread 3'))
  check('dependency label falls back for missing task', text.includes('teamStatusBlocked') === false && translate('teamDependencyMissing').replace('{id}', 'missing') === 'missing#missing')
}
{
  check('task visuals: completed', commandTaskVisual({ status: 'completed' }, true).key === 'teamTaskDone' && commandTaskVisual({ status: 'completed' }, true).tone === 'ok')
  check('task visuals: failed', commandTaskVisual({ status: 'failed' }, false).key === 'teamTaskFailed' && commandTaskVisual({ status: 'failed' }, false).tone === 'danger')
  check('task visuals: cancelled', commandTaskVisual({ status: 'cancelled' }, false).key === 'teamTaskCancelled')
  check('task visuals: blocked', commandTaskVisual({ status: 'pending' }, true).key === 'teamBlocked' && commandTaskVisual({ status: 'pending' }, true).tone === 'warn')
  check('task visuals: running/pending', commandTaskVisual({ status: 'in_progress' }, false).key === 'teamTaskRunning' && commandTaskVisual({ status: 'pending' }, false).key === 'teamTaskPending')
  check('member activity: approval wins', commandMemberActivity({ activity: 'working' }, { pendingInteraction: { kind: 'approval' } }).key === 'teamWaitingUserApproval')
  check('member activity: plan and plan-review', commandMemberActivity({}, { pendingInteraction: { kind: 'plan' } }).key === 'teamWaitingUserPlan' && commandMemberActivity({}, { pendingInteraction: { kind: 'plan-review' } }).key === 'teamWaitingUserPlan')
  check('member activity: question and custom pending', commandMemberActivity({}, { pendingInteraction: { kind: 'question' } }).key === 'teamWaitingUserQuestion' && commandMemberActivity({}, { pendingInteraction: { kind: 'other' } }).key === 'teamWaitingUserQuestion')
  check('member activity: working/idle/unknown', commandMemberActivity({ activity: 'working' }, undefined).key === 'teamActivityWorking' && commandMemberActivity({ activity: 'idle' }, undefined).key === 'teamActivityIdle' && commandMemberActivity({}, undefined).key === 'teamActivityUnknown')
}
{
  const halted = teamCommandInfo({ ...team1, halted: true })
  check('halted team reports halted bottleneck', halted.bottleneck.kind === 'halted' && commandBottleneckText({ ...team1, halted: true }, halted, translate) === 'halted')
  const staged = { ...team1, phase: 'staged' }
  const stagedInfo = teamCommandInfo(staged)
  check('staged team reports plan bottleneck', stagedInfo.bottleneck.kind === 'plan' && commandBottleneckText(staged, stagedInfo, translate) === 'plan:Review')
  const stalledTeam = { workspace: '/w/x', teamId: 'stall', name: 'Stall', captainSessionId: 'C2', phase: 'running', members: [], tasks: [{ id: 's1', subject: 'Refactor', status: 'in_progress', assignee: 'ghost', dependencies: [] }] }
  const stalledInfo = teamCommandInfo(stalledTeam)
  check('working task with idle/absent assignee is stalled', stalledInfo.active.length === 1 && stalledInfo.stalled.length === 1 && stalledInfo.bottleneck.kind === 'stalled')
  check('stalled text names task and assignee', commandBottleneckText(stalledTeam, stalledInfo, translate) === 'stalled:Refactor:@ghost')
  const failedInfo = teamCommandInfo({ ...team1, tasks: [team1.tasks[4]], members: [] })
  check('failed-only team reports failed task', failedInfo.bottleneck.kind === 'failed' && commandBottleneckText({}, failedInfo, translate) === 'failed:Hotfix')
  const progressInfo = teamCommandInfo({ ...team1, tasks: [{ ...team1.tasks[1], dependencies: [] }], members: [team1.members[0]] })
  check('active team reports progress', progressInfo.bottleneck.kind === 'progress' && commandBottleneckText({}, progressInfo, translate) === 'progress:Build')
  const pendingInfo = teamCommandInfo({ ...team1, tasks: [{ ...team1.tasks[2], dependencies: [] }], members: [team1.members[1]] })
  check('pending-only team reports next task', pendingInfo.bottleneck.kind === 'pending' && commandBottleneckText({}, pendingInfo, translate) === 'pending:Review')
  const emptyInfo = teamCommandInfo({ ...team1, tasks: [], members: [] })
  check('empty team', emptyInfo.bottleneck.kind === 'empty' && commandBottleneckText({}, emptyInfo, translate) === 'empty')
  const doneInfo = teamCommandInfo({ ...team1, tasks: [team1.tasks[0]], members: [team1.members[0]] })
  check('finished team', doneInfo.bottleneck.kind === 'done' && commandBottleneckText({}, doneInfo, translate) === 'done')
}

// ----------------------------------------------------------------------
// Lineage merge
// ----------------------------------------------------------------------
const lineage = [
  { id: 'C1', cwd: '/w/alpha', createdAt: 1, updatedAt: 9000 },
  { id: 'M1', parentSession: 'C1', origin: 'subagent', delegationDepth: 1, createdAt: 2 },
  { id: 'M1a', parentSession: 'M1', origin: 'subagent', delegationDepth: 2, createdAt: 3, cwd: '/w/alpha' },
  { id: 'M1a1', parentSession: 'M1a', origin: 'subagent', delegationDepth: 3, createdAt: 4 },
  { id: 'S2', cwd: '/w/beta', createdAt: 5 },
  { id: 'SA', parentSession: 'S2', origin: 'subagent', delegationDepth: 1, createdAt: 6 },
  { id: 'SA1', parentSession: 'SA', origin: 'subagent', delegationDepth: 2, createdAt: 7 },
]
const sessions = {
  phase: 'ready',
  ids: ['C1', 'S2', 'M1a', 'SA', 'SA1'],
  byId: {
    C1: { displayTitle: 'Captain One', cwd: '/w/alpha', updatedAt: 10000 },
    S2: { displayTitle: 'Side Quest', cwd: '/w/beta', updatedAt: 8000 },
    M1a: { displayTitle: 'Builder', cwd: '/w/alpha', updatedAt: 7000 },
    SA: { displayTitle: 'Scout', cwd: '/w/beta', updatedAt: 6000 },
    SA1: { displayTitle: 'Scout Child', cwd: '/w/beta', updatedAt: 5000 },
  },
}
{
  const roots = buildCommandRoots([team1], lineage, sessions)
  check('two logical roots (team captain + separate session)', roots.length === 2)
  const captain = roots[0]
  const side = roots[1]
  check('team root sorts first and carries team', captain.id === 'C1' && captain.teams.length === 1 && captain.teamCount === 1 && captain.title === 'Captain One')
  check('member removed from generic tree, its children promoted', captain.children.length === 1 && captain.children[0].id === 'M1a' && captain.children[0].title === 'Builder')
  check('grandchild stays under promoted branch', captain.children[0].children.length === 1 && captain.children[0].children[0].id === 'M1a1')
  check('subagent branch resolves titles through summaries', side.id === 'S2' && side.children.length === 1 && side.children[0].id === 'SA' && side.children[0].children[0].id === 'SA1' && side.children[0].title === 'Scout')
  const counts = commandCounts([team1], lineage)
  check('counts include team and unique agents', counts.teams === 1 && counts.agents === 6)
  check('counts tolerate garbage', commandCounts(undefined, null).teams === 0 && commandCounts(undefined, null).agents === 0)
  const synthetic = buildCommandRoots([{ workspace: '/w/ghost', teamId: 'g1', name: 'Ghost', members: [], tasks: [] }], [], { ids: [], byId: {} })
  check('team without captain gets a synthetic root', synthetic.length === 1 && synthetic[0].synthetic === true && synthetic[0].isCaptain === true && synthetic[0].teams[0].name === 'Ghost')
  const cycle = buildCommandRoots([], [{ id: 'a', parentSession: 'b' }, { id: 'b', parentSession: 'a' }], { ids: [], byId: {} })
  check('parent cycles never hang or disappear', cycle.length === 1 && cycle[0].children.length === 1 && cycle[0].children[0].children.length === 0)
  const dangling = buildCommandRoots([], [{ id: 'c', parentSession: 'gone' }], { ids: [], byId: {} })
  check('dangling parent still yields a root', dangling.length === 1 && dangling[0].id === 'c')
}

// ----------------------------------------------------------------------
// Preference persistence + polling hook graceful degradation
// ----------------------------------------------------------------------
{
  store.clear()
  check('command view defaults open', loadCommandOpen() === true)
  storeCommandOpen(false)
  check('command view remembers collapsed state', loadCommandOpen() === false && store.get('dsh-radar:command-open') === '0')
  storeCommandOpen(true)
  check('command view remembers open state', loadCommandOpen() === true && store.get('dsh-radar:command-open') === '1')
  store.clear()
}
const mountCommand = () => {
  slots = []
  hookIndex = 0
  effects = []
  const renderValue = () => { hookIndex = 0; effects = []; return useCommandData() }
  renderValue()
  const cleanups = []
  for (const fn of effects) { const value = fn(); if (typeof value === 'function') cleanups.push(value) }
  return { value: () => renderValue(), cleanup: () => { for (const fn of cleanups) fn() } }
}
{
  fetchCalls = []
  document.hidden = false
  fetchImpl = async url => url === COMMAND_TEAMS_ROUTE
    ? response(200, { teams: [team1] })
    : response(200, { sessions: lineage })
  const mounted = mountCommand()
  await flush()
  const value = mounted.value()
  check('hook reads both routes with same-origin credentials', fetchCalls.length === 2 && fetchCalls.every(call => call.options.credentials === 'same-origin') && fetchCalls.some(call => call.url === COMMAND_TEAMS_ROUTE) && fetchCalls.some(call => call.url === COMMAND_LINEAGE_ROUTE))
  check('hook stores both payloads', value.phase === 'ready' && value.teams.length === 1 && value.lineage.length === 7 && value.teamsError === '' && value.lineageError === '')
  check('hook updates timestamp', typeof value.updatedAt === 'number' && value.updatedAt > 0)
  mounted.cleanup()
  check('hook clears polling interval on unmount', intervals.length === 1 && intervals[0].cleared === true)
}
{
  fetchCalls = []
  document.hidden = true
  fetchImpl = async () => { throw new Error('must not fetch while hidden') }
  const mounted = mountCommand()
  await flush()
  check('hidden page skips polling', fetchCalls.length === 0)
  mounted.cleanup()
  document.hidden = false
}
{
  fetchCalls = []
  document.hidden = false
  fetchImpl = async url => url === COMMAND_TEAMS_ROUTE
    ? response(404, { error: 'missing plugin' })
    : response(500, { error: 'boom' })
  const mounted = mountCommand()
  await flush()
  const value = mounted.value()
  check('missing AgentTeams is silent and empty', value.teams.length === 0 && value.teamsError === '' && value.lineage.length === 0)
  check('lineage server error is surfaced without killing command view', value.phase === 'ready' && value.lineageError === 'HTTP 500')
  mounted.cleanup()
}
{
  fetchCalls = []
  document.hidden = false
  fetchImpl = async url => {
    if (url === COMMAND_TEAMS_ROUTE) throw new Error('offline')
    if (url === COMMAND_TEAMS_FALLBACK_ROUTE) return response(404, { error: 'missing fallback' })
    return response(200, { sessions: lineage })
  }
  const mounted = mountCommand()
  await flush()
  let value = mounted.value()
  check('one source failing keeps the other', value.teams.length === 0 && value.teamsError === 'offline' && value.lineage.length === 7 && value.lineageError === '')
  fetchImpl = async url => url === COMMAND_TEAMS_ROUTE
    ? response(200, { teams: [team1] })
    : response(200, { sessions: [] })
  await value.reload()
  await flush()
  value = mounted.value()
  check('manual reload refreshes both sources', value.teams.length === 1 && value.teamsError === '' && value.lineage.length === 0)
  mounted.cleanup()
}
{
  fetchCalls = []
  document.hidden = false
  fetchImpl = async url => url === COMMAND_TEAMS_ROUTE
    ? response(200, { teams: 'not-an-array' })
    : response(200, { sessions: 'not-an-array' })
  const mounted = mountCommand()
  await flush()
  const value = mounted.value()
  check('malformed payloads degrade to empty lists', value.teams.length === 0 && value.lineage.length === 0 && value.teamsError === '' && value.lineageError === '')
  mounted.cleanup()
}
{
  fetchCalls = []
  document.hidden = false
  fetchImpl = async url => {
    if (url === COMMAND_TEAMS_ROUTE) return response(400, {})
    if (url === COMMAND_TEAMS_FALLBACK_ROUTE) return response(200, { teams: [team1] })
    return response(200, { sessions: lineage })
  }
  const mounted = mountCommand()
  await flush()
  const value = mounted.value()
  check('failed AgentTeams state falls back to radar host reader', value.phase === 'ready' && value.teams.length === 1 && value.teams[0].teamId === 't1' && value.teamsError === '' && value.lineage.length === 7)
  check('fallback request keeps same-origin credentials', fetchCalls.filter(call => call.url === COMMAND_TEAMS_FALLBACK_ROUTE).length === 1 && fetchCalls.find(call => call.url === COMMAND_TEAMS_FALLBACK_ROUTE).options.credentials === 'same-origin')
  check('lineage still loads through the fallback', value.lineageError === '' && fetchCalls.some(call => call.url === COMMAND_LINEAGE_ROUTE))
  mounted.cleanup()
}
{
  fetchCalls = []
  document.hidden = false
  fetchImpl = async url => {
    if (url === COMMAND_TEAMS_ROUTE) return response(400, {})
    if (url === COMMAND_TEAMS_FALLBACK_ROUTE) return response(500, { error: 'boom' })
    return response(200, { sessions: lineage })
  }
  const mounted = mountCommand()
  await flush()
  const value = mounted.value()
  check('original AgentTeams error is kept when the fallback also fails', value.teams.length === 0 && value.teamsError === 'HTTP 400' && value.lineage.length === 7 && value.lineageError === '')
  mounted.cleanup()
}

// ----------------------------------------------------------------------
// CommandPanel rendering + interactions
// ----------------------------------------------------------------------
const walk = (node, visit) => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') { visit({ text: String(node) }); return }
  if (Array.isArray(node)) { node.forEach(child => walk(child, visit)); return }
  if (typeof node.type === 'function') { walk(node.type(node.props), visit); return }
  visit(node)
  if (node.props && node.props.children !== undefined) walk(node.props.children, visit)
}
const collectText = tree => {
  const parts = []
  walk(tree, node => { if (node.text !== undefined) parts.push(node.text) })
  return parts.join('|')
}
const findOne = (tree, predicate) => {
  let found
  walk(tree, node => { if (found === undefined && node !== null && typeof node === 'object' && node.props && predicate(node)) found = node })
  return found
}
const findAll = (tree, predicate) => {
  const found = []
  walk(tree, node => { if (node !== null && typeof node === 'object' && node.props && predicate(node)) found.push(node) })
  return found
}
const statuses = new Map([['M1', { pendingInteraction: { kind: 'approval' }, running: false }]])
const openCalls = []
let setOpenCalls = []
let reloadCount = 0
const panelProps = {
  t: translate,
  teams: [team1],
  lineage,
  sessions,
  statuses,
  open: false,
  setOpen: value => { setOpenCalls.push(value) },
  reload: () => { reloadCount += 1 },
  teamsError: '',
  lineageError: '',
  updatedAt: 12345,
  openRow: id => { openCalls.push(id) },
}
{
  hookIndex = 0
  const tree = CommandPanel(panelProps)
  check('panel renders when roots exist', tree !== null && tree.props['data-command-panel'] === '1')
  check('collapsed panel shows summary but no team tree', collectText(tree).includes('summary:1/6') && findAll(tree, node => node.props['data-command-team'] !== undefined).length === 0)
  setOpenCalls = []
  const head = findOne(tree, node => node.type === 'button' && node.props['aria-expanded'] === false)
  check('panel header is a toggle button', head !== undefined)
  head.props.onClick()
  check('panel header requests expand', setOpenCalls.length === 1 && setOpenCalls[0] === true)
  const refresh = findOne(tree, node => node.type === 'button' && node.props.title === 'commandRefresh')
  refresh.props.onClick()
  check('panel refresh button reloads', reloadCount === 1)
}
{
  hookIndex = 0
  const tree = CommandPanel({ ...panelProps, open: true })
  const heading = collectText(tree)
  check('expanded panel shows team and stats', heading.includes('Alpha') && heading.includes('teamTaskRunning 1') && heading.includes('summary:1/6'))
  check('team card shows blocked bottleneck', findAll(tree, node => node.props['data-team-bottleneck'] !== undefined).some(node => node.props['data-team-bottleneck'] === 'blocked') && heading.includes('blocked:Review') && heading.includes('@worker · Build'))
  const members = findAll(tree, node => node.props['data-command-member'] !== undefined)
  check('all members render', members.length === 2)
  const workerRow = members.find(node => node.props['data-command-member'] === 'worker')
  const workerText = collectText(workerRow)
  check('member shows approval state, role, current task, unread', workerText.includes('teamWaitingUserApproval') && workerText.includes('dev') && workerText.includes('now: Build') && workerText.includes('unread 2'))
  const reviewerRow = members.find(node => node.props['data-command-member'] === 'reviewer')
  check('idle member shows idle state', collectText(reviewerRow).includes('teamActivityIdle'))
  check('blocked member shows waiting-dependency tag', collectText(reviewerRow).includes('waiting-dependency') && findOne(reviewerRow, node => node.props['data-member-blocked'] === '1') !== undefined)
  check('working member without blocked task has no waiting-dependency tag', !workerText.includes('waiting-dependency'))
  const workerButton = findOne(workerRow, node => node.type === 'button' && node.props.title === 'teamOpenMember')
  check('member row is clickable', workerButton !== undefined)
  workerButton.props.onClick()
  check('clicking member opens its session', openCalls.includes('M1'))
  const rootButton = findOne(tree, node => node.type === 'button' && node.props['data-command-node'] === 'C1')
  check('root session row is clickable', rootButton !== undefined)
  rootButton.props.onClick()
  check('clicking root opens captain session', openCalls.includes('C1'))
  const tasks = findAll(tree, node => node.props['data-command-task'] !== undefined)
  check('all tasks render', tasks.length === 5)
  const taskStatus = id => tasks.find(node => String(node.props['data-command-task']) === id).props['data-task-status']
  check('task status attributes', taskStatus('t1') === 'teamTaskDone' && taskStatus('t2') === 'teamTaskRunning' && taskStatus('t3') === 'teamBlocked' && taskStatus('t4') === 'teamBlocked' && taskStatus('t5') === 'teamTaskFailed')
  const reviewText = collectText(tasks.find(node => String(node.props['data-command-task']) === 't3'))
  check('task row shows waiting dependency owner and subject', reviewText.includes('waiting:@worker · Build') && reviewText.includes('@reviewer'))
  const publishText = collectText(tasks.find(node => String(node.props['data-command-task']) === 't4'))
  check('missing dependency is labelled explicitly', publishText.includes('missing#missing') && publishText.includes('teamUnassigned'))
  check('collapsed-looking children rendered recursively', heading.includes('Builder') && heading.includes('Captain One'))
}
{
  hookIndex = 0
  const empty = CommandPanel({ ...panelProps, teams: [], lineage: [], sessions: { ids: [], byId: {} } })
  check('panel hides itself when no team or subagent exists', empty === null)
  hookIndex = 0
  const errored = CommandPanel({ ...panelProps, open: true, teamsError: 'HTTP 500', lineageError: 'offline' })
  const errorText = collectText(errored)
  check('source errors render independently', errorText.includes('commandTeamsError') && errorText.includes('HTTP 500') && errorText.includes('commandLineageError') && errorText.includes('offline'))
}

console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
