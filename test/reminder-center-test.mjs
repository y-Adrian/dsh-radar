// Cross-window reminder center: permissions, focus-aware desktop alerts, app
// badge, Webhook preferences/test, and the once-per-day digest.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__reminderInternals = { BoardPage, webhookProviderOf, webhookProviderLabelKey, postAlertWebhook, notificationPermissionOf, requestNotificationPermission, syncAppBadge, alertDayKey, alertTodayKey, alertYesterdayKey, readDailyLedger, recordDailyDone, dailyDoneOn, finishedDoneOn, yesterdayDoneCount, digestDeliveredOn, markDigestDelivered, claimDigestDay, releaseDigestDay }
${ANCHOR}`)

let slots = []
let hookIndex = 0
let effects = []
const shim = {
  useState(init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef(init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useEffect(fn) { effects.push(fn) },
  useMemo(fn) { hookIndex++; return fn() },
  useCallback(fn) { hookIndex++; return fn() },
}

let shown = []
let FakeNotification
class TestNotification {
  static permission = 'granted'
  static asked = 0
  static nextPermission = 'granted'
  static throwOnConstruct = false
  static requestPermission() {
    TestNotification.asked += 1
    TestNotification.permission = TestNotification.nextPermission
    return Promise.resolve(TestNotification.nextPermission)
  }
  constructor(title, options) {
    if (TestNotification.throwOnConstruct) throw new Error('notifications unavailable')
    this.title = title
    this.body = options && options.body
    this.tag = options && options.tag
    this.onclick = null
    shown.push({ title, body: this.body, tag: this.tag })
  }
}
FakeNotification = TestNotification

const store = new Map()
const badge = {
  sets: [], clears: [],
  setAppBadge(n) { this.sets.push(n); return Promise.resolve() },
  clearAppBadge() { this.clears.push(1); return Promise.resolve() },
}
const listeners = {}
let loaded
globalThis.window = {
  __ModuleLoader__: { load(mod) { loaded = mod } },
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn) },
  removeEventListener() {},
  dispatchEvent(event) { for (const fn of listeners[event.type] || []) fn(event) },
  requestAnimationFrame(fn) { fn(); return 0 },
  cancelAnimationFrame() {},
  localStorage: {
    getItem(key) { return store.has(key) ? store.get(key) : null },
    setItem(key, value) { store.set(key, String(value)) },
    removeItem(key) { store.delete(key) },
  },
}
globalThis.Notification = TestNotification
globalThis.document = { hidden: true, title: 'DSH', addEventListener() {}, removeEventListener() {}, createElement: () => ({ style: {}, dataset: {}, appendChild() {}, remove() {}, setAttribute() {}, textContent: '' }), head: { appendChild() {} } }
const realSetInterval = globalThis.setInterval
const realSetTimeout = globalThis.setTimeout
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.setTimeout = () => 0
globalThis.clearTimeout = () => {}
let fetchCalls = []
const webhookCalls = () => fetchCalls.filter(call => call.url === '/plugins/dsh-radar/webhook')
let fetchHandler = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) })
globalThis.fetch = async (url, options) => {
  fetchCalls.push({ url, options })
  return fetchHandler(url, options)
}
const defineNavigator = value => Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true })
defineNavigator(badge)
;(0, eval)(src)
loaded.factory(name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}, {})
const internals = globalThis.__reminderInternals
const Board = internals.BoardPage

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
  await new Promise(resolve => setImmediate(resolve))
  for (let i = 0; i < 4; i++) await Promise.resolve()
}

// ----------------------------------------------------------------------
// Pure reminder helpers
// ----------------------------------------------------------------------
const WECOM = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret-token'
const FEISHU = 'https://open.feishu.cn/open-apis/bot/v2/hook/secret-token'
const DING = 'https://oapi.dingtalk.com/robot/send?access_token=secret-token'
check('client provider wecom', internals.webhookProviderOf(WECOM) === 'wecom')
check('client provider feishu', internals.webhookProviderOf(FEISHU) === 'feishu')
check('client provider lark alias', internals.webhookProviderOf('https://open.larksuite.com/open-apis/bot/v2/hook/x') === 'feishu')
check('client provider dingtalk', internals.webhookProviderOf(DING) === 'dingtalk')
check('client rejects http', internals.webhookProviderOf('http://qyapi.weixin.qq.com/x?key=1') === '')
check('client rejects custom port', internals.webhookProviderOf('https://qyapi.weixin.qq.com:8443/x?key=1') === '')
check('client rejects lookalike', internals.webhookProviderOf('https://qyapi.weixin.qq.com.evil.test/x') === '')
check('client rejects userinfo', internals.webhookProviderOf('https://a@qyapi.weixin.qq.com/x?key=1') === '')
check('client rejects non-https host', internals.webhookProviderOf('https://example.com/hook') === '')
check('label keys', internals.webhookProviderLabelKey('wecom') === 'webhookProviderWecom' && internals.webhookProviderLabelKey('feishu') === 'webhookProviderFeishu' && internals.webhookProviderLabelKey('dingtalk') === 'webhookProviderDingtalk' && internals.webhookProviderLabelKey('x') === '')

const day = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime()
check('local day key zero padded', internals.alertDayKey(new Date(2026, 0, 2, 23, 59)) === '2026-01-02')
check('today key uses local day', internals.alertTodayKey(day(2026, 3, 9, 1)) === '2026-03-09')
check('yesterday key crosses month', internals.alertYesterdayKey(day(2026, 3, 1)) === '2026-02-28')
check('yesterday key crosses year', internals.alertYesterdayKey(day(2026, 1, 1)) === '2025-12-31')

store.clear()
internals.recordDailyDone(2, day(2026, 1, 5))
internals.recordDailyDone(0, day(2026, 1, 5))
internals.recordDailyDone(-3, day(2026, 1, 5))
check('ledger sums completions, ignores non-positive', internals.readDailyLedger()['2026-01-05'] === 2 && internals.dailyDoneOn('2026-01-05') === 2)
check('ledger bogus day is zero', internals.dailyDoneOn('2026-01-06') === 0)
for (let i = 0; i < 20; i++) internals.recordDailyDone(1, day(2026, 1, 1 + i))
const ledger = internals.readDailyLedger()
check('ledger keeps only latest 14 days', Object.keys(ledger).length === 14 && !('2026-01-01' in ledger) && ledger['2026-01-20'] === 1)

{
  const start = new Date(2026, 0, 2).getTime()
  const end = new Date(2026, 0, 3).getTime()
  const finished = { a: start - 1, b: start, c: start + 1, d: end - 1, e: end, f: start }
  check('finished markers counted within local day', internals.finishedDoneOn('2026-01-02', finished) === 4)
  check('invalid day key yields zero finished', internals.finishedDoneOn('bad', finished) === 0)
  store.set('dsh-radar:daily-ledger', JSON.stringify({ '2026-01-02': 3 }))
  check('yesterday count takes max of ledger and markers', internals.yesterdayDoneCount(day(2026, 1, 3), { x: start + 5 }) === 3)
  check('yesterday count falls back to finished markers', internals.yesterdayDoneCount(day(2026, 1, 3), finished) === 4)
  store.delete('dsh-radar:daily-ledger')
  store.delete('dsh-radar:digest-day')
  check('digest not delivered initially', internals.digestDeliveredOn('2026-01-03') === false)
  internals.markDigestDelivered('2026-01-03')
  check('digest delivery marker stored', internals.digestDeliveredOn('2026-01-03') === true && internals.digestDeliveredOn('2026-01-04') === false)
  check('digest claim is mutually exclusive', internals.claimDigestDay('2026-01-04') === true && internals.claimDigestDay('2026-01-04') === false)
  internals.releaseDigestDay('2026-01-04')
  check('digest claim released for retry', internals.claimDigestDay('2026-01-04') === true)
  internals.releaseDigestDay('2026-01-04')
}

{
  TestNotification.permission = 'default'
  TestNotification.asked = 0
  TestNotification.nextPermission = 'granted'
  check('permission reads default', internals.notificationPermissionOf() === 'default')
  const result = await internals.requestNotificationPermission()
  check('permission requested and granted', result === 'granted' && TestNotification.asked === 1 && internals.notificationPermissionOf() === 'granted')
  await internals.requestNotificationPermission()
  check('already granted does not re-ask', TestNotification.asked === 1)
  TestNotification.permission = 'denied'
  TestNotification.nextPermission = 'default'
  check('denied permission reads denied', internals.notificationPermissionOf() === 'denied')
  check('denied does not re-ask', (await internals.requestNotificationPermission()) === 'denied' && TestNotification.asked === 1)
  const saved = globalThis.Notification
  globalThis.Notification = undefined
  check('missing Notification is unsupported', internals.notificationPermissionOf() === 'unsupported')
  check('request unsupported resolves unsupported', (await internals.requestNotificationPermission()) === 'unsupported')
  globalThis.Notification = saved
  TestNotification.permission = 'granted'
}

{
  badge.sets = []; badge.clears = []
  internals.syncAppBadge(3)
  check('positive badge set', badge.sets.length === 1 && badge.sets[0] === 3 && badge.clears.length === 0)
  internals.syncAppBadge(0)
  internals.syncAppBadge(-2)
  check('zero badge clears', badge.clears.length === 2 && badge.sets.length === 1)
  defineNavigator({})
  let threw = false
  try { internals.syncAppBadge(2); internals.syncAppBadge(0) } catch { threw = true }
  check('missing badge API is ignored', !threw)
  defineNavigator({ setAppBadge() { return Promise.reject(new Error('denied')) }, clearAppBadge() { return Promise.reject(new Error('denied')) } })
  threw = false
  try { internals.syncAppBadge(1); internals.syncAppBadge(0); await flush() } catch { threw = true }
  check('rejected badge promise is swallowed', !threw)
  defineNavigator(badge)
}

// ----------------------------------------------------------------------
// BoardPage reminder effects and alert-center controls
// ----------------------------------------------------------------------
const t = key => {
  if (key === 'notifyMergedTitle') return 'notifyMergedTitle:{n}'
  if (key === 'alertsWebhookDetected') return 'alertsWebhookDetected:{provider}'
  if (key === 'alertsWebhookFail') return 'alertsWebhookFail:{error}'
  if (key === 'alertsDigestPreview') return 'alertsDigestPreview:{done}/{waiting}'
  if (key === 'digestBody') return 'digestBody:{done}/{waiting}'
  return key
}
const sessions = {
  phase: 'ready',
  ids: ['A', 'B'],
  byId: {
    A: { displayTitle: 'alpha', cwd: '/w/a', updatedAt: 1000, blank: false },
    B: { displayTitle: 'beta', cwd: '/w/b', updatedAt: 900, blank: false },
  },
}
let statuses = new Map()
const props = { t, useSessions: sel => sel(sessions), useSessionStatus: sel => sel(statuses), openSession: () => {}, sessionId: 'A' }
const cleanups = []
const render = () => {
  hookIndex = 0
  effects = []
  const tree = Board(props)
  for (const fn of cleanups) { try { fn() } catch {} }
  cleanups.length = 0
  for (const fn of effects) { const result = fn(); if (typeof result === 'function') cleanups.push(result) }
  return tree
}
const fresh = (prefs, initialStatuses, options = {}) => {
  for (const fn of cleanups) { try { fn() } catch {} }
  cleanups.length = 0
  slots = []
  hookIndex = 0
  effects = []
  shown = []
  fetchCalls = []
  fetchHandler = options.fetchHandler || (async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }))
  if (options.clearStore !== false) store.clear()
  if (prefs !== undefined) store.set('dsh-radar:alert-prefs', JSON.stringify(prefs))
  statuses = new Map(initialStatuses)
  globalThis.document.title = 'DSH'
  globalThis.document.hidden = options.hidden !== false
  TestNotification.permission = options.permission || 'granted'
  TestNotification.asked = 0
  TestNotification.nextPermission = options.nextPermission || TestNotification.permission
  TestNotification.throwOnConstruct = options.throwOnConstruct === true
  defineNavigator(badge)
  badge.sets = []; badge.clears = []
  return render()
}
const walk = (node, visit) => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') { visit({ text: String(node) }); return }
  if (Array.isArray(node)) { node.forEach(child => walk(child, visit)); return }
  if (typeof node.type === 'function') { walk(node.type(node.props), visit); return }
  visit(node)
  if (node.props && node.props.children !== undefined) walk(node.props.children, visit)
}
const textOf = node => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node.props && node.props.children !== undefined) return textOf(node.props.children)
  return ''
}
const allText = tree => {
  const parts = []
  walk(tree, node => { if (node.text !== undefined) parts.push(node.text) })
  return parts.join('|')
}
const findNode = (tree, predicate) => {
  let found
  walk(tree, node => { if (found === undefined && node !== null && typeof node === 'object' && node.props && predicate(node)) found = node })
  return found
}
const buttonWithText = (tree, text) => findNode(tree, node => {
  if (node.type !== 'button') return false
  if (node.props.disabled === true) return false
  return textOf(node).includes(text)
})
const openMenu = () => {
  const bell = findNode(boardTree, node => node.type === 'button' && node.props['aria-label'] === 'alerts')
  bell.props.onClick()
  return render()
}
const prefsStored = () => JSON.parse(store.get('dsh-radar:alert-prefs'))
let boardTree

// 1. focusNotify allows desktop notifications while the window is visible.
fresh({ dnd: false, muted: {}, maxPriority: 5, focusNotify: false }, [['A', { running: true }]], { hidden: false })
statuses.set('A', { running: true, pendingInteraction: { key: 'f1', kind: 'approval' } })
render()
check('visible window stays silent by default', shown.length === 0)
fresh({ dnd: false, muted: {}, maxPriority: 5, focusNotify: true }, [['A', { running: true }]], { hidden: false })
statuses.set('A', { running: true, pendingInteraction: { key: 'f2', kind: 'approval' } })
render()
check('visible window notifies with focusNotify', shown.length === 1 && shown[0].title === 'notifyApproval' && shown[0].body === 'alpha')
check('desktop note tagged per session', shown[0].tag === 'dsh-radar:A')

// 2. Pending count drives tab title and the app badge, then clears.
fresh({ dnd: false, muted: {}, maxPriority: 5 }, [
  ['A', { running: true, pendingInteraction: { key: 'b1', kind: 'approval' } }],
  ['B', { running: true, pendingInteraction: { key: 'b2', kind: 'question' } }],
])
check('title shows pending count', globalThis.document.title === '⚠2 · DSH')
check('app badge receives pending count', badge.sets.includes(2))
statuses = new Map([['A', { running: true }], ['B', { running: true }]])
render()
check('title clears when nothing pending', globalThis.document.title === 'DSH')
check('app badge clears when nothing pending', badge.clears.length > 0)

// 3. Webhook works while focused, even without desktop permission, and merges notes.
fresh({ dnd: false, muted: {}, maxPriority: 5, focusNotify: false, webhookUrl: WECOM, webhookEnabled: true }, [['A', { running: true }], ['B', { running: true }]], { hidden: false, permission: 'default' })
statuses.set('A', { running: true, pendingInteraction: { key: 'w1', kind: 'approval' } })
statuses.set('B', { running: true, pendingInteraction: { key: 'w2', kind: 'question' } })
render()
await flush()
check('visible window sends one merged webhook', webhookCalls().length === 1 && webhookCalls()[0].options.method === 'POST' && webhookCalls()[0].options.credentials === 'same-origin')
{
  const body = webhookCalls().length === 1 ? JSON.parse(webhookCalls()[0].options.body) : {}
  check('webhook carries url and merged text', body.url === WECOM && body.text === 'dsh-radar\nnotifyApproval: alpha\nnotifyQuestion: beta')
}
check('no desktop notification without permission', shown.length === 0)

// 4. DND and invalid saved URLs suppress remote pushes.
fresh({ dnd: true, muted: {}, maxPriority: 5, webhookUrl: WECOM, webhookEnabled: true }, [['A', { running: true }]], { hidden: false, permission: 'granted' })
statuses.set('A', { running: true, pendingInteraction: { key: 'w3', kind: 'approval' } })
render()
await flush()
check('dnd suppresses webhook', webhookCalls().length === 0 && shown.length === 0)
fresh({ dnd: false, muted: {}, maxPriority: 5, webhookUrl: 'https://evil.example/hook', webhookEnabled: true }, [['A', { running: true }]], { hidden: false, permission: 'granted' })
statuses.set('A', { running: true, pendingInteraction: { key: 'w4', kind: 'approval' } })
render()
await flush()
check('invalid saved webhook is never fetched', webhookCalls().length === 0)

// 5. Both channels deliver on completion; muted/priority filters still apply to webhook.
fresh({ dnd: false, muted: {}, maxPriority: 5, focusNotify: true, webhookUrl: FEISHU, webhookEnabled: true }, [['A', { running: true }]], { hidden: false, permission: 'granted' })
statuses.set('A', undefined)
render()
render()
await flush()
check('completion triggers desktop note', shown.length === 1 && shown[0].title === 'notifyDone' && shown[0].body === 'alpha')
{
  const body = webhookCalls().length === 1 ? JSON.parse(webhookCalls()[0].options.body) : {}
  check('completion also pushes webhook', webhookCalls().length === 1 && body.url === FEISHU && body.text === 'dsh-radar\nnotifyDone: alpha')
}

// 6. Alert center: permission request turns default into granted.
boardTree = fresh({ dnd: false, muted: {}, maxPriority: 5 }, [['A', { running: true }]], { hidden: true, permission: 'default', nextPermission: 'granted' })
boardTree = openMenu()
check('pending permission shows enable action', buttonWithText(boardTree, 'notifyEnable') !== undefined && allText(boardTree).includes('notifyPermDefault'))
{
  const enable = buttonWithText(boardTree, 'notifyEnable')
  await enable.props.onClick()
  await flush()
  boardTree = render()
}
check('permission request updates status', TestNotification.asked === 1 && TestNotification.permission === 'granted' && allText(boardTree).includes('notifyPermGranted') && buttonWithText(boardTree, 'notifyEnable') === undefined)
{
  const focusToggle = buttonWithText(boardTree, 'alertsFocusNotify')
  focusToggle.props.onClick()
  boardTree = render()
  check('focusNotify toggle persists', prefsStored().focusNotify === true)
}
boardTree = fresh({ dnd: false, muted: {}, maxPriority: 5 }, [['A', { running: true }]], { hidden: true, permission: 'denied' })
boardTree = openMenu()
check('denied permission offers retry', buttonWithText(boardTree, 'notifyRetry') !== undefined && allText(boardTree).includes('notifyPermDenied'))
{
  const old = globalThis.Notification
  globalThis.Notification = undefined
  boardTree = fresh({ dnd: false, muted: {}, maxPriority: 5 }, [['A', { running: true }]], { hidden: true })
  boardTree = openMenu()
  check('unsupported notification hides permission button', allText(boardTree).includes('notifyPermUnsupported') && buttonWithText(boardTree, 'notifyEnable') === undefined && buttonWithText(boardTree, 'notifyRetry') === undefined)
  globalThis.Notification = old
}

// 7. Alert center: Webhook draft validation, save, toggle, test success and failure.
boardTree = fresh({ dnd: false, muted: {}, maxPriority: 5 }, [['A', { running: true }]], { hidden: true, permission: 'default' })
boardTree = openMenu()
{
  const input = findNode(boardTree, node => node.type === 'input' && node.props.placeholder === 'alertsWebhookPlaceholder')
  check('webhook input present', input !== undefined)
  input.props.onChange({ target: { value: 'https://example.com/hook' } })
  boardTree = render()
  check('unrecognized draft explains accepted providers', allText(boardTree).includes('alertsWebhookUnrecognized'))
  buttonWithText(boardTree, 'alertsWebhookSave').props.onClick()
  boardTree = render()
  check('invalid draft not saved', prefsStored().webhookUrl === undefined && prefsStored().webhookEnabled === undefined)
  await buttonWithText(boardTree, 'alertsWebhookTest').props.onClick()
  await flush()
  boardTree = render()
  check('invalid draft not tested', webhookCalls().length === 0 && allText(boardTree).includes('alertsWebhookUnrecognized'))
}
{
  const input = findNode(boardTree, node => node.type === 'input' && node.props.placeholder === 'alertsWebhookPlaceholder')
  input.props.onChange({ target: { value: WECOM } })
  boardTree = render()
  check('recognized draft names provider', allText(boardTree).includes('alertsWebhookDetected:webhookProviderWecom'))
  buttonWithText(boardTree, 'alertsWebhookSave').props.onClick()
  boardTree = render()
  check('valid draft saved without enabling yet', prefsStored().webhookUrl === WECOM && prefsStored().webhookEnabled === false && allText(boardTree).includes('alertsWebhookSaved'))
  buttonWithText(boardTree, 'alertsWebhookEnable').props.onClick()
  boardTree = render()
  check('webhook enable toggle persists', prefsStored().webhookEnabled === true)
}
{
  await buttonWithText(boardTree, 'alertsWebhookTest').props.onClick()
  await flush()
  boardTree = render()
  const body = webhookCalls().length === 1 ? JSON.parse(webhookCalls()[0].options.body) : {}
  check('test button posts fixed test text', webhookCalls().length === 1 && body.url === WECOM && body.text === 'webhookTestText')
  check('test success feedback shown', allText(boardTree).includes('alertsWebhookOk'))
}
{
  fetchCalls = []
  fetchHandler = async () => ({ ok: false, status: 502, json: async () => ({ error: 'invalid webhook url' }) })
  await buttonWithText(boardTree, 'alertsWebhookTest').props.onClick()
  await flush()
  boardTree = render()
  check('test failure feedback shows provider error', allText(boardTree).includes('alertsWebhookFail:invalid webhook url'))
}
{
  fetchCalls = []
  fetchHandler = async () => { throw new Error('offline') }
  await buttonWithText(boardTree, 'alertsWebhookTest').props.onClick()
  await flush()
  boardTree = render()
  check('test network failure feedback shown', allText(boardTree).includes('alertsWebhookFail:offline'))
}
{
  fetchCalls = []
  fetchHandler = async () => ({ ok: true, status: 200, json: async () => ({ ok: false, error: 'denied' }) })
  await buttonWithText(boardTree, 'alertsWebhookTest').props.onClick()
  await flush()
  boardTree = render()
  check('test rejects non-ok payload', allText(boardTree).includes('alertsWebhookFail:denied'))
}
{
  const input = findNode(boardTree, node => node.type === 'input' && node.props.placeholder === 'alertsWebhookPlaceholder')
  input.props.onChange({ target: { value: '' } })
  boardTree = render()
  buttonWithText(boardTree, 'alertsWebhookSave').props.onClick()
  boardTree = render()
  check('saving empty URL clears and disables webhook', prefsStored().webhookUrl === '' && prefsStored().webhookEnabled === false)
}
{
  buttonWithText(boardTree, 'alertsWebhookEnable').props.onClick()
  boardTree = render()
  check('enabling without URL gives feedback', allText(boardTree).includes('alertsWebhookEmpty'))
}

// 8. Daily digest: desktop channel, once per local day, reports yesterday done and pending now.
{
  const now = day(2026, 7, 15)
  const realNow = Date.now
  Date.now = () => now
  try {
    store.clear()
    store.set('dsh-radar:daily-ledger', JSON.stringify({ '2026-07-14': 3 }))
    boardTree = fresh({ dnd: false, muted: {}, maxPriority: 5, digest: true }, [
      ['A', { running: true }],
      ['B', { running: true, pendingInteraction: { key: 'd1', kind: 'question' } }],
    ], { hidden: true, permission: 'granted', clearStore: false })
    await flush()
    check('digest delivered through desktop', shown.length === 1 && shown[0].title === 'digestTitle' && shown[0].body === 'digestBody:3/1' && shown[0].tag === 'dsh-radar:digest')
    check('digest marks today delivered', internals.digestDeliveredOn('2026-07-15') === true)
    await flush()
    boardTree = render()
    await flush()
    check('digest not repeated on later render', shown.length === 1)
    boardTree = openMenu()
    check('menu shows digest sent and preview counts', allText(boardTree).includes('alertsDigestSent') && allText(boardTree).includes('alertsDigestPreview:3/1'))
  } finally {
    Date.now = realNow
    for (const fn of cleanups) { try { fn() } catch {} }
    cleanups.length = 0
  }
}

// 9. Daily digest: Webhook-only channel sends once and marks success.
{
  const now = day(2026, 8, 20)
  const realNow = Date.now
  Date.now = () => now
  try {
    store.clear()
    store.set('dsh-radar:daily-ledger', JSON.stringify({ '2026-08-19': 2 }))
    boardTree = fresh({ dnd: false, muted: {}, maxPriority: 5, digest: true, webhookUrl: DING, webhookEnabled: true }, [
      ['A', { running: true }],
    ], { hidden: true, permission: 'default', clearStore: false })
    await flush()
    const body = webhookCalls().length === 1 ? JSON.parse(webhookCalls()[0].options.body) : {}
    check('digest delivered through webhook', webhookCalls().length === 1 && body.url === DING && body.text === 'digestTitle\ndigestBody:2/0' && shown.length === 0)
    check('webhook digest marks today delivered', internals.digestDeliveredOn('2026-08-20') === true)
    boardTree = render()
    await flush()
    check('webhook digest not repeated', webhookCalls().length === 1)
  } finally {
    Date.now = realNow
    for (const fn of cleanups) { try { fn() } catch {} }
    cleanups.length = 0
  }
}

// 10. Daily digest blocks: DND, no channel, and failed delivery is not marked.
{
  const now = day(2026, 9, 10)
  const realNow = Date.now
  Date.now = () => now
  try {
    store.clear()
    store.set('dsh-radar:daily-ledger', JSON.stringify({ '2026-09-09': 1 }))
    boardTree = fresh({ dnd: true, muted: {}, maxPriority: 5, digest: true, webhookUrl: WECOM, webhookEnabled: true }, [['A', { running: true }]], { hidden: true, permission: 'granted', clearStore: false })
    await flush()
    check('dnd blocks digest on all channels', shown.length === 0 && webhookCalls().length === 0 && internals.digestDeliveredOn('2026-09-10') === false)

    for (const fn of cleanups) { try { fn() } catch {} }
    cleanups.length = 0
    store.clear()
    store.set('dsh-radar:daily-ledger', JSON.stringify({ '2026-09-09': 1 }))
    boardTree = fresh({ dnd: false, muted: {}, maxPriority: 5, digest: true }, [['A', { running: true }]], { hidden: true, permission: 'default', clearStore: false })
    await flush()
    check('no channel leaves digest pending', shown.length === 0 && webhookCalls().length === 0 && internals.digestDeliveredOn('2026-09-10') === false)
    boardTree = openMenu()
    check('menu explains digest has no channel', allText(boardTree).includes('alertsDigestNoChannel'))

    for (const fn of cleanups) { try { fn() } catch {} }
    cleanups.length = 0
    store.set('dsh-radar:alert-prefs', JSON.stringify({ dnd: false, muted: {}, maxPriority: 5, digest: true, webhookUrl: WECOM, webhookEnabled: true }))
    boardTree = fresh({ dnd: false, muted: {}, maxPriority: 5, digest: true, webhookUrl: WECOM, webhookEnabled: true }, [['A', { running: true }]], {
      hidden: true, permission: 'default', clearStore: false,
      fetchHandler: async () => ({ ok: false, status: 502, json: async () => ({ error: 'provider down' }) }),
    })
    boardTree = openMenu()
    await flush()
    boardTree = render()
    check('failed digest is not marked delivered', internals.digestDeliveredOn('2026-09-10') === false && allText(boardTree).includes('alertsWebhookFail:provider down'))

    // On the same day after a reload (new mount), delivery can be retried.
    boardTree = fresh({ dnd: false, muted: {}, maxPriority: 5, digest: true, webhookUrl: WECOM, webhookEnabled: true }, [['A', { running: true }]], {
      hidden: true, permission: 'default', clearStore: false,
      fetchHandler: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }),
    })
    await flush()
    check('reloaded page retries undelivered digest', webhookCalls().length > 0 && internals.digestDeliveredOn('2026-09-10') === true)
  } finally {
    Date.now = realNow
    for (const fn of cleanups) { try { fn() } catch {} }
    cleanups.length = 0
  }
}

// 11. A Notification constructor failure must not break webhook delivery or mark digest.
{
  const now = day(2026, 10, 3)
  const realNow = Date.now
  Date.now = () => now
  try {
    store.clear()
    store.set('dsh-radar:daily-ledger', JSON.stringify({ '2026-10-02': 1 }))
    boardTree = fresh({ dnd: false, muted: {}, maxPriority: 5, digest: true, webhookUrl: WECOM, webhookEnabled: true }, [['A', { running: true }]], { hidden: true, permission: 'granted', throwOnConstruct: true })
    await flush()
    check('failed desktop digest falls back to webhook', webhookCalls().length === 1 && internals.digestDeliveredOn('2026-10-03') === true)
  } finally {
    Date.now = realNow
    for (const fn of cleanups) { try { fn() } catch {} }
    cleanups.length = 0
  }
}

globalThis.setInterval = realSetInterval
globalThis.setTimeout = realSetTimeout
console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
