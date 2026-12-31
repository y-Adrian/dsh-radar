// Desktop feedback: DSH's Electron shell blocks mailto: navigation, so the
// client delegates the click to this authenticated host route, which hands a
// fixed-recipient mailto template to the OS mail handler without a shell.
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import {
  apply,
  buildFeedbackMailto,
  launchMailto,
  mailtoLaunchCommand,
} from '../index.js'

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }
const EMAIL = 'dsh_radar@163.com'
const SAMPLE = 'mailto:dsh_radar@163.com?subject=feedback&body=hello'

// 1. The host builds the same CRLF mailto template with the recipient fixed.
{
  const href = buildFeedbackMailto('dsh-radar 用户反馈 v9.9.9', 'line1\nline2')
  check('mailto uses feedback address', href.startsWith(`mailto:${EMAIL}?subject=`))
  check('mailto encodes subject', href.includes(`subject=${encodeURIComponent('dsh-radar 用户反馈 v9.9.9')}`))
  check('mailto normalizes newlines', href.includes(`body=${encodeURIComponent('line1\r\nline2')}`))
  check('mailto defaults missing fields', buildFeedbackMailto(undefined, undefined).startsWith(`mailto:${EMAIL}?subject=&body=`))
}

// 2. Each supported platform gets a shell-free launcher command.
{
  const darwin = mailtoLaunchCommand('darwin', SAMPLE)
  check('macOS uses open', darwin?.command === 'open' && darwin.args.length === 1 && darwin.args[0] === SAMPLE)
  const win = mailtoLaunchCommand('win32', SAMPLE)
  check('Windows uses rundll32', win?.command === 'rundll32.exe' && win.args[0] === 'url.dll,FileProtocolHandler' && win.args[1] === SAMPLE)
  const linux = mailtoLaunchCommand('linux', SAMPLE)
  check('Linux uses xdg-open', linux?.command === 'xdg-open' && linux.args[0] === SAMPLE)
  check('freebsd uses xdg-open', mailtoLaunchCommand('freebsd', SAMPLE)?.command === 'xdg-open')
  check('unsupported platform has no launcher', mailtoLaunchCommand('aix', SAMPLE) === undefined)
  check('non-mailto target is rejected', mailtoLaunchCommand('darwin', 'https://example.com') === undefined)
  check('non-string target is rejected', mailtoLaunchCommand('darwin', null) === undefined)
}

// 3. launchMailto reports launch success/failure and never uses a shell.
{
  const calls = []
  const spawnImpl = (command, args, options) => {
    calls.push({ command, args, options })
    const child = new EventEmitter()
    queueMicrotask(() => child.emit('exit', 0, null))
    return child
  }
  const opened = await launchMailto(SAMPLE, { platform: 'darwin', spawnImpl })
  check('zero exit means launched', opened.ok === true)
  check('launcher called without a shell', calls.length === 1 && calls[0].command === 'open' && calls[0].args[0] === SAMPLE
    && calls[0].options.stdio === 'ignore' && calls[0].options.windowsHide === true && calls[0].options.shell === undefined)
}
{
  const spawnImpl = () => {
    const child = new EventEmitter()
    queueMicrotask(() => child.emit('exit', 1, null))
    return child
  }
  const failed = await launchMailto(SAMPLE, { platform: 'darwin', spawnImpl })
  check('nonzero exit means unavailable', failed.ok === false && failed.error === 'mail client unavailable')
}
{
  const spawnImpl = () => {
    const child = new EventEmitter()
    queueMicrotask(() => child.emit('error', Object.assign(new Error('missing'), { code: 'ENOENT' })))
    return child
  }
  const failed = await launchMailto(SAMPLE, { platform: 'win32', spawnImpl })
  check('spawn error means unavailable', failed.ok === false && failed.error === 'mail client unavailable')
}
{
  const failed = await launchMailto(SAMPLE, { platform: 'linux', spawnImpl() { throw new Error('boom') } })
  check('sync spawn throw means unavailable', failed.ok === false && failed.error === 'mail client unavailable')
}
{
  let called = false
  const failed = await launchMailto(SAMPLE, { platform: 'aix', spawnImpl() { called = true } })
  check('unsupported platform does not spawn', failed.ok === false && called === false)
}
{
  const spawned = await launchMailto(SAMPLE, { platform: 'linux', timeoutMs: 15, spawnImpl: () => new EventEmitter() })
  check('still-running launcher counts as started', spawned.ok === true)
}

// 4. Host route: authenticated POST, strict validation, fixed recipient, safe logs.
const registry = []
const warnings = []
const launches = []
let launchResult = { ok: true }
const ctx = {
  get(name) {
    if (name === 'webServer') return { register(route) { registry.push(route); return () => {} } }
    if (name === 'connection') return { requestRejection: () => undefined }
    return undefined
  },
  effect(fn) { fn(); return () => {} },
  logger: { warn(message) { warnings.push(String(message)) } },
}
apply(ctx, {
  launchMailto: async (mailto) => {
    launches.push(mailto)
    return launchResult
  },
})
const route = registry.find(item => item.path === '/plugins/dsh-radar/open-email')
check('open-email route registered', route !== undefined && route.kind === 'exact' && route.auth === 'required')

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
  launches.length = 0
  warnings.length = 0
  launchResult = { ok: true }
  const subject = 'dsh-radar 用户反馈 v9.9.9'
  const body = '反馈类型：\n[ ] Bug / 问题反馈\n[ ] 功能建议'
  const result = await invoke('POST', { subject, body, email: 'attacker@example.com', url: 'https://evil.example' })
  check('route success response', result.status === 200 && result.json.ok === true && result.headers['cache-control'] === 'no-store')
  check('route launches exactly once', launches.length === 1)
  check('route fixes recipient and ignores extra fields', launches[0].startsWith(`mailto:${EMAIL}?subject=`) && !launches[0].includes('attacker') && !launches[0].includes('evil.example'))
  const expected = buildFeedbackMailto(subject, body)
  check('route forwards exact mailto template', launches[0] === expected)
  check('route does not log feedback content', warnings.length === 0)
}
{
  launches.length = 0
  const wrongMethod = await invoke('GET')
  check('route only accepts POST', wrongMethod.status === 405 && launches.length === 0)
  const malformed = await invoke('POST', undefined, '{not json')
  check('route rejects malformed body', malformed.status === 400)
  const missingSubject = await invoke('POST', { body: 'hello' })
  check('route requires subject', missingSubject.status === 400)
  const missingBody = await invoke('POST', { subject: 'hello', body: '  \n ' })
  check('route requires body', missingBody.status === 400)
  const longSubject = await invoke('POST', { subject: 's'.repeat(201), body: 'hello' })
  check('route rejects oversized subject', longSubject.status === 400)
  const longBody = await invoke('POST', { subject: 'hello', body: 'b'.repeat(4001) })
  check('route rejects oversized body', longBody.status === 400)
  const hugeEncoded = await invoke('POST', { subject: 'hello', body: '汉'.repeat(4000) })
  check('route rejects oversized mailto URL', hugeEncoded.status === 400 && hugeEncoded.json.error === 'feedback is too long')
  const controlSubject = await invoke('POST', { subject: 'hello\nthere', body: 'hello' })
  check('route rejects control chars in subject', controlSubject.status === 400)
  const nulBody = await invoke('POST', { subject: 'hello', body: 'hello\u0000there' })
  check('route rejects NUL in body', nulBody.status === 400)
  check('invalid requests never launch mail app', launches.length === 0)
}
{
  launches.length = 0
  warnings.length = 0
  launchResult = { ok: false, error: 'mail client unavailable' }
  const failed = await invoke('POST', { subject: 'secret-subject-marker', body: 'secret-body-marker' })
  check('route maps launch failure to 502', failed.status === 502 && failed.json.error === 'mail client unavailable')
  check('failure log hides template and subject', warnings.some(line => line.includes('could not open the mail client'))
    && warnings.every(line => !line.includes('secret-subject-marker') && !line.includes('secret-body-marker') && !line.includes('mailto:')))
  launchResult = { ok: true }
}

console.log(JSON.stringify({ passes, total }))
if (passes !== total) process.exit(1)
