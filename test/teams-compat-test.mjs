// Host fallback for AgentTeams state on DSH hosts where the Workspace API
// no longer exposes `workspace.path`.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { apply, collectRadarTeams, teamWorkspaceRoot } from '../index.js'

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }

// ----------------------------------------------------------------------
// Workspace directory resolution
// ----------------------------------------------------------------------
{
  const registry = {
    environments: {
      mainDirectory(id) {
        if (id === 'env-1') return '/workspace/from-env'
        throw new Error('unknown environment')
      },
    },
  }
  check('old workspace.path is still supported', teamWorkspaceRoot(registry, { path: '/legacy/ws' }) === '/legacy/ws')
  check('new Workspace resolves through environment mainDirectory', teamWorkspaceRoot(registry, { defaultEnvironmentId: 'env-1' }) === '/workspace/from-env')
  check('missing workspace directory degrades to empty string', teamWorkspaceRoot(registry, { defaultEnvironmentId: 'missing' }) === '')
  check('empty or invalid workspaces are ignored', teamWorkspaceRoot(registry, null) === '' && teamWorkspaceRoot(undefined, {}) === '')
  let called = false
  check('old path wins without touching environment store', teamWorkspaceRoot({ environments: { mainDirectory() { called = true; return '/x' } } }, { path: '/old', defaultEnvironmentId: 'env-1' }) === '/old' && !called)
}

// ----------------------------------------------------------------------
// Durable state projection
// ----------------------------------------------------------------------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-radar-teams-'))
try {
  const legacyRoot = path.join(tmp, 'legacy')
  const workspaceRoot = path.join(tmp, 'alpha')
  const stateRoot = path.join(workspaceRoot, '.agent-teams')
  const teamId = 'team-1'
  const inbox = path.join(stateRoot, teamId, 'inbox')
  fs.mkdirSync(inbox, { recursive: true })
  fs.mkdirSync(legacyRoot, { recursive: true })
  fs.writeFileSync(path.join(stateRoot, teamId, 'team.json'), JSON.stringify({
    id: teamId,
    name: 'Alpha',
    description: 'Ship compatibility',
    captainSessionId: 'C1',
    phase: 'running',
    createdAt: 1700000000000,
    updatedAt: 1700000000020,
    approvedAt: 1700000000010,
    members: [
      { id: 'M1', name: 'worker', role: 'implementer', status: 'working' },
      { id: 'M2', name: 'Reviewer QA', role: 'reviewer', status: 'idle' },
      { id: 'M3', name: 'removed-one', role: 'old', status: 'removed' },
    ],
    tasks: [
      { id: 't1', subject: 'Build', status: 'completed', assignee: 'worker', dependencies: [], kind: 'implementation', createdAt: 1700000000030, updatedAt: 10 },
      { id: 't2', subject: 'Review', status: 'in_progress', assignee: 'worker', dependencies: ['t1'], kind: 'review', updatedAt: 20 },
      { id: 't3', subject: 'Deploy', status: 'pending', assignee: 'worker', dependencies: ['t2', 'missing'], kind: 'integration', updatedAt: 30 },
      { id: 't4', subject: 'Cancelled', status: 'cancelled', assignee: 'Reviewer QA', dependencies: [], updatedAt: 40 },
    ],
  }))
  // Malformed, read and discarded lines must not count; unread ones do.
  fs.writeFileSync(path.join(inbox, 'worker.jsonl'), [
    JSON.stringify({ id: 'm1', from: 'captain', to: 'worker', content: 'secret one', ts: 1 }),
    JSON.stringify({ id: 'm2', from: 'captain', to: 'worker', content: 'read', ts: 2, readAt: 10 }),
    JSON.stringify({ id: 'm3', from: 'captain', to: 'worker', content: 'discarded', ts: 3, discardedAt: 11 }),
    '{broken json',
    JSON.stringify({ id: 1, from: 'captain', content: 'invalid shape' }),
    JSON.stringify({ id: 'm4', from: 'reviewer', to: 'worker', content: 'secret two', ts: 4 }),
  ].join('\n'))
  fs.writeFileSync(path.join(inbox, 'reviewer-qa.jsonl'), JSON.stringify({ id: 'm5', from: 'captain', to: 'Reviewer QA', content: 'secret three', ts: 5 }))
  fs.writeFileSync(path.join(inbox, 'captain.jsonl'), [
    JSON.stringify({ id: 'm6', from: 'worker', to: 'captain', content: 'secret four', ts: 6 }),
    JSON.stringify({ id: 'm7', from: 'worker', to: 'captain', content: 'secret five', ts: 7 }),
    JSON.stringify({ id: 'm8', from: 'worker', to: 'captain', content: 'already read', ts: 8, readAt: 9 }),
  ].join('\n'))
  fs.writeFileSync(path.join(stateRoot, teamId, 'extra.jsonl'), '')
  // Junk team directories are skipped without breaking valid teams.
  fs.mkdirSync(path.join(stateRoot, 'broken'), { recursive: true })
  fs.writeFileSync(path.join(stateRoot, 'broken', 'team.json'), '{not-json')
  fs.mkdirSync(path.join(stateRoot, 'mismatch'), { recursive: true })
  fs.writeFileSync(path.join(stateRoot, 'mismatch', 'team.json'), JSON.stringify({ id: 'other', name: 'Wrong', captainSessionId: 'C', members: [], tasks: [] }))

  const workspaces = [
    { title: 'legacy', path: legacyRoot, defaultEnvironmentId: 'env-x' },
    { title: 'alpha', defaultEnvironmentId: 'env-1' },
    { title: 'alpha-duplicate', defaultEnvironmentId: 'env-1' },
    { title: 'unknown-env', defaultEnvironmentId: 'missing-env' },
  ]
  const registry = {
    list: () => workspaces,
    environments: { mainDirectory(id) { if (id === 'env-1') return workspaceRoot; throw new Error('unknown') } },
  }
  const agents = {
    get(id) {
      if (id === 'M1') return { status: 'running' }
      if (id === 'M2') return { status: 'ready' }
      return undefined
    },
  }
  const ctx = {
    get(name) {
      if (name === 'workspaceRegistry' || name === 'workspace') return registry
      if (name === 'agents') return agents
      return undefined
    },
    logger: { warn() {} },
  }
  const snapshots = await collectRadarTeams(ctx)
  const snapshot = snapshots[0]
  const worker = snapshot?.members.find(member => member.name === 'worker')
  const reviewer = snapshot?.members.find(member => member.name === 'Reviewer QA')
  check('collects teams from the environment-resolved workspace', snapshots.length === 1 && snapshot.workspace === 'alpha' && snapshot.teamId === teamId && snapshot.name === 'Alpha')
  check('deduplicates workspaces sharing a directory', snapshots.filter(item => item.teamId === teamId).length === 1)
  check('skips removed members and junk team directories', snapshot.members.length === 2 && !snapshot.members.some(member => member.name === 'removed-one') && !snapshots.some(item => item.teamId === 'mismatch' || item.teamId === 'broken'))
  check('projects task dependencies, kinds and statuses', snapshot.tasks.length === 4 && snapshot.tasks[2].dependencies.join(',') === 't2,missing' && snapshot.tasks[1].kind === 'review' && snapshot.tasks[3].status === 'cancelled')
  check('projects timestamps used by the command-view activity window', snapshot.createdAt === 1700000000000 && snapshot.updatedAt === 1700000000020 && snapshot.approvedAt === 1700000000010 && snapshot.tasks[0].createdAt === 1700000000030 && snapshot.tasks[0].updatedAt === 10)
  check('live agent activity drives member status', worker.activity === 'working' && reviewer.activity === 'idle' && worker.status === 'working')
  check('member progress and current task match AgentTeams', worker.done === 1 && worker.total === 3 && worker.progress === 33 && worker.currentTask === 't2' && reviewer.total === 1 && reviewer.done === 0)
  check('counts unread mail and ignores read/discarded/malformed lines', worker.unread === 2 && reviewer.unread === 1)
  check('captain unread count is included in messageCount', snapshot.captainInbox.length === 2 && snapshot.messageCount === 5)
  check('mailbox text never leaves the host', !JSON.stringify(snapshots).includes('secret'))

  const durable = await collectRadarTeams({ ...ctx, get(name) { return name === 'workspaceRegistry' || name === 'workspace' ? registry : undefined } })
  const durableWorker = durable[0]?.members.find(member => member.name === 'worker')
  const durableReviewer = durable[0]?.members.find(member => member.name === 'Reviewer QA')
  check('durable member status is used when the live agents service is unavailable', durableWorker?.activity === 'working' && durableReviewer?.activity === 'idle')
  check('missing workspace registry yields no teams without throwing', (await collectRadarTeams({ get: () => undefined })).length === 0)

  // --------------------------------------------------------------------
  // Protected host route
  // --------------------------------------------------------------------
  const routes = []
  const routeCtx = {
    get(name) {
      if (name === 'webServer') return { register(route) { routes.push(route); return () => {} } }
      if (name === 'connection') return { requestRejection: () => undefined }
      if (name === 'workspaceRegistry' || name === 'workspace') return registry
      if (name === 'agents') return agents
      return undefined
    },
    effect(fn) { fn(); return () => {} },
    logger: { warn() {} },
  }
  apply(routeCtx)
  const route = routes.find(item => item.path === '/plugins/dsh-radar/teams')
  check('teams compatibility route registered as exact protected GET', route !== undefined && route.kind === 'exact' && route.auth === 'required')
  const invoke = async (method, headers = {}, principal = { kind: 'owner' }) => {
    const req = Readable.from([])
    req.method = method
    req.headers = headers
    const res = {
      status: 0, headers: undefined, body: '',
      writeHead(status, responseHeaders) { this.status = status; this.headers = responseHeaders },
      end(chunk) { this.body = chunk === undefined ? '' : String(chunk) },
    }
    await route.handler(req, res, { principal })
    return { status: res.status, headers: res.headers, json: res.body === '' ? undefined : JSON.parse(res.body) }
  }
  const first = await invoke('GET')
  check('teams route returns the same snapshot shape', first.status === 200 && first.json.teams.length === 1 && first.json.teams[0].teamId === teamId && first.json.teams[0].members.length === 2)
  check('teams route sends ETag and no-store', typeof first.headers.etag === 'string' && first.headers['cache-control'] === 'no-store')
  const cached = await invoke('GET', { 'if-none-match': first.headers.etag })
  check('teams route honours If-None-Match', cached.status === 304)
  const wrong = await invoke('POST')
  check('teams route rejects write methods', wrong.status === 405)
  const denied = await invoke('GET', {}, { kind: 'guest' })
  check('teams route stays owner-only', denied.status === 403)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`teams-compat: ${passes}/${total} passed`)
if (passes !== total) process.exit(1)
