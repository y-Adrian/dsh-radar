// Spend guard: price-book cost estimates, per-day spend projection, spend bar,
// budget/burn badges and alerts.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { resolveReact } from './react-env.mjs'
import { apply, foldSession, localDayKey, modelPriceFor, estimateCostUsd, loadPriceBook } from '../index.js'

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }

const book = {
  format: 1,
  source: {
    'deepseek-account': {
      models: {
        'deepseek-flash': { cost: { input: 0.15, output: 0.6, cache_read: 0.003 } },
        broken: { cost: { input: -1 } },
      },
    },
    other: {
      models: {
        'shared-model': { cost: { input: 2, output: 8, cache_read: 0.5, cache_write: 3 } },
      },
    },
  },
}

// ----------------------------------------------------------------------
// Host helpers
// ----------------------------------------------------------------------
{
  const noon = new Date(2026, 11, 27, 12, 0, 0).getTime()
  check('localDayKey formats local date', localDayKey(noon) === '2026-12-27')
  check('localDayKey rejects invalid date', localDayKey(Number.NaN) === '')
  const flash = modelPriceFor(book, 'deepseek-account', 'deepseek-flash')
  check('price lookup by provider/model', flash !== undefined && flash.input === 0.15 && flash.output === 0.6 && flash.cacheRead === 0.003 && flash.cacheWrite === 0.15)
  const shared = modelPriceFor(book, 'unknown-provider', 'shared-model')
  check('price lookup falls back to another provider listing the model', shared !== undefined && shared.input === 2 && shared.output === 8 && shared.cacheWrite === 3)
  check('unknown model is unpriced', modelPriceFor(book, 'x', 'missing') === undefined)
  check('invalid cost is rejected', modelPriceFor(book, 'deepseek-account', 'broken') === undefined)
  check('missing price book is unpriced', modelPriceFor(undefined, 'x', 'y') === undefined)
  const usd = estimateCostUsd({ input: 1_000_000, output: 500_000, cacheRead: 2_000_000, cacheWrite: 250_000 }, shared)
  check('cost estimate follows all token buckets per million', Math.abs(usd - 7.75) < 1e-9)
  check('no price gives zero cost', estimateCostUsd({ input: 1000 }, undefined) === 0)
}
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-radar-price-'))
  const good = path.join(dir, 'price.json')
  fs.writeFileSync(good, JSON.stringify(book))
  const bad = path.join(dir, 'bad.json')
  fs.writeFileSync(bad, '{not json')
  const parsed = await loadPriceBook({ path: good, force: true })
  check('loadPriceBook reads valid JSON', parsed !== undefined && parsed.source !== undefined)
  check('loadPriceBook treats malformed JSON as unpriced', (await loadPriceBook({ path: bad, force: true })) === undefined)
  check('loadPriceBook treats missing file as unpriced', (await loadPriceBook({ path: path.join(dir, 'none.json'), force: true })) === undefined)
  fs.rmSync(dir, { recursive: true, force: true })
}

// ----------------------------------------------------------------------
// Fold: real inputTokens, cached prices, unpriced calls, daily buckets
// ----------------------------------------------------------------------
const day = localDayKey(Date.now())
const pricedEvent = time => ({
  type: 'assistant/message',
  time,
  data: {
    message: { content: [{ type: 'text', text: 'done' }], source: { provider: 'other', model: 'shared-model' } },
    usage: { inputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 2_000_000, cacheWriteTokens: 250_000, totalTokens: 3_750_000 },
  },
})
{
  const folded = foldSession({ session: { id: 'A', cwd: '/w/alpha' }, events: [pricedEvent(Date.now())] }, book)
  check('fold reads inputTokens when uncachedInputTokens is absent', folded.usage.input === 1_000_000 && folded.usage.cacheRead === 2_000_000)
  check('fold reports estimated USD and priced count', folded.usage.costUsd === 7.75 && folded.usage.priced === 1 && folded.usage.unpriced === 0)
  check('fold keeps per-day spend bucket', folded.spendByDay[day] !== undefined && folded.spendByDay[day].usd === 7.75 && folded.spendByDay[day].total === 3_750_000)
}
{
  const legacy = foldSession({ session: { id: 'L' }, events: [{ type: 'assistant/message', time: Date.now(), data: { message: { content: [] }, usage: { uncachedInputTokens: 0, inputTokens: 999, outputTokens: 10, totalTokens: 1009 } } }] }, book)
  check('legacy uncachedInputTokens zero is respected', legacy.usage.input === 0 && legacy.usage.total === 1009)
  check('unknown model is marked unpriced with zero cost', legacy.usage.costUsd === 0 && legacy.usage.priced === 0 && legacy.usage.unpriced === 1 && legacy.spendByDay[day].unpriced === 1)
  const noBook = foldSession({ session: { id: 'U' }, events: [pricedEvent(Date.now())] }, undefined)
  check('missing price book still folds tokens', noBook.usage.total === 3_750_000 && noBook.usage.costUsd === 0 && noBook.usage.unpriced === 1)
}

// ----------------------------------------------------------------------
// Host /spend route: folds requested plus sessions created today
// ----------------------------------------------------------------------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-radar-spend-'))
  const pricePath = path.join(dir, 'price.json')
  fs.writeFileSync(pricePath, JSON.stringify(book))
  const previous = process.env.DSH_RADAR_PRICE_BOOK
  process.env.DSH_RADAR_PRICE_BOOK = pricePath
  const todaySnap = cwd => ({ session: { id: 'T', cwd }, events: [pricedEvent(Date.now())] })
  const oldSnap = { session: { id: 'OLD', cwd: '/w/alpha' }, events: [pricedEvent(Date.now() - 5 * 86400_000)] }
  const snapshots = { T: todaySnap('/w/alpha'), U: todaySnap('/w/beta'), OLD: oldSnap, R: todaySnap('/w/gamma') }
  const registry = []
  const records = [
    { header: { id: 'T', createdAt: Date.now() } },
    { header: { id: 'U', createdAt: Date.now() } },
    { header: { id: 'OLD', createdAt: Date.now() - 5 * 86400_000 } },
  ]
  const ctx = {
    get(name) {
      if (name === 'webServer') return { register(route) { registry.push(route); return () => {} } }
      if (name === 'connection') return { requestRejection: () => undefined }
      if (name === 'sessionQuery') return { async listSessions() { return records }, async readSession(id) { return snapshots[id] } }
      return undefined
    },
    effect(fn) { fn(); return () => {} },
    logger: { warn() {} },
  }
  apply(ctx)
  const route = registry.find(item => item.path === '/plugins/dsh-radar/spend')
  check('spend route registered as protected exact route', route !== undefined && route.kind === 'exact' && route.auth === 'required')
  const invoke = async (method, body, principal = { kind: 'owner' }) => {
    const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)])
    req.method = method
    req.headers = { 'content-type': 'application/json' }
    const res = {
      status: 0, headers: undefined, body: '',
      writeHead(status, responseHeaders) { this.status = status; this.headers = responseHeaders },
      end(chunk) { this.body = chunk === undefined ? '' : String(chunk) },
    }
    await route.handler(req, res, { principal })
    return { status: res.status, json: res.body === '' ? undefined : JSON.parse(res.body) }
  }
  const first = await invoke('POST', { ids: ['R'] })
  check('spend route returns today and requested-old excluded', first.status === 200 && first.json.day === day && first.json.workspaces !== undefined)
  check('spend aggregates created-today and requested sessions by cwd', first.json.workspaces['/w/alpha']?.usd === 7.75 && first.json.workspaces['/w/beta']?.usd === 7.75 && first.json.workspaces['/w/gamma']?.usd === 7.75 && first.json.workspaces['/w/old'] === undefined)
  check('spend totals per workspace', first.json.workspaces['/w/alpha'].total === 3_750_000 && first.json.workspaces['/w/alpha'].sessions === 1)
  const old = await invoke('POST', { ids: ['OLD'] })
  check('requested old session uses its own event day, not today', old.status === 200 && old.json.workspaces['/w/alpha'].usd === 7.75 && old.json.workspaces['/w/alpha'].sessions === 1)
  const wrong = await invoke('PUT', undefined)
  check('spend route rejects other methods', wrong.status === 405)
  const denied = await invoke('GET', undefined, { kind: 'guest' })
  check('spend route stays owner-only', denied.status === 403)
  if (previous === undefined) delete process.env.DSH_RADAR_PRICE_BOOK
  else process.env.DSH_RADAR_PRICE_BOOK = previous
  fs.rmSync(dir, { recursive: true, force: true })
}

// ----------------------------------------------------------------------
// Client helpers, prefs, hook and UI
// ----------------------------------------------------------------------
const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__costInternals = { formatUsd, burnTokensOf, burnStalled, useSpend, SessionRow, BoardPage, readAlertPrefs }
${ANCHOR}`)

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
const intervals = []
const listeners = {}
const shown = []
class FakeNotification {
  static permission = 'granted'
  static requestPermission() { return Promise.resolve('granted') }
  constructor(title, options) { this.title = title; this.body = options && options.body; this.tag = options && options.tag; shown.push(this) }
}
const nav = { setAppBadge() { return Promise.resolve() }, clearAppBadge() { return Promise.resolve() } }
Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true })
globalThis.Notification = FakeNotification
globalThis.window = {
  __ModuleLoader__: { load(mod) {} },
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn) },
  removeEventListener() {},
  requestAnimationFrame(fn) { fn(); return 0 },
  cancelAnimationFrame() {},
  localStorage: {
    getItem(key) { return store.has(key) ? store.get(key) : null },
    setItem(key, value) { store.set(key, String(value)) },
    removeItem(key) { store.delete(key) },
  },
}
globalThis.document = {
  hidden: true, title: 'DSH',
  addEventListener() {}, removeEventListener() {},
  createElement: () => ({ style: {}, dataset: {}, appendChild() {}, remove() {}, setAttribute() {}, textContent: '' }),
  head: { appendChild() {} },
}
globalThis.setInterval = fn => { intervals.push({ fn, cleared: false }); return intervals.length }
globalThis.clearInterval = id => { if (intervals[id - 1]) intervals[id - 1].cleared = true }
globalThis.setTimeout = () => 0
globalThis.clearTimeout = () => {}
let fetchCalls = []
let fetchHandler = async () => ({ ok: true, status: 200, json: async () => ({}) })
globalThis.fetch = async (url, options) => { fetchCalls.push({ url, options }); return fetchHandler(url, options) }

let loaded
;(0, eval)(src)
window.__ModuleLoader__ = { load(mod) { loaded = mod } }
;(0, eval)(src)
loaded.factory(name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}, {})
const I = globalThis.__costInternals
document.hidden = false
const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve()
  await new Promise(resolve => setImmediate(resolve))
  for (let i = 0; i < 4; i += 1) await Promise.resolve()
}

{
  check('formatUsd: zero', I.formatUsd(0) === '$0')
  check('formatUsd: fractional cents', I.formatUsd(0.0012) === '$0.0012')
  check('formatUsd: sub-dollar', I.formatUsd(0.1234) === '$0.123')
  check('formatUsd: dollars', I.formatUsd(7.75) === '$7.75')
  check('formatUsd: invalid', I.formatUsd(Number.NaN) === '')
  check('burnTokensOf defaults and honours zero', I.burnTokensOf({}) === 50_000 && I.burnTokensOf({ burnTokens: 0 }) === 0 && I.burnTokensOf({ burnTokens: 8000 }) === 8000)
  const now = Date.now()
  const row = extra => ({ running: true, updatedAt: now - 600_000, extras: { usage: { total: 50_000 } }, ...extra })
  check('burnStalled: threshold and 10-minute boundary', I.burnStalled(row(extra => extra), 50_000, now) === true)
  check('burnStalled: below token threshold', I.burnStalled(row({ extras: { usage: { total: 49_999 } } }), 50_000, now) === false)
  check('burnStalled: below stall window', I.burnStalled(row({ updatedAt: now - 599_999 }), 50_000, now) === false)
  check('burnStalled: not running', I.burnStalled(row({ running: false }), 50_000, now) === false)
  check('burnStalled: threshold zero disables', I.burnStalled(row({}), 0, now) === false)
  store.clear()
  store.set('dsh-radar:alert-prefs', JSON.stringify({ dnd: true, budgets: { good: 2.5, zero: 0, neg: -1, str: '2' }, burnTokens: 8000.9 }))
  const prefs = I.readAlertPrefs()
  check('alert prefs sanitize budgets and burn threshold', prefs.budgets.good === 2.5 && prefs.budgets.zero === undefined && prefs.budgets.neg === undefined && prefs.budgets.str === undefined && prefs.burnTokens === 8000)
  store.set('dsh-radar:alert-prefs', JSON.stringify({ dnd: false }))
  const legacy = I.readAlertPrefs()
  check('old alert prefs fall back to empty budgets and default burn', Object.keys(legacy.budgets).length === 0 && legacy.burnTokens === 50_000)
}

// useSpend hook fetches and exposes the snapshot
{
  slots = []
  effects = []
  intervals.length = 0
  fetchCalls = []
  fetchHandler = async url => url === '/plugins/dsh-radar/spend'
    ? { ok: true, status: 200, json: async () => ({ day: '2026-12-27', generatedAt: 5, workspaces: { '/w/alpha': { usd: 1.25, total: 900, sessions: 1, unpriced: 0 } } }) }
    : { ok: true, status: 200, json: async () => ({}) }
  hookIndex = 0
  const initial = I.useSpend('A|B')
  effects.forEach(fn => fn())
  await flush()
  hookIndex = 0
  const loaded = I.useSpend('A|B')
  check('useSpend initially empty', initial === null)
  check('useSpend posts board ids and loads spend', loaded !== null && loaded.day === '2026-12-27' && loaded.workspaces['/w/alpha'].usd === 1.25 && fetchCalls.some(call => call.url === '/plugins/dsh-radar/spend' && JSON.parse(call.options.body).ids.join(',') === 'A,B'))
  check('useSpend installs one-minute poll', intervals.some(timer => timer.cleared === false))
}

// SessionRow chips and tags
const rowProps = extra => {
  const now = Date.now()
  const base = {
    id: 'A', title: 'alpha', cwd: '/w/alpha', priority: 4, running: true, updatedAt: now - 11 * 60_000,
    extras: { summary: 's', outlineCount: 0, usage: { input: 1_000_000, output: 500_000, total: 3_750_000, costUsd: 7.75, priced: 3, unpriced: 1 } },
  }
  return {
    t: key => key, row: base, rank: 1, current: false, selected: false, expanded: false, onToggle: () => {}, onOpen: () => {},
    sched: { niceOf: () => 0, runMsOf: () => 0, set: () => {} }, query: '', narrow: false, draggable: false,
    onDragStart: () => {}, manual: undefined, column: 'doing', now, onMove: () => {}, burnTokens: 50_000, overBudget: true, ...extra,
  }
}
const cleanups = []
const renderRow = props => {
  hookIndex = 0
  effects = []
  const tree = I.SessionRow(props)
  for (const fn of cleanups) { try { fn() } catch {} }
  cleanups.length = 0
  for (const fn of effects) { const result = fn(); if (typeof result === 'function') cleanups.push(result) }
  return tree
}
const walk = (node, visit) => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') { visit({ text: String(node) }); return }
  if (Array.isArray(node)) { node.forEach(child => walk(child, visit)); return }
  if (typeof node.type === 'function') { walk(node.type(node.props), visit); return }
  visit(node)
  if (node.props && node.props.children !== undefined) walk(node.props.children, visit)
}
const texts = tree => { const out = []; walk(tree, node => { if (node.text !== undefined) out.push(node.text) }); return out }
const findNode = (tree, predicate) => {
  let found
  walk(tree, node => { if (found === undefined && predicate(node)) found = node })
  return found
}
{
  const tree = renderRow(rowProps({}))
  const all = texts(tree)
  check('row shows estimated USD cost', all.includes('$7.75'))
  check('row shows burn and over-budget tags', all.includes('burnTag') && all.includes('budgetTag'))
  const costNode = findNode(tree, node => node.props && node.props.title === 'costTitle · $7.75 · costPartial')
  check('cost chip explains partial pricing', costNode !== undefined)
  const plain = texts(renderRow(rowProps({ row: { ...rowProps({}).row, updatedAt: Date.now() - 60_000, extras: { summary: 's', outlineCount: 0, usage: { total: 1000, costUsd: 0, priced: 0, unpriced: 2 } } }, overBudget: false })))
  check('unpriced usage is labelled, no cost implied', plain.includes('costUnpriced') && !plain.includes('$0'))
  check('fresh row is not marked burning or over budget', !plain.includes('burnTag') && !plain.includes('budgetTag'))
}

// BoardPage: guard bar, alert settings and burn/budget notifications
const t = key => ({
  notifyMergedTitle: 'notifyMergedTitle:{n}',
  notifyBurnBody: 'notifyBurnBody:{title}/{tokens}',
  notifyBudgetBody: 'notifyBudgetBody:{workspace}/{spent}/{budget}',
  spendUsed: 'spendUsed:{spent}',
  spendUnpricedHint: 'spendUnpricedHint:{n}',
}[key] ?? key)
let sessions
let statuses
const props = {
  t,
  useSessions: sel => sel(sessions),
  useSessionStatus: sel => sel(statuses),
  openSession: () => {}, sessionId: 'A',
}
const renderBoard = () => {
  hookIndex = 0
  effects = []
  const tree = I.BoardPage(props)
  for (const fn of cleanups) { try { fn() } catch {} }
  cleanups.length = 0
  for (const fn of effects) { const result = fn(); if (typeof result === 'function') cleanups.push(result) }
  return tree
}
{
  for (const fn of cleanups) { try { fn() } catch {} }
  cleanups.length = 0
  slots = []
  store.clear()
  shown.length = 0
  fetchCalls = []
  const now = Date.now()
  const today = localDayKey(now)
  store.set('dsh-radar:alert-prefs', JSON.stringify({ dnd: false, muted: {}, maxPriority: 5, focusNotify: false, webhookEnabled: false, webhookUrl: '', digest: false, budgets: { alpha: 2 }, burnTokens: 50_000 }))
  sessions = { phase: 'ready', ids: ['A'], byId: { A: { displayTitle: 'alpha', cwd: '/w/alpha', updatedAt: now - 11 * 60_000, blank: false } } }
  statuses = new Map([['A', { running: true }]])
  fetchHandler = async url => {
    if (url === '/plugins/dsh-radar/spend') return { ok: true, status: 200, json: async () => ({ day: today, generatedAt: now, workspaces: { '/w/alpha': { usd: 3.2, total: 120_000, sessions: 1, unpriced: 0 } } }) }
    if (url === '/plugins/dsh-radar/sessions') return { ok: true, status: 200, json: async () => ({ sessions: [{ id: 'A', summary: 'work', outlineCount: 0, usage: { total: 120_000, costUsd: 3.2, priced: 1, unpriced: 0 } }] }) }
    return { ok: true, status: 200, json: async () => ({}) }
  }
  renderBoard()
  await flush()
  let tree = renderBoard()
  let all = texts(tree).join('|')
  check('guard bar shows today total and per-workspace budget', all.includes('spendTodayTitle') && all.includes('$3.20') && all.includes('alpha $3.20 / $2.00'))
  check('over-budget row shows budget tag', all.includes('budgetTag'))
  const bell = findNode(tree, node => node.type === 'button' && node.props.title === 'alerts')
  bell.props.onClick()
  tree = renderBoard()
  const menuText = texts(tree).join('|')
  check('alert menu contains spend guard controls', menuText.includes('alertsSpendTitle') && menuText.includes('alertsBurnTitle'))
  const budgetInput = () => findNode(tree, node => node.type === 'input' && node.props['aria-label'] === 'alpha budgetPlaceholder')
  budgetInput().props.onChange({ target: { value: '5' } })
  tree = renderBoard()
  budgetInput().props.onBlur()
  check('budget input persists per-workspace budget', JSON.parse(store.get('dsh-radar:alert-prefs')).budgets.alpha === 5)
  const burnInput = findNode(tree, node => node.type === 'input' && node.props['aria-label'] === 'alertsBurnLabel')
  burnInput.props.onChange({ target: { value: '90000' } })
  check('burn input persists token threshold', JSON.parse(store.get('dsh-radar:alert-prefs')).burnTokens === 90_000)

  // Fresh mount: persisted usage and spend arrive after the baseline pass, so
  // both the burn threshold and the budget threshold cross on the next render
  // and must merge into one notification.
  for (const fn of cleanups) { try { fn() } catch {} }
  cleanups.length = 0
  slots = []
  shown.length = 0
  fetchCalls = []
  store.set('dsh-radar:alert-prefs', JSON.stringify({ dnd: false, muted: {}, maxPriority: 5, focusNotify: true, webhookEnabled: false, webhookUrl: '', digest: false, budgets: { alpha: 2 }, burnTokens: 50_000 }))
  sessions.byId.A.updatedAt = now - 11 * 60_000
  renderBoard()
  await flush()
  renderBoard()
  check('burn and budget crossing sends one merged notification', shown.length === 1 && String(shown[0].title).includes('notifyMergedTitle') && String(shown[0].tag) === 'dsh-radar:batch')
  check('merged notification carries burn and budget notes', String(shown[0].body).includes('notifyBurn') && String(shown[0].body).includes('notifyBudget'))
}

console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
