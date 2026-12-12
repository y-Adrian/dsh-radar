// The host reads sessions through the point observation API: one read per id,
// no per-id persistence listing, and the lease released after folding. The
// older readSession path stays as a fallback.
import { EventEmitter } from 'node:events'

const mod = await import(new URL('../index.js', import.meta.url).href)

const userEvent = (seq, text) => ({ seq, time: 100 + seq, type: 'user/message', data: { content: [{ type: 'text', text }] } })
const answerEvent = (seq, text) => ({ seq, time: 100 + seq, type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } })

const s1Events = [userEvent(1, 'hello'), answerEvent(2, 'hi'), { seq: 3, time: 103, type: 'tool/call', data: { callId: 'c1', name: 'bash', arguments: '{"command":"ls"}' } }]
const s2Events = [userEvent(1, 'second ask')]

const header = (id) => ({ id, createdAt: 1, cwd: '/work' })

function makeQuery (counters, withObservation = true) {
  const query = {
    async listSessions () {
      counters.listed += 1
      return [{ header: header('S1'), live: true }, { header: header('S2'), live: false }]
    },
    async readSession (id) {
      counters.readSession += 1
      return id === 'S1' ? { session: header('S1'), events: s1Events } : { session: header('S2'), events: s2Events }
    },
  }
  if (withObservation) {
    query.observeSession = async (id) => {
      if (id !== 'S1' && id !== 'S2') throw new Error(`no such session: ${id}`)
      counters.observe += 1
      const events = id === 'S1' ? s1Events : s2Events
      return {
        header: header(id),
        events,
        [Symbol.dispose] () { counters.disposed += 1 },
      }
    }
  }
  return query
}

function makeCtx (counters, withObservation = true) {
  const routes = []
  const ctx = {
    get (name) {
      if (name === 'webServer') {
        return { register (route) { routes.push(route); return () => {} } }
      }
      if (name === 'connection') return { requestRejection: () => undefined }
      if (name === 'sessionQuery') return makeQuery(counters, withObservation)
      throw new Error(`unknown service ${name}`)
    },
    effect (fn) { return fn() },
    logger: { warn: (...args) => console.error('warn', ...args) },
  }
  return { ctx, routes }
}

function makeRes () {
  return {
    code: 0, headers: {}, body: '',
    writeHead (code, headers) { this.code = code; this.headers = headers },
    end (text) { this.body = text ?? this.body },
  }
}

function makeReq (method, url, body) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = {}
  if (body !== undefined) {
    req.once = req.once.bind(req)
    queueMicrotask(() => {
      req.emit('data', Buffer.from(JSON.stringify(body)))
      req.emit('end')
    })
  }
  return req
}

const counters = { observe: 0, readSession: 0, disposed: 0, listed: 0 }
const { ctx, routes } = makeCtx(counters)
mod.apply(ctx)
const sessionsRoute = routes.find(route => route.path === '/plugins/dsh-session-board/sessions')
const toolcallRoute = routes.find(route => route.path === '/plugins/dsh-session-board/toolcall')
const outlineRoute = routes.find(route => route.path === '/plugins/dsh-session-board/outline')
if (sessionsRoute === undefined || toolcallRoute === undefined || outlineRoute === undefined) {
  console.error('FAIL  routes not registered')
  process.exit(1)
}

const res = makeRes()
await sessionsRoute.handler(makeReq('POST', '/plugins/dsh-session-board/sessions', { ids: ['S1', 'S2'], known: {} }), res)
if (res.code !== 200) {
  console.error('FAIL  sessions route status', res.code, res.body)
  process.exit(1)
}
const payload = JSON.parse(res.body)
if (payload.sessions.length !== 2) {
  console.error('FAIL  expected two folded sessions, got', payload.sessions.length)
  process.exit(1)
}
// The list reply is lean: outlines are fetched per expanded card.
if (JSON.stringify(payload.sessions[0]).includes('"outline"')) {
  console.error('FAIL  list reply must not inline the outline:', JSON.stringify(payload.sessions[0]))
  process.exit(1)
}
if (payload.sessions[0].outlineCount !== 1 || payload.sessions[1].outlineCount !== 1) {
  console.error('FAIL  outlineCount is wrong:', payload.sessions[0].outlineCount, payload.sessions[1].outlineCount)
  process.exit(1)
}
const outlineRes = makeRes()
await outlineRoute.handler(makeReq('GET', '/plugins/dsh-session-board/outline?session=S1'), outlineRes)
const outlinePayload = JSON.parse(outlineRes.body)
if (outlineRes.code !== 200 || !Array.isArray(outlinePayload.outline) || outlinePayload.outline.length !== 1 || outlinePayload.outline[0].prompt !== 'hello') {
  console.error('FAIL  outline route is wrong:', outlineRes.code, outlineRes.body)
  process.exit(1)
}
const missingOutline = makeRes()
await outlineRoute.handler(makeReq('GET', '/plugins/dsh-session-board/outline?session=NOPE'), missingOutline)
if (missingOutline.code !== 404) {
  console.error('FAIL  unknown session must be 404, got', missingOutline.code)
  process.exit(1)
}
const [first, second] = payload.sessions
if (first.firstPrompt !== 'hello' || first.lastAnswer !== 'hi' || first.messageCount !== 1 || first.turnCount !== 1) {
  console.error('FAIL  S1 fold is wrong:', JSON.stringify(first))
  process.exit(1)
}
if (second.firstPrompt !== 'second ask' || second.turnCount !== 1) {
  console.error('FAIL  S2 fold is wrong:', JSON.stringify(second))
  process.exit(1)
}
if (counters.observe !== 2 || counters.readSession !== 0) {
  console.error('FAIL  expected 2 observation reads and no readSession, got', counters)
  process.exit(1)
}
if (counters.listed !== 0) {
  console.error('FAIL  the known path must not list the corpus, listed', counters.listed)
  process.exit(1)
}
if (counters.disposed !== 2) {
  console.error('FAIL  observation leases must be released, got', counters.disposed)
  process.exit(1)
}

// Tool-call lookup uses the same point read.
const toolRes = makeRes()
await toolcallRoute.handler(makeReq('GET', '/plugins/dsh-session-board/toolcall?session=S1&call=c1'), toolRes)
if (toolRes.code !== 200) {
  console.error('FAIL  toolcall status', toolRes.code, toolRes.body)
  process.exit(1)
}
const tool = JSON.parse(toolRes.body)
if (tool.name !== 'bash' || tool.arguments !== '{"command":"ls"}') {
  console.error('FAIL  toolcall payload is wrong:', JSON.stringify(tool))
  process.exit(1)
}
if (counters.observe !== 3 || counters.readSession !== 0) {
  console.error('FAIL  toolcall did not use the observation API, got', counters)
  process.exit(1)
}

// Harnesses without observeSession keep working through readSession.
const fallback = { observe: 0, readSession: 0, disposed: 0, listed: 0 }
const { ctx: fallbackCtx, routes: fallbackRoutes } = makeCtx(fallback, false)
mod.apply(fallbackCtx)
const fallbackRoute = fallbackRoutes.find(route => route.path === '/plugins/dsh-session-board/sessions')
const fallbackRes = makeRes()
await fallbackRoute.handler(makeReq('POST', '/plugins/dsh-session-board/sessions', { ids: ['S1'], known: {} }), fallbackRes)
if (fallbackRes.code !== 200 || JSON.parse(fallbackRes.body).sessions[0].firstPrompt !== 'hello') {
  console.error('FAIL  readSession fallback broke:', fallbackRes.body)
  process.exit(1)
}
if (fallback.readSession !== 1 || fallback.observe !== 0) {
  console.error('FAIL  fallback should read through readSession once, got', fallback)
  process.exit(1)
}

// GET without ids uses the listing as the only enumeration source.
const getRes = makeRes()
await sessionsRoute.handler(makeReq('GET', '/plugins/dsh-session-board/sessions'), getRes)
const listed = JSON.parse(getRes.body)
if (getRes.code !== 200 || listed.sessions.length !== 2) {
  console.error('FAIL  GET enumeration is wrong:', getRes.code, getRes.body)
  process.exit(1)
}
if (counters.listed !== 1) {
  console.error('FAIL  GET must list the corpus exactly once, got', counters.listed)
  process.exit(1)
}

console.log('PASS  observe-test.mjs  (point reads, lease release, listing only for enumeration, readSession fallback, lean list, lazy outline)')
