/**
 * Host half of dsh-radar.
 *
 * The board needs one thing the browser half cannot get by itself: a
 * summary/outline of sessions it has never opened. Projections are
 * session-scoped (a Client hook reads only its bound Session), and a
 * hand-written bundle cannot mount Typert Remote descriptors, so the panel
 * reads persisted session logs through one authenticated same-origin route —
 * the same arrangement the installed agent-teams bundle uses for its
 * cross-session state.
 *
 * The route is read-only: it never sends, approves, cancels or resumes
 * anything. `ctx.sessionQuery` reads logs from disk without activating a
 * Session, so browsing a cold conversation costs no Agent.
 */

import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'radar'

/** The Web server is the only required dependency; sessionQuery is probed lazily. */
export const inject = ['webServer']

const ROUTE_PATH = '/plugins/dsh-radar/sessions'
/** On-demand lookup of one Tool call, for the approval detail card. */
const TOOLCALL_PATH = '/plugins/dsh-radar/toolcall'
/** On-demand turn outline for one expanded card (the list stays lean). */
const OUTLINE_PATH = '/plugins/dsh-radar/outline'
/** Reply text delivered into a live Session (inline composer on the card). */
const REPLY_PATH = '/plugins/dsh-radar/reply'
/** Cross-session content search (prompts + answers in full text). */
const SEARCH_PATH = '/plugins/dsh-radar/search'
/** Compact parent/child links for subagent session trees. */
const LINEAGE_PATH = '/plugins/dsh-radar/lineage'
const QUEUE_PATH = '/plugins/dsh-radar/queue'
const WEBHOOK_PATH = '/plugins/dsh-radar/webhook'
const SPEND_PATH = '/plugins/dsh-radar/spend'
/** Upper bound on sessions folded for one daily-spend snapshot. */
const MAX_SPEND_SESSIONS = 200
/** The price book is refreshed at most this often; the file is small. */
const PRICE_BOOK_TTL_MS = 5 * 60_000
const MAX_WEBHOOK_TEXT_BYTES = 1800
const WEBHOOK_PROVIDER_BY_HOST = new Map([
  ['qyapi.weixin.qq.com', 'wecom'],
  ['open.feishu.cn', 'feishu'],
  ['open.larksuite.com', 'feishu'],
  ['oapi.dingtalk.com', 'dingtalk'],
])
const MAX_QUEUE_PROMPT_CHARS = 8000
/** Longest free-text query the search route accepts. */
const MAX_SEARCH_QUERY_CHARS = 400
/** Longest single message text kept in the per-session search corpus. */
const MAX_SEARCH_ITEM_CHARS = 6_000
/** Total corpus characters kept per session. */
const MAX_SEARCH_CORPUS_CHARS = 120_000
/** Content hits returned per session. */
const SEARCH_HITS_PER_SESSION = 3
/** Longest reply the composer accepts. */
const MAX_REPLY_CHARS = 4_000
/** Argument text kept for the approval detail card. */
const MAX_TOOLCALL_ARGUMENTS = 6_000
/** How long a folded session stays reusable; the panel polls slowly. */
const CACHE_TTL_MS = 20_000
/** Upper bound on sessions folded per request. */
const MAX_SESSIONS = 80
/** Outline entries returned per session (latest turns). */
const OUTLINE_TURNS = 14
/** Messages kept for the expanded card's timeline (newest last). */
const TIMELINE_MESSAGES = 12

/* ------------------------------------------------------------------ */
/* Request/response plumbing                                          */
/* ------------------------------------------------------------------ */

export class RequestBodyError extends Error {
  status

  constructor(message, status) {
    super(message)
    this.status = status
  }
}

/** Drain a JSON object body with a byte cap so the route can answer 413. */
async function readJsonRequest(req, maxBytes = 1_000_000) {
  const raw = await new Promise((resolve, reject) => {
    let size = 0
    let settled = false
    const chunks = []
    const finish = (error) => {
      if (settled) return
      settled = true
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('aborted', onAborted)
      req.off('error', onError)
      if (error) {
        chunks.length = 0
        req.once('error', () => {})
        req.resume()
        reject(error)
      } else {
        resolve(Buffer.concat(chunks).toString('utf8'))
      }
    }
    const onData = (chunk) => {
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += part.length
      if (size > maxBytes) finish(new RequestBodyError('request body is too large', 413))
      else chunks.push(part)
    }
    const onEnd = () => finish()
    const onAborted = () => finish(new RequestBodyError('request body was aborted', 400))
    const onError = () => finish(new RequestBodyError('invalid request body', 400))
    req.on('data', onData)
    req.once('end', onEnd)
    req.once('aborted', onAborted)
    req.once('error', onError)
  })
  let value
  try {
    value = raw.trim() === '' ? {} : JSON.parse(raw)
  } catch {
    throw new RequestBodyError('invalid JSON', 400)
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RequestBodyError('body must be an object', 400)
  }
  return value
}

/** Only official HTTPS bot endpoints on the default port are accepted. */
export function webhookProviderFor(raw) {
  try {
    const text = typeof raw === 'string' ? raw.trim() : ''
    if (text === '') return ''
    const url = new URL(text)
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return ''
    return WEBHOOK_PROVIDER_BY_HOST.get(url.hostname.toLowerCase()) ?? ''
  } catch {
    return ''
  }
}

/** Shorten by UTF-8 bytes without cutting a multi-byte code point in half. */
export function truncateWebhookText(text, maxBytes = MAX_WEBHOOK_TEXT_BYTES) {
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : MAX_WEBHOOK_TEXT_BYTES
  let result = ''
  let used = 0
  for (const char of String(text ?? '')) {
    const size = Buffer.byteLength(char, 'utf8')
    if (used + size > limit) break
    result += char
    used += size
  }
  return result
}

/** Build the provider-specific text payload for a validated Webhook URL. */
export function buildWebhookPayload(raw, text) {
  const provider = webhookProviderFor(raw)
  if (provider === '') return undefined
  const content = truncateWebhookText(String(text ?? '').trim())
  if (content === '') return undefined
  const url = String(raw).trim()
  if (provider === 'feishu') {
    return { provider, url, body: { msg_type: 'text', content: { text: content } } }
  }
  return { provider, url, body: { msgtype: 'text', text: { content } } }
}

/**
 * Forward one text message to a WeCom / Feishu / DingTalk group bot.
 * Never returns or logs the Webhook URL (it carries the bot secret).
 */
export async function deliverWebhook(raw, text, options = {}) {
  const target = buildWebhookPayload(raw, text)
  if (target === undefined) return { ok: false, status: 400, error: 'unsupported webhook url' }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  if (typeof fetchImpl !== 'function') return { ok: false, status: 503, error: 'webhook delivery unavailable' }
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 8000
  let timer
  try {
    if (controller !== undefined) timer = setTimeout(() => controller.abort(), timeoutMs)
    const response = await fetchImpl(target.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(target.body),
      signal: controller?.signal,
    })
    if (response === undefined || response === null || response.ok !== true) {
      return { ok: false, status: 502, error: `upstream HTTP ${response?.status ?? 'error'}` }
    }
    let data
    try {
      data = await response.json()
    } catch {
      return { ok: false, status: 502, error: 'invalid upstream response' }
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, status: 502, error: 'invalid upstream response' }
    }
    const keys = target.provider === 'feishu' ? ['code', 'StatusCode'] : ['errcode']
    let seen = false
    let failure = ''
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(data, key)) continue
      seen = true
      const value = data[key]
      if (typeof value !== 'number' || value !== 0) {
        const candidates = [data.errmsg, data.msg, data.StatusMessage]
        const message = candidates.find(item => typeof item === 'string' && item.trim() !== '')
        failure = typeof message === 'string' ? message.trim().slice(0, 200) : `provider error ${key}`
        break
      }
    }
    if (!seen) return { ok: false, status: 502, error: 'invalid upstream response' }
    if (failure !== '') return { ok: false, status: 502, error: failure }
    return { ok: true, status: 200, error: '' }
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      return { ok: false, status: 504, error: 'webhook timed out' }
    }
    return { ok: false, status: 502, error: 'webhook delivery failed' }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function matchesEntityTagList(header, tag) {
  if (header === undefined) return false
  if (header.trim() === '*') return true
  const entry = /[ \t]*(?:(?:W\/)?("[\x21\x23-\x7e\x80-\xff]*"))?[ \t]*(?:,|$)/y
  let matched = false
  while (entry.lastIndex < header.length) {
    const parsed = entry.exec(header)
    if (parsed === null) return false
    matched ||= parsed[1] === tag
  }
  return matched
}

/** Revalidate a current JSON representation without letting caches hold stale state. */
function writeJsonWithEtag(req, res, body) {
  const tag = `"${createHash('sha256').update(body).digest('base64url')}"`
  const headers = { 'cache-control': 'no-store', etag: `W/${tag}` }
  if ((req.method === 'GET' || req.method === 'HEAD')
    && matchesEntityTagList(req.headers['if-none-match'], tag)) {
    res.writeHead(304, headers)
    res.end()
    return
  }
  res.writeHead(200, { ...headers, 'content-type': 'application/json; charset=utf-8' })
  res.end(body)
}

function rejectAdmittedPeer(peer) {
  if (peer.signal?.aborted === true) return 401
  if (peer.principal?.kind !== undefined && peer.principal.kind !== 'owner') return 403
  return undefined
}

function resolveRequestRejection(gate, req, peer) {
  // Harness 0.2.3+ authenticates auth:'required' routes in WebServer and passes
  // the admitted Peer as the third handler argument.
  if (peer !== undefined) return rejectAdmittedPeer(peer)
  // Missing/disposing Connection is an assembly failure, never an invitation to
  // expose workspace state.
  if (gate === undefined) return 503
  if (typeof gate.requestRejection === 'function') return gate.requestRejection(req)
  if (typeof gate.admit === 'function') {
    try {
      const admission = gate.admit(req)
      if ('rejection' in admission) return admission.rejection
      return rejectAdmittedPeer(admission.peer)
    } catch {
      // Calling Connection.admit() from a plugin fiber without injecting
      // connection.authentication throws a Cordis guard error; fail closed.
      return 503
    }
  }
  return 503
}

/** Enforce browser request authentication across both Harness route-auth models. */
function authenticatedWebRoutes(server, connection) {
  return {
    register(route) {
      return server.register({
        ...route,
        auth: route.auth ?? 'required',
        async handler(req, res, peer) {
          const rejection = resolveRequestRejection(connection(), req, peer)
          if (rejection !== undefined) {
            res.writeHead(rejection, {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
            })
            res.end(JSON.stringify({
              error: rejection === 503 ? 'authentication unavailable'
                : rejection === 401 ? 'unauthorized' : 'forbidden',
            }))
            return
          }
          await route.handler(req, res, peer)
        },
      })
    },
  }
}

/* ------------------------------------------------------------------ */
/* Log folding                                                        */
/* ------------------------------------------------------------------ */

function blockText(blocks) {
  if (!Array.isArray(blocks)) return ''
  let out = ''
  for (const block of blocks) {
    if (block !== null && typeof block === 'object' && block.type === 'text'
      && typeof block.text === 'string') {
      out += out === '' ? block.text : ` ${block.text}`
    }
  }
  return out.replace(/\s+/g, ' ').trim()
}

function numberOrZero(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function clip(text, limit) {
  return text.length > limit ? `${text.slice(0, Math.max(0, limit - 1))}…` : text
}

/**
 * Read one session as a plain { session, events } view.
 *
 * `observeSession` returns the same cut through the point observation cache:
 * live sessions never clone their in-memory events, and a cold session is read
 * once per persistence revision instead of once per request. `readSession`
 * additionally re-lists the persistence corpus for every id, so the board
 * prefers the observation API and falls back when the Harness lacks it.
 */
async function readView(query, sessionId) {
  if (typeof query.observeSession === 'function') {
    const observation = await query.observeSession(sessionId)
    try {
      return { session: observation.header, events: observation.events ?? [] }
    } finally {
      try {
        observation[Symbol.dispose]?.()
      } catch {
        /* a failed release must not mask the read result */
      }
    }
  }
  return query.readSession(sessionId)
}

/** Local calendar day (`YYYY-MM-DD`) used for budgets and daily spend. */
export function localDayKey(ms) {
  const date = new Date(typeof ms === 'number' ? ms : Date.now())
  if (Number.isNaN(date.getTime())) return ''
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function priceNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/**
 * Resolve one model's USD-per-million-token prices from the DSH price book.
 * Providers are tried first, then any provider that lists the same model id.
 */
export function modelPriceFor(priceBook, provider, model) {
  const source = priceBook?.source
  if (source === null || typeof source !== 'object' || typeof model !== 'string' || model === '') return undefined
  const normalize = (entry) => {
    const cost = entry?.cost
    if (cost === null || typeof cost !== 'object') return undefined
    const input = priceNumber(cost.input)
    if (input === undefined) return undefined
    const output = priceNumber(cost.output) ?? input
    const cacheRead = priceNumber(cost.cache_read) ?? priceNumber(cost.cacheRead) ?? input
    const cacheWrite = priceNumber(cost.cache_write) ?? priceNumber(cost.cacheWrite) ?? input
    return { input, output, cacheRead, cacheWrite }
  }
  const modelsOf = (name) => {
    const entry = source[name]
    return entry !== null && typeof entry === 'object' && entry.models !== null && typeof entry.models === 'object'
      ? entry.models
      : undefined
  }
  if (typeof provider === 'string' && provider !== '') {
    const models = modelsOf(provider)
    if (models !== undefined && models[model] !== undefined) {
      const price = normalize(models[model])
      if (price !== undefined) return price
    }
  }
  for (const name of Object.keys(source)) {
    const models = modelsOf(name)
    if (models === undefined || models[model] === undefined) continue
    const price = normalize(models[model])
    if (price !== undefined) return price
  }
  return undefined
}

/** USD estimate from token counts and a per-million price record. */
export function estimateCostUsd(counts, price) {
  if (price === undefined) return 0
  const input = numberOrZero(counts?.input)
  const output = numberOrZero(counts?.output)
  const cacheRead = numberOrZero(counts?.cacheRead)
  const cacheWrite = numberOrZero(counts?.cacheWrite)
  return (input * price.input + output * price.output + cacheRead * price.cacheRead + cacheWrite * price.cacheWrite) / 1_000_000
}

let priceBookCache

/**
 * Read the local DSH price book, with a short in-process cache. A missing or
 * malformed file is non-fatal: cards still show tokens and mark the cost as
 * unpriced. `DSH_RADAR_PRICE_BOOK` overrides the path (used by tests).
 */
export async function loadPriceBook(options = {}) {
  const path = typeof options.path === 'string'
    ? options.path
    : (typeof process.env.DSH_RADAR_PRICE_BOOK === 'string' && process.env.DSH_RADAR_PRICE_BOOK !== ''
      ? process.env.DSH_RADAR_PRICE_BOOK
      : join(homedir(), '.dsh', 'storages', 'dsh-context', 'price-book.v1.json'))
  const ttl = typeof options.ttlMs === 'number' && options.ttlMs >= 0 ? options.ttlMs : PRICE_BOOK_TTL_MS
  const now = Date.now()
  if (options.force !== true && priceBookCache !== undefined
    && priceBookCache.path === path && now - priceBookCache.at < ttl) return priceBookCache.value
  let value
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8'))
    if (parsed !== null && typeof parsed === 'object' && parsed.source !== null && typeof parsed.source === 'object') value = parsed
  } catch {
    value = undefined
  }
  priceBookCache = { at: now, path, value }
  return value
}

/**
 * Fold one persisted log into the board's view: first request, latest answer,
 * turn count and a user-message outline. `ignorable` events (framework
 * reminders, transcript noise) never become prompts.
 */
export function foldSession(snapshot, priceBook) {
  const events = Array.isArray(snapshot?.events) ? snapshot.events : []
  let firstPrompt = ''
  let lastAnswer = ''
  let messageCount = 0
  let updatedAt = 0
  const turns = []
  const messages = []
  const usage = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0, reported: 0, costUsd: 0, priced: 0, unpriced: 0 }
  const spendByDay = new Map()
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue
    if (typeof event.time === 'number' && event.time > updatedAt) updatedAt = event.time
    if (event.ignorable === true) continue
    if (event.type === 'user/message') {
      const text = blockText(event.data?.content)
      if (text === '') continue
      messageCount += 1
      if (firstPrompt === '') firstPrompt = text
      messages.push({
        role: 'user',
        text: clip(text, 160),
        time: typeof event.time === 'number' ? event.time : undefined,
      })
      turns.push({
        turn: messageCount,
        seq: typeof event.seq === 'number' ? event.seq : undefined,
        time: typeof event.time === 'number' ? event.time : undefined,
        prompt: clip(text, 180),
        response: '',
      })
    } else if (event.type === 'assistant/message') {
      const text = blockText(event.data?.message?.content)
      const used = event.data?.usage
      if (used !== null && typeof used === 'object') {
        const read = numberOrZero(used.cacheReadTokens)
        const write = numberOrZero(used.cacheWriteTokens)
        const input = typeof used.uncachedInputTokens === 'number'
          ? numberOrZero(used.uncachedInputTokens)
          : numberOrZero(used.inputTokens)
        const output = numberOrZero(used.outputTokens)
        const total = numberOrZero(used.totalTokens) || input + output + read + write
        const source = event.data?.message?.source ?? event.data?.source
        const provider = typeof source?.provider === 'string' ? source.provider : ''
        const model = typeof source?.model === 'string' ? source.model : ''
        const price = modelPriceFor(priceBook, provider, model)
        const usd = estimateCostUsd({ input, output, cacheRead: read, cacheWrite: write }, price)
        usage.uncachedInputTokens += input
        usage.outputTokens += output
        usage.cacheReadTokens += read
        usage.cacheWriteTokens += write
        usage.totalTokens += total
        usage.reported += 1
        usage.costUsd += usd
        if (price === undefined) usage.unpriced += 1
        else usage.priced += 1
        if (typeof event.time === 'number') {
          const day = localDayKey(event.time)
          if (day !== '') {
            const bucket = spendByDay.get(day) ?? { usd: 0, total: 0, priced: 0, unpriced: 0 }
            bucket.usd += usd
            bucket.total += total
            if (price === undefined) bucket.unpriced += 1
            else bucket.priced += 1
            spendByDay.set(day, bucket)
          }
        }
      }
      if (text === '') continue
      lastAnswer = text
      messages.push({
        role: 'assistant',
        text: clip(text, 160),
        time: typeof event.time === 'number' ? event.time : undefined,
      })
      const turn = turns[turns.length - 1]
      if (turn !== undefined) turn.response = clip(text, 260)
    }
  }
  const header = snapshot?.session ?? {}
  return {
    summary: clip(firstPrompt === '' ? lastAnswer : firstPrompt, 220),
    firstPrompt: clip(firstPrompt, 220),
    lastAnswer: clip(lastAnswer, 220),
    messageCount,
    turnCount: turns.length,
    updatedAt,
    createdAt: typeof header.createdAt === 'number' ? header.createdAt : undefined,
    cwd: typeof header.cwd === 'string' ? header.cwd : undefined,
    origin: header.origin === 'subagent' ? 'subagent' : undefined,
    parentSession: typeof header.parentSession === 'string' && header.parentSession !== '' ? header.parentSession : undefined,
    delegationDepth: typeof header.delegationDepth === 'number' && Number.isFinite(header.delegationDepth) && header.delegationDepth > 0 ? header.delegationDepth : undefined,
    outline: turns.slice(-OUTLINE_TURNS),
    messages: messages.slice(-TIMELINE_MESSAGES),
    usage: usage.reported === 0 ? undefined : {
      input: usage.uncachedInputTokens,
      output: usage.outputTokens,
      cacheRead: usage.cacheReadTokens,
      cacheWrite: usage.cacheWriteTokens,
      total: usage.totalTokens,
      costUsd: Number(usage.costUsd.toFixed(6)),
      priced: usage.priced,
      unpriced: usage.unpriced,
    },
    spendByDay: Object.fromEntries([...spendByDay].map(([day, bucket]) => [day, { ...bucket, usd: Number(bucket.usd.toFixed(6)) }])),
  }
}

/**
 * Project the persisted session headers into the minimum needed to draw
 * delegation trees. Only subagent-linked headers and their ancestors are
 * returned: a profile full of ordinary sessions costs one tiny empty reply.
 * No events, prompts or messages leave the host here.
 */
export function collectLineage(records) {
  const headers = new Map()
  for (const record of Array.isArray(records) ? records : []) {
    const header = record?.header
    if (header === null || typeof header !== 'object') continue
    if (typeof header.id !== 'string' || header.id === '') continue
    if (!headers.has(header.id)) headers.set(header.id, header)
  }
  const relevant = new Set()
  for (const header of headers.values()) {
    const parent = typeof header.parentSession === 'string' && header.parentSession !== '' ? header.parentSession : ''
    if (header.origin !== 'subagent' && parent === '') continue
    let current = header
    for (let guard = 0; current !== undefined && guard < 64; guard += 1) {
      if (relevant.has(current.id)) break
      relevant.add(current.id)
      const next = typeof current.parentSession === 'string' && current.parentSession !== '' ? headers.get(current.parentSession) : undefined
      current = next
    }
  }
  const lineage = []
  for (const header of headers.values()) {
    if (!relevant.has(header.id)) continue
    const parent = typeof header.parentSession === 'string' && header.parentSession !== '' ? header.parentSession : undefined
    const depth = typeof header.delegationDepth === 'number' && Number.isFinite(header.delegationDepth) && header.delegationDepth > 0 ? header.delegationDepth : undefined
    lineage.push({
      id: header.id,
      parentSession: parent,
      delegationDepth: depth,
      origin: header.origin === 'subagent' ? 'subagent' : undefined,
      createdAt: typeof header.createdAt === 'number' ? header.createdAt : undefined,
      cwd: typeof header.cwd === 'string' ? header.cwd : undefined,
    })
  }
  return lineage
}

/**
 * Full-text corpus for cross-session search: user prompts and assistant
 * answers as written, not the clipped summary/outline copies.
 */
export function collectSearchItems(snapshot) {
  const events = Array.isArray(snapshot?.events) ? snapshot.events : []
  const items = []
  let used = 0
  let turn = 0
  for (const event of events) {
    if (event === null || typeof event !== 'object' || event.ignorable === true) continue
    let role
    let text
    if (event.type === 'user/message') {
      role = 'user'
      text = blockText(event.data?.content)
      turn += 1
    } else if (event.type === 'assistant/message') {
      role = 'assistant'
      text = blockText(event.data?.message?.content)
      if (turn === 0) continue
    } else continue
    if (text === '') continue
    if (used >= MAX_SEARCH_CORPUS_CHARS) break
    const clipped = text.length > MAX_SEARCH_ITEM_CHARS ? text.slice(0, MAX_SEARCH_ITEM_CHARS) : text
    used += clipped.length
    items.push({ role, turn, time: typeof event.time === 'number' ? event.time : undefined, text: clipped })
  }
  return items
}

/**
 * Case-insensitive AND over whitespace-separated tokens. Returns up to
 * `limit` snippets (the first `limit` matching messages) plus the total
 * occurrence count of the first token in the matching messages.
 */
export function searchItems(items, query, limit = SEARCH_HITS_PER_SESSION) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)
  if (terms.length === 0 || !Array.isArray(items)) return { hits: [], total: 0 }
  const hits = []
  let total = 0
  for (const item of items) {
    const text = typeof item.text === 'string' ? item.text : ''
    if (text === '') continue
    const lower = text.toLowerCase()
    if (!terms.every(term => lower.indexOf(term) !== -1)) continue
    const first = lower.indexOf(terms[0])
    let occurrences = 0
    let at = lower.indexOf(terms[0])
    while (at !== -1 && occurrences < 50) {
      occurrences += 1
      at = lower.indexOf(terms[0], at + terms[0].length)
    }
    total += occurrences
    if (hits.length >= limit) continue
    const start = Math.max(0, first - 40)
    const end = Math.min(text.length, first + terms[0].length + 90)
    const snippet = (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '')
    hits.push({ role: item.role, turn: item.turn, time: item.time, snippet })
  }
  return { hits, total }
}

/**
 * Find the Tool call an approval is asking about. The approval request only
 * carries the tool name and a reason, so the detail card reads the matching
 * `tool/call` event (name + arguments) from the same persisted log.
 */
async function findToolCall(query, sessionId, callId) {
  const snapshot = await readView(query, sessionId)
  const events = Array.isArray(snapshot?.events) ? snapshot.events : []
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue
    if (event.type !== 'tool/call') continue
    const data = event.data
    if (data === null || typeof data !== 'object' || data.callId !== callId) continue
    return {
      session: sessionId,
      callId,
      name: typeof data.name === 'string' ? data.name : '',
      turn: typeof data.turn === 'number' ? data.turn : undefined,
      step: typeof data.step === 'number' ? data.step : undefined,
      arguments: typeof data.arguments === 'string'
        ? clip(data.arguments, MAX_TOOLCALL_ARGUMENTS)
        : '',
    }
  }
  return undefined
}

/* ------------------------------------------------------------------ */
/* Plugin                                                             */
/* ------------------------------------------------------------------ */

function providerOf(ctx) {
  try {
    const service = ctx.get('sessionQuery')
    return service !== undefined
      && (typeof service.observeSession === 'function' || typeof service.readSession === 'function')
      ? service
      : undefined
  } catch {
    return undefined
  }
}

/** Error with an HTTP status, thrown by {@link enqueueRun}. */
class QueueRunError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/**
 * Start one queued prompt: reuse the target Session (or create a new one when
 * `sessionId` is empty) and submit the prompt through the public Session
 * controller. Exported so tests can drive it with a fake controller.
 */
export async function enqueueRun(ctx, body) {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (prompt === '') throw new QueueRunError(400, 'prompt is required')
  if (prompt.length > MAX_QUEUE_PROMPT_CHARS) throw new QueueRunError(413, 'prompt is too long')
  let controller
  try {
    controller = ctx.get('sessionController')
  } catch {
    controller = undefined
  }
  if (controller === undefined || typeof controller.create !== 'function' || typeof controller.prompt !== 'function') {
    throw new QueueRunError(503, 'session controller unavailable')
  }
  let sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
  if (sessionId === '') {
    const cwd = typeof body.cwd === 'string' ? body.cwd.trim() : ''
    let workspaceId
    if (cwd !== '') {
      let registry
      try {
        registry = ctx.get('workspaceRegistry')
      } catch {
        registry = undefined
      }
      if (registry !== undefined && typeof registry.list === 'function') {
        try {
          const list = registry.list()
          const envs = registry.environments
          for (const ws of Array.isArray(list) ? list : []) {
            if (envs !== undefined && typeof envs.mainDirectory === 'function' && envs.mainDirectory(ws.defaultEnvironmentId) === cwd) {
              workspaceId = ws.id
              break
            }
          }
        } catch {
          workspaceId = undefined
        }
      }
    }
    const request = {}
    if (workspaceId !== undefined) request.workspaceId = workspaceId
    else if (cwd !== '') request.cwd = cwd
    const created = await controller.create(request)
    sessionId = created !== null && typeof created === 'object' && typeof created.sessionId === 'string' ? created.sessionId : ''
    if (sessionId === '') throw new QueueRunError(500, 'session was not created')
  }
  await controller.prompt({
    requestId: randomUUID(),
    sessionId,
    mode: 'queue',
    content: [{ type: 'text', text: prompt }],
  }, new AbortController().signal)
  return { ok: true, sessionId }
}

export function apply(ctx) {
  const raw = ctx.get('webServer') ?? (() => {
    try {
      return ctx.get('httpServer')
    } catch {
      return undefined
    }
  })()
  if (raw === undefined || typeof raw.register !== 'function') {
    ctx.logger?.warn?.('radar: no web server; the board route stays unmounted')
    return
  }

  /** id -> { at, value } folded-log cache, per plugin instance. The value
   *  keeps its full `outline`; list replies drop it so a 40-session board does
   *  not ship every turn twice. */
  const cache = new Map()
  const routes = authenticatedWebRoutes(raw, () => {
    try {
      return ctx.get('connection')
    } catch {
      return undefined
    }
  })

  const fold = async (query, id, knownValue) => {
    const cached = cache.get(id)
    // Reuse when the client already holds this fold (it reports the updatedAt
    // it rendered), or when our own copy is simply fresh. Both cases skip the
    // read entirely; a moved stamp falls through to the observation read below.
    if (cached !== undefined && Date.now() - cached.at < CACHE_TTL_MS
      && (knownValue === undefined || knownValue === cached.value.updatedAt)) return cached.value
    try {
      const snapshot = await readView(query, id)
      const value = { id, ...foldSession(snapshot, await loadPriceBook()) }
      cache.set(id, { at: Date.now(), value, items: collectSearchItems(snapshot) })
      return value
    } catch (error) {
      return { id, error: error instanceof Error ? error.message : String(error) }
    }
  }

  // The client reports the updatedAt it already rendered; matching it against
  // our own folded value skips the read, so an unchanged queue costs no log
  // work at all. Only an empty id list (GET) needs the corpus listing.
  const headerIndex = async (query) => {
    const index = new Map()
    try {
      const records = await query.listSessions()
      for (const record of records) {
        const header = record?.header
        if (header !== null && typeof header === 'object' && typeof header.id === 'string') index.set(header.id, header)
      }
    } catch {
      /* listing is an optimisation only; fall back to folding */
    }
    return index
  }

  const knownStamp = (known, id) => {
    if (known === null || typeof known !== 'object') return undefined
    const value = known[id]
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined
  }

  const collect = async (requested, known) => {
    const query = providerOf(ctx)
    if (query === undefined) {
      return { sessions: [], unavailable: 'sessionQuery' }
    }
    let ids = requested
    const needsIndex = ids === undefined || ids.length === 0
    const headers = needsIndex ? await headerIndex(query) : new Map()
    if (needsIndex) {
      ids = [...headers.keys()]
    }
    const unique = [...new Set(ids)].slice(0, MAX_SESSIONS)
    const sessions = []
    for (const id of unique) {
      const value = await fold(query, id, knownStamp(known, id))
      if (value !== null && typeof value === 'object' && Array.isArray(value.outline)) {
        const { outline, messages, spendByDay, ...rest } = value
        sessions.push({ ...rest, outlineCount: outline.length, messageTimeline: Array.isArray(messages) ? messages.length : 0 })
      } else {
        sessions.push(value)
      }
    }
    if (cache.size > MAX_SESSIONS * 2) {
      const now = Date.now()
      for (const [id, entry] of cache) {
        if (now - entry.at > CACHE_TTL_MS * 6) cache.delete(id)
      }
    }
    return { sessions }
  }

  const route = {
    kind: 'exact',
    path: ROUTE_PATH,
    async handler(req, res) {
      try {
        if (req.method === 'POST') {
          const body = await readJsonRequest(req)
          const ids = Array.isArray(body.ids)
            ? body.ids.filter((id) => typeof id === 'string')
            : []
          const known = body.known !== null && typeof body.known === 'object' ? body.known : undefined
          writeJsonWithEtag(req, res, JSON.stringify(await collect(ids, known)))
          return
        }
        if (req.method === 'GET') {
          writeJsonWithEtag(req, res, JSON.stringify(await collect([])))
          return
        }
        res.writeHead(405, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'method not allowed' }))
      } catch (error) {
        if (error instanceof RequestBodyError) {
          res.writeHead(error.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ error: error.message }))
          return
        }
        ctx.logger?.warn?.(`radar: route failed: ${error instanceof Error ? error.message : String(error)}`)
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'internal' }))
      }
    },
  }

  const toolcallRoute = {
    kind: 'exact',
    path: TOOLCALL_PATH,
    async handler(req, res) {
      if (req.method !== 'GET') {
        res.writeHead(405, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'method not allowed' }))
        return
      }
      const query = providerOf(ctx)
      if (query === undefined) {
        res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'sessionQuery unavailable' }))
        return
      }
      let url
      try {
        url = new URL(req.url ?? '', 'http://localhost')
      } catch {
        url = undefined
      }
      const sessionId = url?.searchParams.get('session') ?? ''
      const callId = url?.searchParams.get('call') ?? ''
      if (sessionId === '' || callId === '') {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'session and call are required' }))
        return
      }
      try {
        const found = await findToolCall(query, sessionId, callId)
        if (found === undefined) {
          res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ error: 'tool call not found' }))
          return
        }
        writeJsonWithEtag(req, res, JSON.stringify(found))
      } catch (error) {
        ctx.logger?.warn?.(`radar: toolcall route failed: ${error instanceof Error ? error.message : String(error)}`)
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'internal' }))
      }
    },
  }

  const replyRoute = {
    kind: 'exact',
    path: REPLY_PATH,
    async handler(req, res) {
      const respond = (status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(payload))
      }
      if (req.method !== 'POST') {
        respond(405, { error: 'method not allowed' })
        return
      }
      let body
      try {
        body = await readJsonRequest(req)
      } catch (error) {
        respond(error instanceof RequestBodyError ? error.status : 400, { error: 'invalid request body' })
        return
      }
      const sessionId = typeof body.session === 'string' ? body.session : ''
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (sessionId === '' || text === '') {
        respond(400, { error: 'session and text are required' })
        return
      }
      if (text.length > MAX_REPLY_CHARS) {
        respond(413, { error: 'reply is too long' })
        return
      }
      let agents
      let sessions
      try {
        agents = ctx.get('agents')
        sessions = ctx.get('sessions')
      } catch {
        agents = undefined
      }
      if (agents === undefined || typeof agents.get !== 'function') {
        respond(503, { error: 'agents unavailable' })
        return
      }
      const agent = agents.get(sessionId)
      if (agent === undefined || typeof agent.steer !== 'function') {
        respond(409, { error: 'session is not live' })
        return
      }
      let createUserMessage
      try {
        ({ createUserMessage } = await import('@deepseek-ai/dsh-llm'))
      } catch {
        respond(501, { error: 'inline reply is unavailable in this build' })
        return
      }
      try {
        const message = createUserMessage({
          content: [{ type: 'text', text }],
          source: { kind: 'radar-reply' },
        })
        agent.steer(message)
        await sessions?.flush?.(agent.session)
        respond(200, { ok: true })
      } catch (error) {
        ctx.logger?.warn?.(`radar: reply failed: ${error instanceof Error ? error.message : String(error)}`)
        respond(500, { error: 'reply failed' })
      }
    },
  }

  const searchRoute = {
    kind: 'exact',
    path: SEARCH_PATH,
    async handler(req, res) {
      const respond = (status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(payload))
      }
      if (req.method !== 'POST') {
        respond(405, { error: 'method not allowed' })
        return
      }
      let body
      try {
        body = await readJsonRequest(req)
      } catch (error) {
        respond(error instanceof RequestBodyError ? error.status : 400, { error: 'invalid request body' })
        return
      }
      const q = typeof body.q === 'string' ? body.q.trim() : ''
      if (q === '') {
        respond(200, { query: '', results: [] })
        return
      }
      if (q.length > MAX_SEARCH_QUERY_CHARS) {
        respond(413, { error: 'query is too long' })
        return
      }
      const query = providerOf(ctx)
      if (query === undefined) {
        respond(503, { error: 'sessionQuery unavailable' })
        return
      }
      const requested = Array.isArray(body.ids) ? body.ids.filter(id => typeof id === 'string') : []
      const known = body.known !== null && typeof body.known === 'object' ? body.known : undefined
      let ids = requested
      if (ids.length === 0) ids = [...(await headerIndex(query)).keys()]
      const unique = [...new Set(ids)].slice(0, MAX_SESSIONS)
      const results = []
      try {
        for (const id of unique) {
          const value = await fold(query, id, knownStamp(known, id))
          if (value === null || typeof value !== 'object' || typeof value.error === 'string') continue
          const items = cache.get(id)?.items
          if (!Array.isArray(items) || items.length === 0) continue
          const found = searchItems(items, q)
          if (found.hits.length > 0) results.push({ id, hits: found.hits, total: found.total })
        }
      } catch (error) {
        ctx.logger?.warn?.(`radar: search failed: ${error instanceof Error ? error.message : String(error)}`)
        respond(500, { error: 'search failed' })
        return
      }
      writeJsonWithEtag(req, res, JSON.stringify({ query: q, results }))
    },
  }

  const outlineRoute = {
    kind: 'exact',
    path: OUTLINE_PATH,
    async handler(req, res) {
      if (req.method !== 'GET') {
        res.writeHead(405, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'method not allowed' }))
        return
      }
      const query = providerOf(ctx)
      if (query === undefined) {
        res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'sessionQuery unavailable' }))
        return
      }
      let url
      try {
        url = new URL(req.url ?? '', 'http://localhost')
      } catch {
        url = undefined
      }
      const sessionId = url?.searchParams.get('session') ?? ''
      if (sessionId === '') {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'session is required' }))
        return
      }
      try {
        const value = await fold(query, sessionId)
        if (value === null || typeof value !== 'object' || typeof value.error === 'string') {
          res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ error: 'session not found' }))
          return
        }
        const outline = Array.isArray(value.outline) ? value.outline : []
        const messages = Array.isArray(value.messages) ? value.messages : []
        writeJsonWithEtag(req, res, JSON.stringify({ session: sessionId, outline, messages }))
      } catch (error) {
        ctx.logger?.warn?.(`radar: outline route failed: ${error instanceof Error ? error.message : String(error)}`)
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'internal' }))
      }
    },
  }

  const lineageRoute = {
    kind: 'exact',
    path: LINEAGE_PATH,
    async handler(req, res) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'method not allowed' }))
        return
      }
      try {
        const query = providerOf(ctx)
        if (query === undefined) {
          writeJsonWithEtag(req, res, JSON.stringify({ sessions: [] }))
          return
        }
        const records = await query.listSessions()
        writeJsonWithEtag(req, res, JSON.stringify({ sessions: collectLineage(records) }))
      } catch (error) {
        ctx.logger?.warn?.(`radar: lineage route failed: ${error instanceof Error ? error.message : String(error)}`)
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'internal' }))
      }
    },
  }

  const spendRoute = {
    kind: 'exact',
    path: SPEND_PATH,
    async handler(req, res) {
      const respond = (status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(payload))
      }
      if (req.method !== 'GET' && req.method !== 'POST') {
        respond(405, { error: 'method not allowed' })
        return
      }
      let body = {}
      if (req.method === 'POST') {
        try {
          body = await readJsonRequest(req)
        } catch (error) {
          respond(error instanceof RequestBodyError ? error.status : 400, { error: 'invalid request body' })
          return
        }
      }
      const query = providerOf(ctx)
      if (query === undefined) {
        respond(503, { error: 'sessionQuery unavailable' })
        return
      }
      try {
        const now = Date.now()
        const day = localDayKey(now)
        const start = new Date(now)
        start.setHours(0, 0, 0, 0)
        const startMs = start.getTime()
        let records = []
        try {
          records = await query.listSessions()
        } catch {
          records = []
        }
        const ids = []
        const seen = new Set()
        const add = (id) => {
          if (typeof id !== 'string' || id === '' || seen.has(id) || ids.length >= MAX_SPEND_SESSIONS) return
          seen.add(id)
          ids.push(id)
        }
        if (Array.isArray(body.ids)) {
          for (const id of body.ids) add(id)
        }
        for (const record of records) {
          const header = record?.header
          if (header === null || typeof header !== 'object') continue
          if (typeof header.createdAt === 'number' && header.createdAt >= startMs) add(header.id)
        }
        const values = await Promise.all(ids.map(id => fold(query, id)))
        const workspaces = {}
        for (const value of values) {
          if (value === null || typeof value !== 'object' || value.error !== undefined) continue
          const bucket = value.spendByDay?.[day]
          if (bucket === undefined) continue
          const cwd = typeof value.cwd === 'string' ? value.cwd : ''
          const entry = workspaces[cwd] ?? { usd: 0, total: 0, sessions: 0, unpriced: 0 }
          entry.usd += numberOrZero(bucket.usd)
          entry.total += numberOrZero(bucket.total)
          entry.sessions += 1
          entry.unpriced += numberOrZero(bucket.unpriced)
          workspaces[cwd] = entry
        }
        for (const entry of Object.values(workspaces)) entry.usd = Number(entry.usd.toFixed(6))
        writeJsonWithEtag(req, res, JSON.stringify({ day, workspaces, generatedAt: now }))
      } catch (error) {
        ctx.logger?.warn?.(`radar: spend route failed: ${error instanceof Error ? error.message : String(error)}`)
        respond(500, { error: 'internal' })
      }
    },
  }


  const queueRoute = {
    kind: 'exact',
    path: QUEUE_PATH,
    async handler(req, res) {
      const respond = (status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(payload))
      }
      if (req.method !== 'POST') {
        respond(405, { error: 'method not allowed' })
        return
      }
      let body
      try {
        body = await readJsonRequest(req)
      } catch (error) {
        respond(error instanceof RequestBodyError ? error.status : 400, { error: 'invalid request body' })
        return
      }
      try {
        respond(200, await enqueueRun(ctx, body))
      } catch (error) {
        if (error instanceof QueueRunError) {
          respond(error.status, { error: error.message })
          return
        }
        ctx.logger?.warn?.(`radar: queue run failed: ${error instanceof Error ? error.message : String(error)}`)
        respond(500, { error: 'queue run failed' })
      }
    },
  }

  const webhookRoute = {
    kind: 'exact',
    path: WEBHOOK_PATH,
    async handler(req, res) {
      const respond = (status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(payload))
      }
      if (req.method !== 'POST') {
        respond(405, { error: 'method not allowed' })
        return
      }
      let body
      try {
        body = await readJsonRequest(req, 32_000)
      } catch (error) {
        respond(error instanceof RequestBodyError ? error.status : 400, { error: 'invalid request body' })
        return
      }
      const url = typeof body.url === 'string' ? body.url.trim() : ''
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (url === '' || text === '') {
        respond(400, { error: 'url and text are required' })
        return
      }
      if (webhookProviderFor(url) === '') {
        respond(400, { error: 'unsupported webhook url' })
        return
      }
      const result = await deliverWebhook(url, text)
      if (result.ok) {
        respond(200, { ok: true })
        return
      }
      ctx.logger?.warn?.(`radar: webhook delivery failed (${result.status})`)
      respond(result.status, { error: result.error })
    },
  }

  ctx.effect(() => {
    const disposals = [routes.register(route), routes.register(toolcallRoute), routes.register(outlineRoute), routes.register(lineageRoute), routes.register(replyRoute), routes.register(searchRoute), routes.register(queueRoute), routes.register(webhookRoute), routes.register(spendRoute)]
    return () => {
      for (const dispose of disposals) dispose?.()
    }
  }, 'radar: routes')
}
