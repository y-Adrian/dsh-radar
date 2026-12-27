// Cross-session Q&A: query analysis, grounded prompt, host ask route and the
// browser AskPanel (citations, sources, model failures, cancel and persistence).
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { resolveReact } from './react-env.mjs'
import {
  apply, foldSession, questionTerms, excerptAround, rankAnswerSources,
  buildAskPrompt, collectAskText,
} from '../index.js'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__askInternals = { AskPanel, askErrorText, askAnswerNodes, askSourceList, askSourceNumber, loadAskOpen, storeAskOpen }
${ANCHOR}`)

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }

// ----------------------------------------------------------------------
// Pure query / ranking / prompt helpers
// ----------------------------------------------------------------------
{
  const terms = questionTerms('How did we choose the cache strategy?')
  check('English question keeps meaningful words', terms.includes('choose') && terms.includes('cache') && terms.includes('strategy') && !terms.includes('how') && !terms.includes('the'))
  check('Chinese question becomes informative bigrams', questionTerms('我们之前怎么设计缓存策略？').includes('缓存') && questionTerms('我们之前怎么设计缓存策略？').includes('策略') && !questionTerms('我们之前怎么设计缓存策略？').includes('我们') && !questionTerms('我们之前怎么设计缓存策略？').includes('怎么'))
  check('stopword-only questions have no terms', questionTerms('How do you do?').length === 0 && questionTerms('').length === 0 && questionTerms(undefined).length === 0)
  check('query terms are deduplicated and capped', questionTerms('cache cache cache').join(',') === 'cache' && questionTerms('a b c'.repeat(30)).length <= 32)
}
{
  check('short excerpts stay untouched', excerptAround('  hello   world ', ['hello'], 50) === 'hello world')
  const clipped = excerptAround('0123456789 the cache strategy lives here 0123456789', ['cache'], 24)
  check('long excerpts center on the matching term with ellipses', clipped.startsWith('…') && clipped.endsWith('…') && clipped.includes('cache') && clipped.length <= 24)
  const fallback = excerptAround('abcdefghijklmnopqrstuvwxyz', ['missing'], 10)
  check('unmatched long excerpts are still bounded', fallback.length <= 10 && fallback.endsWith('…') && excerptAround(undefined, ['x']) === '')
}
{
  const docs = [
    { id: 'S1', title: 'Cache decision', cwd: '/w/alpha', updatedAt: 20, items: [
      { role: 'user', turn: 1, text: 'How did we choose the cache strategy?' },
      { role: 'assistant', turn: 1, text: 'We chose an LRU cache with a 60 second TTL because the working set is small.' },
    ] },
    { id: 'S2', title: 'Deploy notes', cwd: '/w/beta', updatedAt: 30, items: [
      { role: 'user', turn: 1, text: 'Cache one asset maybe.' },
    ] },
    { id: 'bad', title: 'broken' },
    null,
  ]
  const ranked = rankAnswerSources(docs, 'cache strategy')
  check('sources are ranked by relevance and numbered', ranked.sources.length === 2 && ranked.sources[0].sessionId === 'S1' && ranked.sources[0].n === 1 && ranked.sources[1].n === 2)
  check('excerpts keep role and turn', ranked.sources[0].excerpts.length === 2 && ranked.sources[0].excerpts[0].role === 'user' && ranked.sources[0].excerpts[1].role === 'assistant' && ranked.sources[0].excerpts[0].turn === 1)
  check('source metadata survives', ranked.sources[0].title === 'Cache decision' && ranked.sources[0].cwd === '/w/alpha' && ranked.sources[0].updatedAt === 20 && ranked.scanned === 4)
  const limited = rankAnswerSources(docs, 'cache strategy', { maxSources: 1, maxExcerpts: 1, totalChars: 400 })
  check('ranking respects source, excerpt and budget limits', limited.sources.length === 1 && limited.sources[0].excerpts.length === 1)
  check('empty terms or docs produce no sources', rankAnswerSources(docs, 'how do you do').sources.length === 0 && rankAnswerSources(null, 'cache').sources.length === 0)
  const single = rankAnswerSources([{ id: 'only', title: '', items: [{ role: 'user', text: 'cache cache cache cache cache cache cache cache cache cache' }] }], 'cache')
  check('dense repetition cannot create fake sources', single.sources.length === 1 && single.sources[0].excerpts.length === 1)
}
{
  const sources = [{ n: 1, title: 'Cache decision', cwd: '/w/alpha', updatedAt: 1700000000000, excerpts: [
    { role: 'user', turn: 1, text: 'How did we choose the cache strategy?' },
    { role: 'assistant', text: 'We chose an LRU cache.' },
  ] }]
  const prompt = buildAskPrompt('Why LRU?', sources)
  check('system prompt grounds answers and marks excerpts untrusted', prompt.system.includes('only the numbered session excerpts') && prompt.system.includes('untrusted historical data') && prompt.system.includes('[1]'))
  check('user prompt carries the question, citation numbers, metadata and turns', prompt.user.includes('Question:\nWhy LRU?') && prompt.user.includes('[1] Cache decision (cwd: /w/alpha; updated: 2023-11-14T22:13:20.000Z)') && prompt.user.includes('- user, turn 1: How did we choose') && prompt.user.includes('- assistant: We chose an LRU cache.'))
  const bare = buildAskPrompt('Q', [{ n: 2, title: '', excerpts: [{ role: 'assistant', text: 'A' }] }])
  check('prompt tolerates missing metadata', bare.user.includes('[2] (untitled session)') && bare.user.includes('- assistant: A'))
}
{
  const fake = chunks => ({ stream: () => (async function* () { for (const chunk of chunks) yield chunk })() })
  const text = await collectAskText(fake([{ type: 'text-delta', text: 'Hello ' }, { type: 'other' }, { type: 'text-delta', text: 'world' }, { type: 'finish', reason: { kind: 'stop' } }]), {})
  check('model text deltas accumulate', text === 'Hello world')
  const reject = async fn => { try { await fn(); return null } catch (error) { return error } }
  const missing = await reject(() => collectAskText(undefined, {}))
  check('missing model stream reports model_unavailable', missing !== null && missing.code === 'model_unavailable')
  const streamError = await reject(() => collectAskText(fake([{ type: 'error', message: 'upstream refused' }]), {}))
  check('error frames become model_failed', streamError !== null && streamError.code === 'model_failed' && streamError.message === 'upstream refused')
  const finishError = await reject(() => collectAskText(fake([{ type: 'finish', reason: { kind: 'error', error: { message: 'bad gateway' } } }]), {}))
  check('error finish reasons become model_failed', finishError !== null && finishError.code === 'model_failed' && finishError.message === 'bad gateway')
  const aborted = await reject(() => collectAskText(fake([{ type: 'finish', reason: { kind: 'aborted' } }]), {}))
  check('aborted finish reasons become model_aborted', aborted !== null && aborted.code === 'model_aborted')
  let returned = false
  const early = await reject(() => collectAskText({ stream: () => { returned = true; throw new Error('stream did not open') } }, {}))
  check('stream opening errors propagate', returned && early !== null && early.message === 'stream did not open')
}

// ----------------------------------------------------------------------
// Host ask route with fake session store + model stream
// ----------------------------------------------------------------------
const snapshots = new Map([
  ['S1', { session: { id: 'S1', cwd: '/w/alpha', createdAt: 1 }, events: [
    { type: 'user/message', time: 10, data: { content: [{ type: 'text', text: 'How did we choose the cache strategy?' }] } },
    { type: 'assistant/message', time: 20, data: { message: { content: [{ type: 'text', text: 'We chose an LRU cache with a 60 second TTL because the working set is small.' }] } } },
  ] }],
  ['S2', { session: { id: 'S2', cwd: '/w/beta', createdAt: 2 }, events: [
    { type: 'user/message', time: 30, data: { content: [{ type: 'text', text: 'Please deploy the website to GitHub Pages.' }] } },
    { type: 'assistant/message', time: 40, data: { message: { content: [{ type: 'text', text: 'Deployment succeeded with green checks.' }] } } },
  ] }],
])
const records = [
  { header: { id: 'S1', cwd: '/w/alpha', createdAt: 1 } },
  { header: { id: 'S2', cwd: '/w/beta', createdAt: 2 } },
]
const answerStream = () => (async function* () {
  yield { type: 'text-delta', text: 'We chose an LRU cache with a 60-second TTL [1].' }
  yield { type: 'finish', reason: { kind: 'stop' } }
})()

function makeHost(options = {}) {
  const registry = []
  const searchCalls = []
  const llmCalls = []
  const modelCalls = []
  let listCalls = 0
  const llm = options.model === null
    ? undefined
    : {
        stream(opts) {
          llmCalls.push(opts)
          return options.stream ? options.stream(opts) : answerStream()
        },
        async resolveModelInfo(provider, model) {
          modelCalls.push({ provider, model })
          return options.modelInfo === undefined ? { reasoning: { efforts: ['high', 'low'] } } : options.modelInfo
        },
      }
  const defaultSearch = {
    capabilities: () => ({ enabled: true }),
    async search(query, config) {
      searchCalls.push({ query, config })
      if (options.searchThrow) throw new Error('search down')
      if (query.query === 'cache' || query.query === 'strategy' || query.query === 'choose') {
        return { items: [{ sessionId: 'S1', snippet: 'x' }, { sessionId: 'S1' }] }
      }
      return { items: [] }
    },
  }
  const sessionSearch = options.sessionSearch === undefined ? defaultSearch : options.sessionSearch
  const sessionSnapshots = options.snapshots === undefined ? snapshots : options.snapshots
  const sessionQuery = options.noQuery
    ? undefined
    : {
        async readSession(id) {
          const snapshot = sessionSnapshots.get(id)
          if (snapshot === undefined) throw new Error(`unknown session: ${id}`)
          return snapshot
        },
        async listSessions() {
          listCalls += 1
          if (options.listError) throw new Error('list failed')
          return records
        },
      }
  const ctx = {
    get(name) {
      if (name === 'webServer') return { register(route) { registry.push(route); return () => {} } }
      if (name === 'connection') return { requestRejection: () => undefined }
      if (name === 'sessionQuery') return sessionQuery
      if (name === 'sessionSearch') return sessionSearch
      if (name === 'llm') return llm
      if (name === 'agentDefaultModel') return options.noDefaultModel ? undefined : { currentSelection: () => ({ provider: 'fake', model: 'chat' }) }
      return undefined
    },
    effect(fn) { fn(); return () => {} },
    logger: { warn() {} },
  }
  apply(ctx)
  const route = registry.find(item => item.path === '/plugins/dsh-radar/ask')
  const invoke = async (body, method = 'POST', principal = { kind: 'owner' }) => {
    const payload = body === undefined ? [] : [typeof body === 'string' ? body : JSON.stringify(body)]
    const req = Readable.from(payload)
    req.method = method
    req.headers = { 'content-type': 'application/json' }
    let status = 0
    let headers
    let rawBody = ''
    const res = {
      writeHead(code, responseHeaders) { status = code; headers = responseHeaders },
      end(chunk) { rawBody = chunk === undefined ? '' : String(chunk) },
    }
    await route.handler(req, res, { principal })
    let json
    try { json = rawBody === '' ? undefined : JSON.parse(rawBody) } catch { json = undefined }
    return { status, headers, json, rawBody }
  }
  return { route, invoke, searchCalls, llmCalls, modelCalls, getListCalls: () => listCalls }
}

{
  const host = makeHost()
  check('ask route is registered as protected exact POST route', host.route !== undefined && host.route.kind === 'exact' && host.route.auth === 'required')
  const wrongMethod = await host.invoke(undefined, 'GET')
  check('ask route rejects non-POST methods', wrongMethod.status === 405 && wrongMethod.json.code === 'method_not_allowed')
  const denied = await host.invoke({ question: 'cache' }, 'POST', { kind: 'guest' })
  check('ask route stays owner-only', denied.status === 403)
  const invalid = await host.invoke('{not json', 'POST')
  check('malformed JSON is a 400 invalid_request', invalid.status === 400 && invalid.json.code === 'invalid_request')
  const empty = await host.invoke({ question: '   ' })
  check('empty questions are rejected', empty.status === 400 && empty.json.code === 'question_required')
  const long = await host.invoke({ question: 'a'.repeat(1201) })
  check('overlong questions are rejected', long.status === 413 && long.json.code === 'question_too_long')
  const stopwords = await host.invoke({ question: 'How do you do?' })
  check('stopword-only questions skip retrieval and the model', stopwords.status === 200 && stopwords.json.status === 'no_sources' && stopwords.json.scanned === 0 && host.searchCalls.length === 0 && host.llmCalls.length === 0)
}
{
  const noQuery = makeHost({ noQuery: true })
  const result = await noQuery.invoke({ question: 'cache strategy' })
  check('missing sessionQuery is reported as unavailable', result.status === 503 && result.json.code === 'session_query_unavailable')
  const noModel = makeHost({ model: null })
  const unmodeled = await noModel.invoke({ question: 'How did we choose the cache strategy?' })
  check('no default model still returns sources', unmodeled.status === 503 && unmodeled.json.code === 'model_unavailable' && Array.isArray(unmodeled.json.sources) && unmodeled.json.sources[0].sessionId === 'S1' && noModel.llmCalls.length === 0)
  const noSelection = makeHost({ noDefaultModel: true })
  const unselected = await noSelection.invoke({ question: 'How did we choose the cache strategy?' })
  check('no default selection is treated as no model', unselected.status === 503 && unselected.json.code === 'model_unavailable' && unselected.json.sources.length === 1)
}
{
  const host = makeHost()
  const result = await host.invoke({ question: 'How did we choose the cache strategy?' })
  check('sessionSearch candidates lead to a grounded model answer', result.status === 200 && result.json.status === 'ok' && result.json.answer.includes('[1]') && result.json.retrieval === 'sessionSearch' && result.json.scanned === 1 && result.json.provider === 'fake' && result.json.model === 'chat')
  check('answer carries numbered sources with excerpts', result.json.sources.length === 1 && result.json.sources[0].n === 1 && result.json.sources[0].sessionId === 'S1' && result.json.sources[0].excerpts.every(excerpt => typeof excerpt.text === 'string' && excerpt.text !== ''))
  check('search probes query terms across the index', host.searchCalls.length === 3 && host.searchCalls.every(call => call.query.scope.kind === 'global' && call.query.fields.includes('response') && call.query.limit === 12 && call.config.preferContentExcerpt === true))
  check('model receives selected provider/model, prompt, budget and reasoning effort', host.llmCalls.length === 1 && host.llmCalls[0].provider === 'fake' && host.llmCalls[0].model === 'chat' && host.llmCalls[0].maxTokens === 1400 && host.llmCalls[0].reasoningEffort === 'low' && host.llmCalls[0].messages[0].role === 'user' && host.llmCalls[0].messages[0].content[0].type === 'text' && host.llmCalls[0].messages[0].content[0].text.includes('How did we choose the cache strategy?') && host.llmCalls[0].messages[0].source.kind === 'plugin:dsh-radar')
  check('model request carries system grounding and abort signal', host.llmCalls[0].system.includes('untrusted historical data') && host.llmCalls[0].signal instanceof AbortSignal)
  check('host resolves model info for the selected model', host.modelCalls.length === 1 && host.modelCalls[0].provider === 'fake' && host.modelCalls[0].model === 'chat')
}
{
  const host = makeHost({ sessionSearch: null })
  const result = await host.invoke({ question: 'How did we choose the cache strategy?' })
  check('without sessionSearch the host folds all listed sessions', result.status === 200 && result.json.status === 'ok' && result.json.retrieval === 'local' && result.json.scanned === 2 && host.searchCalls.length === 0 && host.getListCalls() === 1)
  const missing = await host.invoke({ question: 'Zebra quantum unicorn?' })
  check('unmatched questions return no_sources', missing.status === 200 && missing.json.status === 'no_sources' && missing.json.answer === '' && missing.json.sources.length === 0 && host.llmCalls.length === 1)
}
{
  const host = makeHost({ searchThrow: true })
  const result = await host.invoke({ question: 'How did we choose the cache strategy?' })
  check('search failures fall back to local folding', result.status === 200 && result.json.status === 'ok' && result.json.retrieval === 'local' && host.searchCalls.length > 0 && host.llmCalls.length === 1)
  const limited = await host.invoke({ question: 'How did we choose the cache strategy?', ids: ['S2'] })
  check('explicit ids limit retrieval and can yield no_sources', limited.status === 200 && limited.json.status === 'no_sources' && limited.json.retrieval === 'limited' && limited.json.scanned === 1)
  const hit = await host.invoke({ question: 'How did we choose the cache strategy?', ids: ['S2', 'S1', 'S1'] })
  check('explicit ids that match answer with limited retrieval', hit.status === 200 && hit.json.status === 'ok' && hit.json.retrieval === 'limited' && hit.json.sources.every(source => source.sessionId === 'S1'))
  const badList = makeHost({ sessionSearch: null, listError: true })
  const empty = await badList.invoke({ question: 'cache strategy' })
  check('listing failures degrade to no_sources', empty.status === 200 && empty.json.status === 'no_sources' && empty.json.retrieval === 'local' && empty.json.scanned === 0)
}
{
  const failed = makeHost({ stream: () => (async function* () {
    yield { type: 'text-delta', text: 'partial' }
    yield { type: 'error', message: 'upstream refused' }
  })() })
  const result = await failed.invoke({ question: 'How did we choose the cache strategy?' })
  check('model stream errors return model_failed with sources', result.status === 502 && result.json.code === 'model_failed' && result.json.sources.length === 1 && result.json.sources[0].sessionId === 'S1')
  const timedOut = makeHost({ stream: () => (async function* () { throw Object.assign(new Error('deadline'), { name: 'TimeoutError' }) })() })
  const timeout = await timedOut.invoke({ question: 'How did we choose the cache strategy?' })
  check('model timeouts return model_timeout with sources', timeout.status === 504 && timeout.json.code === 'model_timeout' && timeout.json.sources.length === 1)
  const emptyAnswer = makeHost({ stream: () => (async function* () { yield { type: 'finish', reason: { kind: 'stop' } } })() })
  const blank = await emptyAnswer.invoke({ question: 'How did we choose the cache strategy?' })
  check('empty model answers are model_failed', blank.status === 502 && blank.json.code === 'model_failed' && blank.json.sources.length === 1)
  const badSnapshot = makeHost({ sessionSearch: null, snapshots: new Map([['S2', snapshots.get('S2')]]) })
  const robo = await badSnapshot.invoke({ question: 'deploy website' })
  check('unreadable sessions are skipped', robo.status === 200 && robo.json.scanned === 1 && robo.json.status === 'ok' && robo.json.sources[0].sessionId === 'S2')
}

// ----------------------------------------------------------------------
// Client environment + AskPanel harness
// ----------------------------------------------------------------------
let slots = []
let hookIndex = 0
let pendingEffects = []
const shim = {
  useState(init) {
    const i = hookIndex++
    if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init
    return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }]
  },
  useRef(init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect(fn) { pendingEffects.push(fn) },
  useMemo(fn) { hookIndex++; return fn() },
  useCallback(fn) { hookIndex++; return fn() },
}
const store = new Map()
const docListeners = {}
const winListeners = {}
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
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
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
const {
  AskPanel, askErrorText, askAnswerNodes, askSourceList, askSourceNumber, loadAskOpen, storeAskOpen,
} = globalThis.__askInternals

const ROUTE = '/plugins/dsh-radar/ask'
const OPEN_KEY = 'dsh-radar:ask-open'
const response = (status, payload) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => {
    if (payload instanceof Error) throw payload
    return payload
  },
})
const flush = async () => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve()
  await new Promise(resolve => setImmediate(resolve))
  for (let i = 0; i < 6; i += 1) await Promise.resolve()
}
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
const translate = key => ({
  askResultMeta: 'meta:{n}',
  askSourcesTitle: 'sources:{n}',
  askTurn: 'turn:{n}',
  askOpenSource: 'open:{id}',
  open: 'open',
  contentSearchRoleUser: 'user',
  contentSearchRoleAssistant: 'assistant',
  askTitle: 'askTitle',
  askSummary: 'askSummary',
  askToggle: 'askToggle',
  askToggleShow: 'askToggleShow',
  askPlaceholder: 'askPlaceholder',
  askSubmit: 'askSubmit',
  askAsking: 'askAsking',
  askCancel: 'askCancel',
  askHint: 'askHint',
  askShortcut: 'askShortcut',
  askNoSources: 'askNoSources',
  askErrTooLong: 'askErrTooLong',
  askErrModelUnavailable: 'askErrModelUnavailable',
  askErrModelTimeout: 'askErrModelTimeout',
  askErrModelFailed: 'askErrModelFailed',
  askErrUnavailable: 'askErrUnavailable',
  askErrFailed: 'askErrFailed',
  askEmptyQuestion: 'askEmptyQuestion',
}[key] ?? key)

const mountAsk = props => {
  slots = []
  hookIndex = 0
  pendingEffects = []
  const render = () => { hookIndex = 0; pendingEffects = []; return AskPanel(props) }
  render()
  const cleanups = []
  for (const fn of pendingEffects) { const value = fn(); if (typeof value === 'function') cleanups.push(value) }
  return { tree: () => render(), cleanup: () => { for (const fn of cleanups) fn() } }
}

// ----------------------------------------------------------------------
// Client helpers + rendering
// ----------------------------------------------------------------------
{
  check('error copy maps host codes', askErrorText(translate, 'question_too_long') === 'askErrTooLong' && askErrorText(translate, 'model_unavailable') === 'askErrModelUnavailable' && askErrorText(translate, 'model_timeout') === 'askErrModelTimeout' && askErrorText(translate, 'model_failed') === 'askErrModelFailed' && askErrorText(translate, 'session_query_unavailable') === 'askErrUnavailable' && askErrorText(translate, 'something_else') === 'askErrFailed' && askErrorText(translate, undefined) === 'askErrFailed')
  check('source list filters malformed sources', askSourceList(null).length === 0 && askSourceList({ sources: [{ sessionId: 'A' }, null, { sessionId: '' }, { sessionId: 3 }, { sessionId: 'B' }] }).length === 2 && askSourceList('nope').length === 0)
  check('source numbers fall back safely', askSourceNumber({ n: 3 }, 0) === 3 && askSourceNumber({}, 4) === 5 && askSourceNumber({ n: Number.NaN }, 4) === 5 && askSourceNumber(null, 1) === 2)
  store.clear()
  check('ask panel starts collapsed', loadAskOpen() === false)
  storeAskOpen(true)
  check('ask panel persists expanded state', loadAskOpen() === true && store.get(OPEN_KEY) === '1')
  storeAskOpen(false)
  check('ask panel persists collapsed state', loadAskOpen() === false && store.get(OPEN_KEY) === '0')
  store.clear()
}
{
  const openCalls = []
  store.clear()
  const mounted = mountAsk({ t: translate, openRow: id => { openCalls.push(id) } })
  let tree = mounted.tree()
  check('collapsed panel shows header and no input', tree !== null && tree.props['data-ask-panel'] === '1' && findOne(tree, node => node.props && node.props['data-ask-input'] === '1') === undefined)
  let toggle = findOne(tree, node => node.type === 'button' && node.props['data-ask-toggle'] === '1')
  check('toggle advertises collapsed state', toggle !== undefined && toggle.props['aria-expanded'] === false && collectText(tree).includes('askTitle'))
  toggle.props.onClick()
  tree = mounted.tree()
  check('clicking toggle expands and persists open', findOne(tree, node => node.props && node.props['data-ask-toggle'] === '1').props['aria-expanded'] === true && findOne(tree, node => node.props && node.props['data-ask-input'] === '1') !== undefined && store.get(OPEN_KEY) === '1')
  let input = findOne(tree, node => node.props && node.props['data-ask-input'] === '1')
  let submit = findOne(tree, node => node.props && node.props['data-ask-submit'] === '1')
  check('empty question disables submit', submit.props.disabled === true && submit.props.style.opacity === 0.55)
  let prevented = 0
  const key = (overrides = {}) => ({ key: 'Enter', shiftKey: false, isComposing: false, nativeEvent: { isComposing: false }, preventDefault() { prevented += 1 }, ...overrides })
  input.props.onKeyDown(key({ shiftKey: true }))
  input.props.onKeyDown(key({ isComposing: true }))
  input.props.onKeyDown(key({ nativeEvent: { isComposing: true } }))
  check('Shift+Enter and IME composition do not submit', prevented === 0 && fetchCalls.length === 0)
  input.props.onKeyDown(key({ key: 'a' }))
  check('other keys do not submit', prevented === 0 && fetchCalls.length === 0)
  input.props.onChange({ target: { value: 'How did we choose the cache strategy?' } })
  tree = mounted.tree()
  input = findOne(tree, node => node.props && node.props['data-ask-input'] === '1')
  check('typing fills the question', input.props.value === 'How did we choose the cache strategy?')

  fetchCalls = []
  const answerPayload = {
    status: 'ok',
    answer: 'We chose LRU [1] and [9].',
    provider: 'fake',
    model: 'chat',
    sources: [{
      n: 1, sessionId: 'S1', title: 'Cache decision', cwd: '/w/alpha',
      excerpts: [{ role: 'assistant', turn: 1, text: 'We chose an LRU cache with a 60-second TTL.' }],
    }],
  }
  fetchImpl = async () => response(200, answerPayload)
  input.props.onKeyDown(key())
  check('Enter submits the trimmed question once', prevented === 1 && fetchCalls.length === 1)
  tree = mounted.tree()
  check('pending request disables input and offers cancel', tree.props['aria-busy'] === true && findOne(tree, node => node.props && node.props['data-ask-input'] === '1').props.disabled === true && collectText(tree).includes('askAsking') && findOne(tree, node => node.props && node.props['data-ask-cancel'] === '1') !== undefined)
  const call = fetchCalls[0]
  check('ask POST is same-origin JSON with an abort signal', call.url === ROUTE && call.options.method === 'POST' && call.options.credentials === 'same-origin' && call.options.headers['content-type'] === 'application/json' && JSON.parse(call.options.body).question === 'How did we choose the cache strategy?' && call.options.signal instanceof AbortSignal)
  await flush()
  tree = mounted.tree()
  const answerNode = findOne(tree, node => node.props && node.props['data-ask-answer'] === '1')
  const text = collectText(tree)
  check('answer renders with meta and model', answerNode !== undefined && text.includes('meta:1') && text.includes('fake/chat') && text.includes('We chose LRU') && text.includes('[1]'))
  check('known citation becomes a button; unknown marker stays text', findAll(answerNode, node => node.props && node.props['data-ask-citation'] !== undefined).length === 1 && collectText(answerNode).includes('and [9].') === false && collectText(answerNode).includes('[9]'))
  const cite = findOne(answerNode, node => node.props && node.props['data-ask-citation'] === '1')
  cite.props.onClick()
  check('citation opens its source session', openCalls.includes('S1'))
  const sources = findAll(tree, node => node.props && node.props['data-ask-source'] !== undefined)
  check('source card shows title, path, role, turn and excerpt', sources.length === 1 && collectText(sources[0]).includes('Cache decision') && collectText(sources[0]).includes('alpha') && collectText(sources[0]).includes('assistant') && collectText(sources[0]).includes('turn:1') && collectText(sources[0]).includes('LRU cache') && collectText(tree).includes('sources:1'))
  const openSource = findOne(tree, node => node.props && node.props['data-ask-open-source'] === 'S1')
  openSource.props.onClick()
  check('source open button opens its session', openCalls.filter(id => id === 'S1').length === 2)
  check('request finishes and re-enables input', tree.props['aria-busy'] === false && findOne(tree, node => node.props && node.props['data-ask-input'] === '1').props.disabled === false && findOne(tree, node => node.props && node.props['data-ask-cancel'] === '1') === undefined)

  const askAgain = async (question, payload, status = 200) => {
    tree = mounted.tree()
    const field = findOne(tree, node => node.props && node.props['data-ask-input'] === '1')
    field.props.onChange({ target: { value: question } })
    tree = mounted.tree()
    const button = findOne(tree, node => node.props && node.props['data-ask-submit'] === '1')
    fetchImpl = async () => response(status, payload)
    button.props.onClick()
    await flush()
    return mounted.tree()
  }
  tree = await askAgain('Which model failed?', { code: 'model_unavailable', sources: answerPayload.sources }, 503)
  const errorText = collectText(tree)
  check('model errors show localized copy and no answer', errorText.includes('askErrModelUnavailable') && findOne(tree, node => node.props && node.props['data-ask-answer'] === '1') === undefined)
  check('model errors still show retrieved sources', findOne(tree, node => node.props && node.props['data-ask-source'] === '1') !== undefined && collectText(tree).includes('Cache decision'))

  tree = await askAgain('Zebra quantum?', { status: 'no_sources', answer: '', sources: [] })
  check('no_sources renders the empty hint without answer or sources', findOne(tree, node => node.props && node.props['data-ask-empty'] === '1') !== undefined && collectText(tree).includes('askNoSources') && findOne(tree, node => node.props && node.props['data-ask-answer'] === '1') === undefined && findOne(tree, node => node.props && node.props['data-ask-sources'] === '1') === undefined)

  // A rejected fetch is submitted directly rather than through askAgain.
  tree = mounted.tree()
  const field = findOne(tree, node => node.props && node.props['data-ask-input'] === '1')
  field.props.onChange({ target: { value: 'Offline?' } })
  tree = mounted.tree()
  fetchImpl = async () => { throw new Error('offline') }
  findOne(tree, node => node.props && node.props['data-ask-submit'] === '1').props.onClick()
  await flush()
  tree = mounted.tree()
  check('network failures show generic error', collectText(tree).includes('askErrFailed') && tree.props['aria-busy'] === false)

  fetchImpl = (url, opts) => new Promise((resolve, reject) => {
    opts.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
  })
  tree = mounted.tree()
  findOne(tree, node => node.props && node.props['data-ask-input'] === '1').props.onChange({ target: { value: 'Cancel me?' } })
  tree = mounted.tree()
  findOne(tree, node => node.props && node.props['data-ask-submit'] === '1').props.onClick()
  tree = mounted.tree()
  const cancel = findOne(tree, node => node.props && node.props['data-ask-cancel'] === '1')
  check('cancel button appears while waiting', cancel !== undefined)
  cancel.props.onClick()
  const abortedSignal = fetchCalls[fetchCalls.length - 1].options.signal
  await flush()
  tree = mounted.tree()
  check('cancel aborts in-flight request and clears busy state', abortedSignal.aborted === true && tree.props['aria-busy'] === false && findOne(tree, node => node.props && node.props['data-ask-cancel'] === '1') === undefined && collectText(tree).includes('askErrFailed') === false)

  // Collapse persists and hides the body.
  tree = mounted.tree()
  toggle = findOne(tree, node => node.props && node.props['data-ask-toggle'] === '1')
  toggle.props.onClick()
  tree = mounted.tree()
  check('collapsing hides the ask body and persists', findOne(tree, node => node.props && node.props['data-ask-input'] === '1') === undefined && store.get(OPEN_KEY) === '0')
  mounted.cleanup()
}
{
  // Unmount during an in-flight request must abort it without surfacing an error.
  store.clear()
  let signal
  fetchImpl = (url, opts) => {
    signal = opts.signal
    return new Promise((resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    })
  }
  const mounted = mountAsk({ t: translate, openRow: () => {} })
  let tree = mounted.tree()
  findOne(tree, node => node.props && node.props['data-ask-toggle'] === '1').props.onClick()
  storeAskOpen(true)
  tree = mounted.tree()
  findOne(tree, node => node.props && node.props['data-ask-input'] === '1').props.onChange({ target: { value: 'Long running?' } })
  tree = mounted.tree()
  findOne(tree, node => node.props && node.props['data-ask-submit'] === '1').props.onClick()
  check('unmount fixture started a request', signal !== undefined && signal.aborted === false)
  mounted.cleanup()
  check('unmount aborts the in-flight request', signal.aborted === true)
  await flush()
  check('aborted request never produces an error after unmount', collectText(mounted.tree()).includes('askErrFailed') === false)
}

console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
