// Command view: AgentTeams team/task bottleneck projection, subagent lineage
// merging, graceful polling and the read-only host lineage route.
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { resolveReact } from './react-env.mjs'
import { apply, collectLineage, foldSession } from '../index.js'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__commandInternals = { DICTS, teamCommandInfo, commandTaskVisual, commandMemberActivity, commandBottleneckText, commandTeamStats, buildCommandRoots, buildCommandWorkspaces, filterCommandWorkspaces, commandCounts, commandArchivedSessionIds, commandFetchJson, loadCommandOpen, storeCommandOpen, loadCommandMonitoredWorkspaces, storeCommandMonitoredWorkspaces, useCommandData, CommandPanel }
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
    { header: { id: 'root', title: 'Root', cwd: '/w', createdAt: 10, updatedAt: 15 } },
    { header: { id: 'sub1', parentSession: 'root', origin: 'subagent', delegationDepth: 1, cwd: '/w', createdAt: 20, updatedAt: 25 } },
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
  check('lineage keeps activity timestamps for the command-view recency window', byId.get('root').createdAt === 10 && byId.get('root').updatedAt === 15 && byId.get('sub1').updatedAt === 25)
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
  commandTeamStats, buildCommandRoots, buildCommandWorkspaces, filterCommandWorkspaces, commandCounts, commandArchivedSessionIds, loadCommandOpen, storeCommandOpen,
  loadCommandMonitoredWorkspaces, storeCommandMonitoredWorkspaces,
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
  commandSummary: 'summary:{teams}/{agents}/{workspaces}',
  commandScopeAll: 'scope-all:{n}',
  commandScopeCount: 'scope-count:{selected}/{total}',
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
  const roots = buildCommandRoots([team1], lineage, sessions, { now: 10000 })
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
  const synthetic = buildCommandRoots([{ workspace: '/w/ghost', teamId: 'g1', name: 'Ghost', members: [], tasks: [] }], [], { ids: [], byId: {} }, { now: 10000 })
  check('team without captain gets a synthetic root', synthetic.length === 1 && synthetic[0].synthetic === true && synthetic[0].isCaptain === true && synthetic[0].teams[0].name === 'Ghost')
  const cycle = buildCommandRoots([], [{ id: 'a', parentSession: 'b' }, { id: 'b', parentSession: 'a' }], { ids: [], byId: {} }, { now: 10000 })
  check('parent cycles never hang or disappear', cycle.length === 1 && cycle[0].children.length === 1 && cycle[0].children[0].children.length === 0)
  const dangling = buildCommandRoots([], [{ id: 'c', parentSession: 'gone' }], { ids: [], byId: {} }, { now: 10000 })
  check('dangling parent still yields a root', dangling.length === 1 && dangling[0].id === 'c')
}
{
  const activeSessions = {
    phase: 'ready',
    ids: ['A', 'B', 'D', 'E', 'K'],
    byId: {
      A: { displayTitle: 'Active in alpha', cwd: '/work/alpha', updatedAt: 300 },
      B: { displayTitle: 'Pending in beta', cwd: '/work/beta', updatedAt: 200 },
      D: { displayTitle: 'Idle in gamma', cwd: '/work/gamma', updatedAt: 100 },
      E: { displayTitle: 'Sub in alpha', origin: 'subagent', parentSession: 'A', delegationDepth: 1, cwd: '/work/alpha', updatedAt: 150 },
      K: { displayTitle: 'Completed in gamma', cwd: '/work/gamma', updatedAt: 50 },
    },
  }
  const wsStatuses = new Map([
    ['A', { running: true }],
    ['B', { pendingInteraction: { kind: 'approval' }, running: false }],
    ['D', { running: false }],
    ['K', { running: false }],
  ])
  const view = buildCommandWorkspaces([], [], activeSessions, wsStatuses, 'A', undefined, 10000)
  const keys = view.workspaces.map(ws => ws.key)
  check('workspace view lists every known workspace', keys.length === 3 && keys.includes('alpha') && keys.includes('beta') && keys.includes('gamma'))
  check('active workspace sorts first and is marked', view.workspaces[0].key === 'alpha' && view.workspaces[0].active === true && view.activeKey === 'alpha')
  check('inactive workspaces are not marked active', view.workspaces.filter(ws => ws.active).length === 1)
  const alpha = view.workspaces.find(ws => ws.key === 'alpha')
  const beta = view.workspaces.find(ws => ws.key === 'beta')
  const gamma = view.workspaces.find(ws => ws.key === 'gamma')
  check('every unarchived session becomes a root, including idle and completed ones', alpha.roots[0].id === 'A' && alpha.roots[0].children[0].id === 'E' && beta.roots.length === 1 && beta.roots[0].id === 'B' && gamma.roots.map(root => root.id).join(',') === 'D,K')
  check('workspace counts cover teams, agents and ordinary sessions', alpha.teamCount === 0 && alpha.agentCount === 1 && alpha.sessionCount === 1 && beta.sessionCount === 1 && gamma.sessionCount === 2)
  const byActive = buildCommandWorkspaces([], [], activeSessions, new Map(), 'D', undefined, 10000)
  check('active session is included even when idle', byActive.workspaces[0].key === 'gamma' && byActive.workspaces[0].active === true && byActive.workspaces[0].roots[0].id === 'D')
  const withTeam = buildCommandWorkspaces([team1], lineage, sessions, new Map([['S2', { running: true }]]), 'C1', undefined, 10000)
  const alphaTeam = withTeam.workspaces.find(ws => ws.key === 'alpha')
  check('team roots remain grouped under their workspace', alphaTeam.active === true && alphaTeam.roots[0].id === 'C1' && alphaTeam.roots[0].teams.length === 1 && alphaTeam.teamCount === 1 && withTeam.workspaces.some(ws => ws.key === 'beta' && ws.roots.length === 1))
  check('monitor filter defaults to every workspace', filterCommandWorkspaces(withTeam, null) === withTeam && filterCommandWorkspaces(withTeam, undefined) === withTeam)
  const betaOnly = filterCommandWorkspaces(withTeam, ['beta'])
  check('monitor allow-list limits sections and roots', betaOnly.workspaces.length === 1 && betaOnly.workspaces[0].key === 'beta' && betaOnly.roots.length === 1 && betaOnly.roots[0].id === 'S2' && betaOnly.activeKey === '')
  check('monitor allow-list limits team and agent counts', betaOnly.counts.teams === 0 && betaOnly.counts.agents === betaOnly.workspaces[0].agentCount && betaOnly.counts.agents > 0)
  const alphaOnly = filterCommandWorkspaces(withTeam, new Set(['alpha']))
  check('monitor allow-list accepts a Set and keeps the active workspace', alphaOnly.workspaces.length === 1 && alphaOnly.activeKey === 'alpha' && alphaOnly.counts.teams === 1)
  const both = filterCommandWorkspaces(withTeam, ['beta', 'alpha'])
  check('selecting all known workspaces restores full counts', both.counts.teams === withTeam.counts.teams && both.counts.agents === withTeam.counts.agents && both.roots.length === withTeam.roots.length)
  const none = filterCommandWorkspaces(withTeam, [])
  check('empty allow-list hides every workspace and count', none.workspaces.length === 0 && none.roots.length === 0 && none.counts.teams === 0 && none.counts.agents === 0 && none.activeKey === '')
  check('stale workspace keys do not include unknown workspaces', filterCommandWorkspaces(withTeam, ['deleted-workspace']).workspaces.length === 0)
}
const archiveLineage = [
    { id: 'R', cwd: '/w/archived', createdAt: 100 },
    { id: 'M1', parentSession: 'R', origin: 'subagent', cwd: '/w/archived', createdAt: 110 },
    { id: 'M1a', parentSession: 'M1', origin: 'subagent', cwd: '/w/archived', createdAt: 120 },
    { id: 'F', parentSession: 'R', cwd: '/w/alpha', createdAt: 130 },
    { id: 'FM', parentSession: 'F', origin: 'subagent', cwd: '/w/alpha', createdAt: 140 },
    { id: 'U', cwd: '/w/beta', createdAt: 150 },
    { id: 'UM', parentSession: 'U', origin: 'subagent', cwd: '/w/beta', createdAt: 160 },
  ]
  const archiveSessions = {
    phase: 'ready',
    ids: ['R', 'M1', 'M1a', 'F', 'FM', 'U', 'UM'],
    byId: {
      R: { displayTitle: 'Archived Captain', cwd: '/w/archived', updatedAt: 900 },
      M1: { displayTitle: 'Archived Worker', cwd: '/w/archived', origin: 'subagent', parentSession: 'R', delegationDepth: 1, updatedAt: 800 },
      M1a: { displayTitle: 'Archived Subchild', cwd: '/w/archived', origin: 'subagent', parentSession: 'M1', delegationDepth: 2, updatedAt: 700 },
      F: { displayTitle: 'Fork kept', cwd: '/w/alpha', parentSession: 'R', updatedAt: 600 },
      FM: { displayTitle: 'Fork child', cwd: '/w/alpha', origin: 'subagent', parentSession: 'F', delegationDepth: 1, updatedAt: 500 },
      U: { displayTitle: 'Live Captain', cwd: '/w/beta', updatedAt: 400 },
      UM: { displayTitle: 'Live Child', cwd: '/w/beta', origin: 'subagent', parentSession: 'U', delegationDepth: 1, updatedAt: 300 },
    },
  }
  const archiveTeam = {
    teamId: 'old', name: 'Old Team', workspace: '/w/archived', captainSessionId: 'R', phase: 'running',
    members: [{ id: 'M1', name: 'worker', role: 'dev', activity: 'working' }],
    tasks: [{ id: 'a', subject: 'Old task', status: 'in_progress', assignee: 'worker' }],
  }
  const liveTeam = {
    teamId: 'live', name: 'Live Team', workspace: '/w/beta', captainSessionId: 'U', phase: 'running',
    members: [{ id: 'UM', name: 'helper', role: 'dev', activity: 'working' }],
    tasks: [{ id: 'b', subject: 'Live task', status: 'in_progress', assignee: 'helper' }],
  }
  const archiveStatuses = new Map([
    ['R', { running: true }],
    ['M1', { running: true }],
    ['F', { running: true }],
    ['U', { running: true }],
  ])
  const archived = commandArchivedSessionIds(archiveLineage, archiveSessions, new Set(['R']))
  check('archived captain hides all nested subagent descendants', archived.has('R') && archived.has('M1') && archived.has('M1a'))
  check('archived session does not hide independent fork or its subagent', !archived.has('F') && !archived.has('FM'))
  check('unrelated sessions stay visible', !archived.has('U') && !archived.has('UM'))
  check('archived input tolerates garbage', commandArchivedSessionIds(null, undefined, 'R').size === 0 && commandArchivedSessionIds([], null, null).size === 0)
  const ghostArchived = buildCommandRoots(
    [{ captainSessionId: 'Z', workspace: '/w/z', name: 'Ghost Team', members: [], tasks: [] }],
    [],
    { ids: [], byId: {} },
    { archivedSessionIds: ['Z'], now: 10000 },
  )
  check('archived captain hides its team even without a session summary', ghostArchived.length === 0)
  const archivedView = buildCommandWorkspaces([archiveTeam, liveTeam], archiveLineage, archiveSessions, archiveStatuses, 'R', ['R'], 10000)
  const archivedKeys = archivedView.workspaces.map(ws => ws.key)
  check('archived-only workspace disappears from command view', archivedKeys.length === 2 && archivedKeys.includes('alpha') && archivedKeys.includes('beta') && !archivedKeys.includes('archived'))
  check('archived sessions never become roots or mark a workspace active', archivedView.roots.length === 2 && archivedView.activeKey === '' && archivedView.workspaces.every(ws => ws.active === false))
  const forkWorkspace = archivedView.workspaces.find(ws => ws.key === 'alpha')
  const liveWorkspace = archivedView.workspaces.find(ws => ws.key === 'beta')
  check('unarchived fork survives with its visible child', forkWorkspace.roots.length === 1 && forkWorkspace.roots[0].id === 'F' && forkWorkspace.roots[0].children.length === 1 && forkWorkspace.roots[0].children[0].id === 'FM')
  check('archived team and its tasks are removed, visible team remains', liveWorkspace.roots.length === 1 && liveWorkspace.roots[0].id === 'U' && liveWorkspace.roots[0].teams.length === 1 && liveWorkspace.roots[0].teams[0].name === 'Live Team' && !JSON.stringify(archivedView.roots).includes('Old Team'))
  check('summary counts exclude archived teams and agents', archivedView.counts.teams === 1 && archivedView.counts.agents === 2)
  check('monitor picker only offers unarchived workspaces', filterCommandWorkspaces(archivedView, null).workspaces.length === 2)

// ----------------------------------------------------------------------
// Recent activity window (five rolling days)
// ----------------------------------------------------------------------
const RECENCY_NOW = 2_000_000_000_000
const RECENCY_DAY = 24 * 60 * 60 * 1000
const RECENCY_CUTOFF = RECENCY_NOW - 5 * RECENCY_DAY
{
  const recentSessions = {
    ids: ['fresh', 'edge', 'stale', 'activeOld', 'oldParent', 'oldChild', 'oldLeaf', 'undated'],
    byId: {
      fresh: { displayTitle: 'Fresh root', cwd: '/w/alpha', updatedAt: RECENCY_NOW - RECENCY_DAY },
      edge: { displayTitle: 'Edge root', cwd: '/w/alpha', updatedAt: RECENCY_CUTOFF },
      stale: { displayTitle: 'Beta stale', cwd: '/w/beta', updatedAt: RECENCY_CUTOFF - 1 },
      activeOld: { displayTitle: 'Open old', cwd: '/w/gamma', updatedAt: RECENCY_NOW - 12 * RECENCY_DAY },
      oldParent: { displayTitle: 'Old parent', cwd: '/w/alpha', updatedAt: RECENCY_NOW - 10 * RECENCY_DAY },
      oldChild: { displayTitle: 'Fresh descendant', cwd: '/w/alpha', origin: 'subagent', parentSession: 'oldParent', delegationDepth: 1, updatedAt: RECENCY_NOW - 2 * RECENCY_DAY },
      oldLeaf: { displayTitle: 'Leaf hidden', cwd: '/w/alpha', origin: 'subagent', parentSession: 'fresh', delegationDepth: 1, updatedAt: RECENCY_CUTOFF - 1 },
      undated: { displayTitle: 'Void undated', cwd: '/w/void' },
    },
  }
  const recentView = buildCommandWorkspaces([], [], recentSessions, new Map(), 'activeOld', undefined, RECENCY_NOW)
  const recentKeys = recentView.workspaces.map(ws => ws.key)
  check('workspaces and sessions without activity for five days disappear', recentKeys.join(',') === 'gamma,alpha' && !recentKeys.includes('beta') && !recentKeys.includes('void'))
  const alphaView = recentView.workspaces.find(ws => ws.key === 'alpha')
  const gammaView = recentView.workspaces.find(ws => ws.key === 'gamma')
  check('activity cutoff is inclusive at exactly five days and excludes one millisecond older', alphaView.roots.some(root => root.id === 'edge') && !JSON.stringify(recentView.roots).includes('Beta stale'))
  check('active session stays visible even when its timestamp is old', gammaView !== undefined && gammaView.active === true && gammaView.roots.length === 1 && gammaView.roots[0].id === 'activeOld' && gammaView.latestAt === RECENCY_NOW && recentView.activeKey === 'gamma')
  const withoutActive = buildCommandWorkspaces([], [], recentSessions, new Map(), '', undefined, RECENCY_NOW)
  check('old sessions disappear normally when they are no longer active', withoutActive.workspaces.map(ws => ws.key).join(',') === 'alpha' && withoutActive.activeKey === '')
  check('recent child keeps its old parent as a connector', alphaView.roots.map(root => root.id).join(',') === 'fresh,oldParent,edge' && alphaView.roots.find(root => root.id === 'oldParent').children.map(child => child.id).join(',') === 'oldChild')
  check('stale child is pruned beneath a fresh parent', alphaView.roots.find(root => root.id === 'fresh').children.length === 0 && !JSON.stringify(recentView.roots).includes('Leaf hidden'))
  check('workspace session and agent counts omit stale sessions and branches', alphaView.sessionCount === 3 && alphaView.agentCount === 1 && gammaView.sessionCount === 1 && gammaView.agentCount === 0 && recentView.counts.teams === 0 && recentView.counts.agents === 1)
  const undatedOnly = { ids: ['undated'], byId: { undated: recentSessions.byId.undated } }
  check('without activity timestamps stale sessions cannot stay visible by accident', buildCommandWorkspaces([], [], undatedOnly, new Map(), '', undefined, RECENCY_NOW).workspaces.length === 0)
}
{
  const member = id => ({ id, name: id, role: 'worker', activity: 'idle', done: 0, total: 0, currentTask: '', unread: 0 })
  const task = (id, updatedAt, createdAt) => ({ id, subject: id, status: 'in_progress', assignee: 'worker', dependencies: [], updatedAt, ...(createdAt === undefined ? {} : { createdAt }) })
  const makeTeam = ({ id, name, workspace = '/w/team', captain, members, tasks, createdAt, updatedAt }) => ({
    workspace, teamId: id, name, captainSessionId: captain, phase: 'running',
    members: members.map(member), tasks, createdAt, ...(updatedAt === undefined ? {} : { updatedAt }),
  })
  const teamSessions = {
    ids: ['capStale', 'staleWorker', 'capTask', 'taskWorker', 'capCaptain', 'captainWorker', 'capCreated', 'createdWorker', 'capTaskCreated', 'taskCreatedWorker', 'capMember', 'recentMember'],
    byId: {
      capStale: { displayTitle: 'Old captain', cwd: '/w/stale-team', updatedAt: RECENCY_NOW - 20 * RECENCY_DAY },
      staleWorker: { displayTitle: 'Old worker', cwd: '/w/stale-team', origin: 'subagent', parentSession: 'capStale', delegationDepth: 1, updatedAt: RECENCY_NOW - 20 * RECENCY_DAY },
      capTask: { displayTitle: 'Task captain', cwd: '/w/team', updatedAt: RECENCY_NOW - 20 * RECENCY_DAY },
      taskWorker: { displayTitle: 'Task worker', cwd: '/w/team', origin: 'subagent', parentSession: 'capTask', delegationDepth: 1, updatedAt: RECENCY_NOW - 20 * RECENCY_DAY },
      capCaptain: { displayTitle: 'Captain alive', cwd: '/w/team', updatedAt: RECENCY_NOW - RECENCY_DAY },
      captainWorker: { displayTitle: 'Captain worker', cwd: '/w/team', origin: 'subagent', parentSession: 'capCaptain', delegationDepth: 1, updatedAt: RECENCY_NOW - 20 * RECENCY_DAY },
      capCreated: { displayTitle: 'Created captain', cwd: '/w/team', updatedAt: RECENCY_NOW - 20 * RECENCY_DAY },
      createdWorker: { displayTitle: 'Created worker', cwd: '/w/team', origin: 'subagent', parentSession: 'capCreated', delegationDepth: 1, updatedAt: RECENCY_NOW - 20 * RECENCY_DAY },
      capTaskCreated: { displayTitle: 'Task created captain', cwd: '/w/team', updatedAt: RECENCY_NOW - 20 * RECENCY_DAY },
      taskCreatedWorker: { displayTitle: 'Task created worker', cwd: '/w/team', origin: 'subagent', parentSession: 'capTaskCreated', delegationDepth: 1, updatedAt: RECENCY_NOW - 20 * RECENCY_DAY },
      capMember: { displayTitle: 'Member captain', cwd: '/w/team', updatedAt: RECENCY_NOW - 20 * RECENCY_DAY },
      recentMember: { displayTitle: 'Member alive', cwd: '/w/team', origin: 'subagent', parentSession: 'capMember', delegationDepth: 1, updatedAt: RECENCY_NOW - RECENCY_DAY },
    },
  }
  const oldAt = RECENCY_NOW - 20 * RECENCY_DAY
  const staleTeam = makeTeam({ id: 'stale', name: 'Stale Team', workspace: '/w/stale-team', captain: 'capStale', members: ['staleWorker'], tasks: [task('staleTask', RECENCY_NOW - 6 * RECENCY_DAY)], createdAt: oldAt })
  const freshTeams = [
    makeTeam({ id: 'task', name: 'Fresh task', captain: 'capTask', members: ['taskWorker'], tasks: [task('recentTask', RECENCY_NOW - 2 * RECENCY_DAY)], createdAt: oldAt }),
    makeTeam({ id: 'captain', name: 'Fresh captain', captain: 'capCaptain', members: ['captainWorker'], tasks: [task('oldTask', oldAt)], createdAt: oldAt }),
    makeTeam({ id: 'created', name: 'Fresh team', captain: 'capCreated', members: ['createdWorker'], tasks: [task('oldTask', oldAt)], createdAt: RECENCY_NOW - 3 * RECENCY_DAY }),
    makeTeam({ id: 'taskCreated', name: 'Fresh task creation', captain: 'capTaskCreated', members: ['taskCreatedWorker'], tasks: [task('createdTask', 0, RECENCY_NOW - 2 * RECENCY_DAY)], createdAt: oldAt }),
    makeTeam({ id: 'member', name: 'Fresh member', captain: 'capMember', members: ['recentMember'], tasks: [task('oldTask', oldAt)], createdAt: oldAt }),
  ]
  const teamView = buildCommandWorkspaces([staleTeam, ...freshTeams], [], teamSessions, new Map(), 'capTask', undefined, RECENCY_NOW)
  const workspace = teamView.workspaces.find(ws => ws.key === 'team')
  const shown = workspace === undefined ? [] : workspace.roots.flatMap(root => root.teams.map(team => team.name))
  check('team stays visible when active through a recent task, captain, team creation, task creation or member', ['Fresh task', 'Fresh captain', 'Fresh team', 'Fresh task creation', 'Fresh member'].every(name => shown.includes(name)) && shown.length === 5 && workspace.teamCount === 5)
  check('fully stale team and its workspace disappear', !shown.includes('Stale Team') && !teamView.workspaces.some(ws => ws.key === 'stale-team') && teamView.counts.teams === 5)
  const activeMemberView = buildCommandWorkspaces([staleTeam], [], {
    ids: ['capStale', 'staleWorker'],
    byId: { capStale: teamSessions.byId.capStale, staleWorker: teamSessions.byId.staleWorker },
  }, new Map(), 'staleWorker', undefined, RECENCY_NOW)
  check('active member keeps an otherwise stale team and workspace visible', activeMemberView.workspaces.length === 1 && activeMemberView.activeKey === 'stale-team' && activeMemberView.workspaces[0].roots[0].teams.map(team => team.name).join(',') === 'Stale Team')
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
  check('monitored workspaces default to all', loadCommandMonitoredWorkspaces() === null)
  storeCommandMonitoredWorkspaces(['alpha', 'beta', 'alpha', '', 42])
  check('monitored workspaces remember a cleaned allow-list', JSON.stringify(loadCommandMonitoredWorkspaces()) === '["alpha","beta"]' && store.get('dsh-radar:command-monitored-workspaces') === '["alpha","beta"]')
  storeCommandMonitoredWorkspaces([])
  check('explicitly selecting none is distinct from monitoring all', Array.isArray(loadCommandMonitoredWorkspaces()) && loadCommandMonitoredWorkspaces().length === 0 && store.get('dsh-radar:command-monitored-workspaces') === '[]')
  storeCommandMonitoredWorkspaces(null)
  check('reset removes the allow-list and restores monitor-all default', !store.has('dsh-radar:command-monitored-workspaces') && loadCommandMonitoredWorkspaces() === null)
  store.set('dsh-radar:command-monitored-workspaces', 'not-json')
  check('corrupt monitored workspaces fall back to all', loadCommandMonitoredWorkspaces() === null)
  store.set('dsh-radar:command-monitored-workspaces', '{"alpha":true}')
  check('non-array monitored workspaces fall back to all', loadCommandMonitoredWorkspaces() === null)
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
  now: 12345,
  openRow: id => { openCalls.push(id) },
}
{
  slots = []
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
  slots = []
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
  slots = []
  hookIndex = 0
  const empty = CommandPanel({ ...panelProps, teams: [], lineage: [], sessions: { ids: [], byId: {} } })
  check('panel hides itself when there are no visible sessions or teams', empty === null)
  hookIndex = 0
  const errored = CommandPanel({ ...panelProps, open: true, teamsError: 'HTTP 500', lineageError: 'offline' })
  const errorText = collectText(errored)
  check('source errors render independently', errorText.includes('commandTeamsError') && errorText.includes('HTTP 500') && errorText.includes('commandLineageError') && errorText.includes('offline'))
}
{
  const activeSessions = {
    phase: 'ready',
    ids: ['A', 'B', 'D', 'E', 'K'],
    byId: {
      A: { displayTitle: 'Active in alpha', cwd: '/work/alpha', updatedAt: 300 },
      B: { displayTitle: 'Pending in beta', cwd: '/work/beta', updatedAt: 200 },
      D: { displayTitle: 'Idle in gamma', cwd: '/work/gamma', updatedAt: 100 },
      E: { displayTitle: 'Sub in alpha', origin: 'subagent', parentSession: 'A', delegationDepth: 1, cwd: '/work/alpha', updatedAt: 150 },
      K: { displayTitle: 'Completed in gamma', cwd: '/work/gamma', updatedAt: 50 },
    },
  }
  const wsStatuses = new Map([
    ['A', { running: true }],
    ['B', { pendingInteraction: { kind: 'approval' }, running: false }],
    ['D', { running: false }],
    ['K', { running: false }],
  ])
  const props = { ...panelProps, teams: [], lineage: [], sessions: activeSessions, statuses: wsStatuses, activeSessionId: 'A', open: true }
  slots = []
  hookIndex = 0
  const tree = CommandPanel(props)
  const workspaceNodes = findAll(tree, node => node.props['data-command-workspace'] !== undefined)
  check('panel renders all workspace sections', workspaceNodes.length === 3 && workspaceNodes[0].props['data-command-workspace'] === 'alpha' && workspaceNodes[0].props['data-workspace-active'] === '1')
  const text = collectText(tree)
  check('panel includes active, pending, idle and completed sessions', text.includes('Active in alpha') && text.includes('Pending in beta') && text.includes('Idle in gamma') && text.includes('Completed in gamma'))
  check('active session row is marked current', findAll(tree, node => node.props['data-command-current'] !== undefined).length === 1)
  const betaToggle = findOne(tree, node => node.type === 'button' && node.props['data-command-workspace-toggle'] === 'beta')
  check('each workspace has a collapse toggle', betaToggle !== undefined && betaToggle.props['aria-expanded'] === true)
  betaToggle.props.onClick()
  hookIndex = 0
  const collapsed = CommandPanel(props)
  const collapsedNodes = findAll(collapsed, node => node.props['data-command-node'] !== undefined)
  check('collapsing a workspace hides only its roots', collapsedNodes.some(node => node.props['data-command-node'] === 'A') && !collapsedNodes.some(node => node.props['data-command-node'] === 'B'))
}
{
  const activeSessions = {
    phase: 'ready',
    ids: ['A', 'B', 'D', 'E'],
    byId: {
      A: { displayTitle: 'Active in alpha', cwd: '/work/alpha', updatedAt: 300 },
      B: { displayTitle: 'Pending in beta', cwd: '/work/beta', updatedAt: 200 },
      D: { displayTitle: 'Idle in gamma', cwd: '/work/gamma', updatedAt: 100 },
      E: { displayTitle: 'Sub in alpha', origin: 'subagent', parentSession: 'A', delegationDepth: 1, cwd: '/work/alpha', updatedAt: 150 },
    },
  }
  const wsStatuses = new Map([
    ['A', { running: true }],
    ['B', { pendingInteraction: { kind: 'approval' }, running: false }],
    ['D', { running: false }],
  ])
  const props = { ...panelProps, teams: [], lineage: [], sessions: activeSessions, statuses: wsStatuses, activeSessionId: 'A', open: true }
  const monitorKey = 'dsh-radar:command-monitored-workspaces'
  const workspaceKeys = tree => findAll(tree, node => node.props['data-command-workspace'] !== undefined).map(node => node.props['data-command-workspace'])
  store.clear()
  slots = []
  hookIndex = 0
  let tree = CommandPanel(props)
  check('expanded command view exposes workspace monitoring control', findOne(tree, node => node.props['data-command-scope-toggle'] === '1') !== undefined && collectText(tree).includes('commandScopeLabel') && collectText(tree).includes('scope-all:3'))
  check('workspace picker starts closed in monitor-all mode', findAll(tree, node => node.props['data-command-scope-panel'] !== undefined).length === 0 && workspaceKeys(tree).join(',') === 'alpha,beta,gamma')
  findOne(tree, node => node.props['data-command-scope-toggle'] === '1').props.onClick()
  hookIndex = 0
  tree = CommandPanel(props)
  const checkboxes = findAll(tree, node => node.type === 'input' && node.props['data-command-scope-checkbox'] !== undefined)
  check('picker lists every workspace as checked by default', checkboxes.length === 3 && checkboxes.every(box => box.props.checked === true))
  check('picker labels the active workspace', collectText(findOne(tree, node => node.props['data-command-scope-workspace'] === 'alpha')).includes('commandActiveWorkspace'))
  checkboxes.find(box => box.props['data-command-scope-checkbox'] === 'beta').props.onChange()
  hookIndex = 0
  tree = CommandPanel(props)
  check('unchecking a workspace removes it from the command view', workspaceKeys(tree).join(',') === 'alpha,gamma')
  check('workspace selection is persisted as an allow-list', store.get(monitorKey) === JSON.stringify(['alpha', 'gamma']))
  check('unchecked workspace stays in the picker unchecked', findOne(tree, node => node.type === 'input' && node.props['data-command-scope-checkbox'] === 'beta').props.checked === false)
  check('summary and control reflect monitored count', collectText(tree).includes('summary:0/1/2') && collectText(tree).includes('scope-count:2/3'))
  findOne(tree, node => node.type === 'button' && node.props['data-command-scope-action'] === 'clear').props.onClick()
  hookIndex = 0
  tree = CommandPanel(props)
  check('clearing hides every workspace but keeps the command panel', tree !== null && workspaceKeys(tree).length === 0 && findOne(tree, node => node.props['data-command-scope-toggle'] === '1') !== undefined)
  check('clear persists an explicit empty allow-list', store.get(monitorKey) === '[]')
  check('empty monitoring state explains how to restore workspaces', collectText(tree).includes('commandScopeNone'))
  check('excluding the active workspace is clearly flagged', collectText(tree).includes('commandScopeActiveHidden') && collectText(tree).includes('scope-count:0/3'))
  findOne(tree, node => node.type === 'button' && node.props['data-command-scope-action'] === 'all').props.onClick()
  hookIndex = 0
  tree = CommandPanel(props)
  check('select all restores monitor-all default', !store.has(monitorKey) && workspaceKeys(tree).join(',') === 'alpha,beta,gamma' && collectText(tree).includes('summary:0/1/3') && collectText(tree).includes('scope-all:3'))
  check('active workspace warning clears once monitored again', !collectText(tree).includes('commandScopeActiveHidden'))
  storeCommandMonitoredWorkspaces(['gamma'])
  slots = []
  hookIndex = 0
  tree = CommandPanel(props)
  check('saved workspace allow-list is restored on mount', workspaceKeys(tree).join(',') === 'gamma' && collectText(tree).includes('summary:0/0/1') && collectText(tree).includes('scope-count:1/3'))
  store.clear()
  slots = []
}
{
  store.clear()
  slots = []
  hookIndex = 0
  const tree = CommandPanel({
    ...panelProps,
    teams: [archiveTeam, liveTeam],
    lineage: archiveLineage,
    sessions: archiveSessions,
    statuses: archiveStatuses,
    activeSessionId: 'R',
    archivedSessionIds: ['R'],
    open: true,
  })
  const text = collectText(tree)
  check(
    'panel forwards archived ids into workspace view',
    findAll(tree, node => node.props['data-command-workspace'] !== undefined).map(node => node.props['data-command-workspace']).join(',') === 'alpha,beta'
      && text.includes('summary:1/2/2'),
  )
  check(
    'panel omits archived roots and active flags',
    text.includes('Fork kept') && text.includes('Live Captain')
      && !text.includes('Archived Captain') && !text.includes('Old Team')
      && findAll(tree, node => node.props['data-command-current'] !== undefined).length === 0
      && findAll(tree, node => node.props['data-workspace-active'] === '1').length === 0,
  )
  slots = []
  hookIndex = 0
  const archivedOnlyIds = ['R', 'M1', 'M1a']
  const allArchived = CommandPanel({
    ...panelProps,
    teams: [archiveTeam],
    lineage: archiveLineage.filter(record => archivedOnlyIds.includes(record.id)),
    sessions: {
      phase: 'ready',
      ids: archivedOnlyIds,
      byId: Object.fromEntries(archivedOnlyIds.map(id => [id, archiveSessions.byId[id]])),
    },
    statuses: archiveStatuses,
    activeSessionId: 'R',
    archivedSessionIds: ['R'],
    open: true,
  })
  check('panel hides itself when every remaining source is archived', allArchived === null)
  store.clear()
  slots = []
}
{
  store.clear()
  slots = []
  hookIndex = 0
  const freshPanel = CommandPanel({
    ...panelProps,
    teams: [],
    lineage: [],
    sessions: {
      phase: 'ready',
      ids: ['fresh', 'stale', 'activeOld', 'oldParent', 'oldChild', 'oldLeaf'],
      byId: {
        fresh: { displayTitle: 'Fresh root', cwd: '/w/alpha', updatedAt: RECENCY_NOW - RECENCY_DAY },
        stale: { displayTitle: 'Beta stale', cwd: '/w/beta', updatedAt: RECENCY_CUTOFF - 1 },
        activeOld: { displayTitle: 'Open old', cwd: '/w/gamma', updatedAt: RECENCY_NOW - 12 * RECENCY_DAY },
        oldParent: { displayTitle: 'Old parent', cwd: '/w/alpha', updatedAt: RECENCY_NOW - 10 * RECENCY_DAY },
        oldChild: { displayTitle: 'Fresh descendant', cwd: '/w/alpha', origin: 'subagent', parentSession: 'oldParent', delegationDepth: 1, updatedAt: RECENCY_NOW - 2 * RECENCY_DAY },
        oldLeaf: { displayTitle: 'Leaf hidden', cwd: '/w/alpha', origin: 'subagent', parentSession: 'fresh', delegationDepth: 1, updatedAt: RECENCY_CUTOFF - 1 },
      },
    },
    statuses: new Map(),
    activeSessionId: 'activeOld',
    open: true,
    now: RECENCY_NOW,
  })
  const panelWorkspaces = findAll(freshPanel, node => node.props['data-command-workspace'] !== undefined).map(node => node.props['data-command-workspace'])
  const panelText = collectText(freshPanel)
  check('panel uses the recency cutoff for workspace sections and session roots', panelWorkspaces.join(',') === 'gamma,alpha' && panelText.includes('Fresh root') && panelText.includes('Open old') && panelText.includes('Old parent') && panelText.includes('Fresh descendant'))
  check('panel text and counts omit stale sources', !panelText.includes('Beta stale') && !panelText.includes('Leaf hidden') && panelText.includes('summary:0/1/2'))
  slots = []
  hookIndex = 0
  const allStale = CommandPanel({
    ...panelProps,
    teams: [],
    lineage: [],
    sessions: { phase: 'ready', ids: ['stale'], byId: { stale: { displayTitle: 'Beta stale', cwd: '/w/beta', updatedAt: RECENCY_CUTOFF - 1 } } },
    statuses: new Map(),
    activeSessionId: undefined,
    open: true,
    now: RECENCY_NOW,
  })
  check('panel hides itself when every remaining source is older than five days', allStale === null)
  store.clear()
  slots = []
}

console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
