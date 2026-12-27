// Host-side reminder gateway: strict bot URL whitelist, provider payloads,
// UTF-8 safe truncation, upstream error mapping and authenticated route.
import { Readable } from 'node:stream'
import {
  apply,
  buildWebhookPayload,
  deliverWebhook,
  truncateWebhookText,
  webhookProviderFor,
} from '../index.js'

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }

const WECOM = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret-token'
const FEISHU = 'https://open.feishu.cn/open-apis/bot/v2/hook/secret-token'
const LARK = 'https://open.larksuite.com/open-apis/bot/v2/hook/secret-token'
const DING = 'https://oapi.dingtalk.com/robot/send?access_token=secret-token'

// 1. Provider detection only accepts official HTTPS hosts on the default port.
check('wecom provider', webhookProviderFor(WECOM) === 'wecom')
check('feishu provider', webhookProviderFor(FEISHU) === 'feishu')
check('lark provider', webhookProviderFor(LARK) === 'feishu')
check('dingtalk provider', webhookProviderFor(DING) === 'dingtalk')
check('uppercase host still accepted', webhookProviderFor('https://QYAPI.WEIXIN.QQ.COM/cgi-bin/webhook/send?key=1') === 'wecom')
check('surrounding whitespace trimmed', webhookProviderFor(`  ${WECOM}  `) === 'wecom')
for (const [name, bad] of [
  ['http', 'http://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=1'],
  ['custom port', 'https://qyapi.weixin.qq.com:444/cgi-bin/webhook/send?key=1'],
  ['userinfo', 'https://user@qyapi.weixin.qq.com/cgi-bin/webhook/send?key=1'],
  ['lookalike suffix', 'https://qyapi.weixin.qq.com.evil.example/hook'],
  ['lookalike prefix', 'https://evil-qyapi.weixin.qq.com/hook'],
  ['other host', 'https://example.com/hook'],
  ['non-string', null],
  ['empty', '   '],
  ['not a url', 'hello'],
]) check(`rejects ${name}`, webhookProviderFor(bad) === '')

// 2. Payloads use each provider's own text schema.
const wecom = buildWebhookPayload(WECOM, 'hello')
check('wecom payload shape', wecom.provider === 'wecom' && JSON.stringify(wecom.body) === JSON.stringify({ msgtype: 'text', text: { content: 'hello' } }))
const feishu = buildWebhookPayload(FEISHU, 'hello')
check('feishu payload shape', feishu.provider === 'feishu' && JSON.stringify(feishu.body) === JSON.stringify({ msg_type: 'text', content: { text: 'hello' } }))
const ding = buildWebhookPayload(DING, ' hello ')
check('dingtalk payload shape', ding.provider === 'dingtalk' && ding.body.text.content === 'hello')
check('invalid url yields no payload', buildWebhookPayload('https://example.com/hook', 'hello') === undefined)
check('blank text yields no payload', buildWebhookPayload(WECOM, '  \n ') === undefined)

// 3. Truncation is UTF-8 byte based and never splits a code point.
check('ascii truncation', truncateWebhookText('abcdef', 4) === 'abcd')
check('multi-byte whole characters', truncateWebhookText('你好', 5) === '你')
check('multi-byte fits exactly', truncateWebhookText('你好', 6) === '你好')
check('emoji not split', truncateWebhookText('a😀b', 4) === 'a')
const long = buildWebhookPayload(FEISHU, '你'.repeat(1000))
check('default 1800-byte budget', Buffer.byteLength(long.body.content.text, 'utf8') === 1800 && long.body.content.text === '你'.repeat(600))

// 4. Delivery success and upstream failure mappings.
const okFetch = (calls, data) => async (url, options) => {
  calls.push({ url, options })
  return { ok: true, status: 200, json: async () => data }
}
{
  const calls = []
  const result = await deliverWebhook(FEISHU, 'ping', { fetchImpl: okFetch(calls, { code: 0, msg: 'success' }) })
  check('feishu success', result.ok === true && calls.length === 1)
  check('feishu POST json', calls[0].options.method === 'POST' && JSON.parse(calls[0].options.body).msg_type === 'text' && calls[0].options.headers['content-type'].includes('application/json'))
  check('feishu signal passed', calls[0].options.signal !== undefined)
}
{
  const calls = []
  const result = await deliverWebhook(DING, 'ping', { fetchImpl: okFetch(calls, { errcode: 0, errmsg: 'ok' }) })
  check('dingtalk success', result.ok === true && result.status === 200)
}
{
  const calls = []
  const result = await deliverWebhook(WECOM, 'ping', { fetchImpl: okFetch(calls, { errcode: 93000, errmsg: 'invalid webhook url' }) })
  check('wecom provider error surfaced', result.ok === false && result.status === 502 && result.error === 'invalid webhook url')
  check('url secret not echoed', !JSON.stringify(result).includes('secret-token'))
}
{
  const calls = []
  const result = await deliverWebhook(FEISHU, 'ping', { fetchImpl: okFetch(calls, { StatusCode: 19021, StatusMessage: 'sign match fail' }) })
  check('feishu StatusCode path', result.ok === false && result.error === 'sign match fail')
}
{
  const result = await deliverWebhook(WECOM, 'ping', { fetchImpl: okFetch([], { errcode: 40001 }) })
  check('numeric error without msg still fails', result.ok === false && result.status === 502 && result.error.includes('errcode'))
}
{
  const result = await deliverWebhook(WECOM, 'ping', { fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }) })
  check('upstream http failure', result.ok === false && result.status === 502 && result.error === 'upstream HTTP 500')
}
{
  const result = await deliverWebhook(WECOM, 'ping', { fetchImpl: async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json') } }) })
  check('invalid upstream json', result.ok === false && result.status === 502 && result.error === 'invalid upstream response')
}
{
  const result = await deliverWebhook(WECOM, 'ping', { fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) }) })
  check('missing provider result code', result.ok === false && result.status === 502 && result.error === 'invalid upstream response')
}
{
  const result = await deliverWebhook(WECOM, 'ping', { fetchImpl: async () => { throw new Error('socket down') } })
  check('network error generic', result.ok === false && result.status === 502 && result.error === 'webhook delivery failed')
}
{
  const result = await deliverWebhook(WECOM, 'ping', { timeoutMs: 15, fetchImpl: (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => {
      const error = new Error('aborted')
      error.name = 'AbortError'
      reject(error)
    })
  }) })
  check('timeout maps to 504', result.ok === false && result.status === 504 && result.error === 'webhook timed out')
}
{
  const calls = []
  const result = await deliverWebhook('https://example.com/hook', 'ping', { fetchImpl: okFetch(calls, { errcode: 0 }) })
  check('unsafe URL never fetched', result.ok === false && result.status === 400 && calls.length === 0)
}

// 5. Registered route validates input, never logs URL secrets, and surfaces errors.
const registry = []
const warnings = []
const ctx = {
  get(name) {
    if (name === 'webServer') return { register(route) { registry.push(route); return () => {} } }
    if (name === 'connection') return { requestRejection: () => undefined }
    return undefined
  },
  effect(fn) { fn(); return () => {} },
  logger: { warn(message) { warnings.push(String(message)) } },
}
apply(ctx)
const route = registry.find(item => item.path === '/plugins/dsh-radar/webhook')
check('webhook route registered', route !== undefined && route.kind === 'exact' && route.auth === 'required')
const invoke = async (method, payload, rawBody) => {
  const bodyText = rawBody !== undefined ? rawBody : payload === undefined ? '' : JSON.stringify(payload)
  const req = Readable.from(bodyText === '' ? [] : [Buffer.from(bodyText)])
  req.method = method
  req.headers = { 'content-type': 'application/json' }
  const res = {
    status: 0, headers: undefined, body: '',
    writeHead(status, headers) { this.status = status; this.headers = headers },
    end(chunk) { this.body = chunk === undefined ? '' : String(chunk) },
  }
  await route.handler(req, res, { principal: { kind: 'owner' } })
  return { status: res.status, headers: res.headers, json: res.body === '' ? undefined : JSON.parse(res.body) }
}
{
  globalThis.fetch = async (url, options) => {
    const parsed = JSON.parse(options.body)
    check('route forwards provider payload', url === WECOM && parsed.msgtype === 'text' && parsed.text.content === 'hello')
    return { ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'ok' }) }
  }
  const result = await invoke('POST', { url: WECOM, text: 'hello' })
  check('route success response', result.status === 200 && result.json.ok === true && result.headers['cache-control'] === 'no-store')
}
{
  let called = false
  globalThis.fetch = async () => { called = true; return { ok: true, status: 200, json: async () => ({ errcode: 0 }) } }
  const bad = await invoke('POST', { url: 'https://example.com/hook?token=secret-token', text: 'hello' })
  check('route rejects unlisted host', bad.status === 400 && !called)
  const missing = await invoke('POST', { url: WECOM, text: '   ' })
  check('route requires text', missing.status === 400 && !called)
  const wrongMethod = await invoke('GET')
  check('route only accepts POST', wrongMethod.status === 405)
  const malformed = await invoke('POST', undefined, '{not json')
  check('route rejects malformed body', malformed.status === 400)
}
{
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ errcode: 93000, errmsg: 'invalid webhook url' }) })
  const failed = await invoke('POST', { url: WECOM, text: 'hello' })
  check('route forwards provider error', failed.status === 502 && failed.json.error === 'invalid webhook url')
  check('route logs no secret', warnings.some(line => line.includes('webhook delivery failed')) && warnings.every(line => !line.includes('secret-token')))
}

console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
