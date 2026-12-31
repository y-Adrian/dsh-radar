// Feedback channel: one click on the prominent footer link opens the mail
// client directly with a ready-to-fill template; the user chooses Bug or
// Feature idea inside the email. Bilingual, no session content, GitHub stays
// as a secondary route.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url).pathname, 'utf8'))
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
if (!raw.includes(ANCHOR)) {
  console.error('FAIL  feedback anchor not found; update the feedback test')
  process.exit(1)
}
const src = raw.replace(ANCHOR, `    globalThis.__feedbackInternals = { BoardPage, FEEDBACK_EMAIL, ISSUE_BASE, RADAR_VERSION, S, feedbackMailto, feedbackSubject, readFeedbackEnvironment, feedbackDiagnosticsText, buildFeedbackBody, feedbackCompose }
    globalThis.__feedbackDicts = DICTS
${ANCHOR}`)

let slots = []
let hookIndex = 0
let effects = []
const shim = {
  useState(init) {
    const i = hookIndex++
    if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init
    return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value }]
  },
  useRef(init) {
    const i = hookIndex++
    if (!(i in slots)) slots[i] = { current: init }
    return slots[i]
  },
  useEffect(fn) { effects.push(fn) },
  useMemo(fn) { hookIndex++; return fn() },
  useCallback(fn) { hookIndex++; return fn },
}

const store = new Map()
let loaded
globalThis.window = {
  __ModuleLoader__: { load(mod) { loaded = mod } },
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener() {},
  removeEventListener() {},
  requestAnimationFrame(fn) { fn(); return 0 },
  cancelAnimationFrame() {},
  localStorage: {
    getItem(key) { return store.has(key) ? store.get(key) : null },
    setItem(key, value) { store.set(key, String(value)) },
    removeItem(key) { store.delete(key) },
  },
}
const defineNavigator = value => Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true })
defineNavigator({ language: 'zh-CN', userAgent: 'TestBrowser/1.0', platform: 'MacIntel' })
globalThis.document = {
  hidden: false,
  title: 'DSH',
  addEventListener() {},
  removeEventListener() {},
  createElement() { return { style: {}, dataset: {}, value: '', setAttribute() {}, select() {}, appendChild() {}, remove() {} } },
  body: { children: [], appendChild() {}, removeChild() {} },
  head: { appendChild() {} },
}
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.setTimeout = () => 0
globalThis.clearTimeout = () => {}
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ sessions: [] }) })

;(0, eval)(src)
loaded.factory(name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  if (name === 'react-dom') throw new Error('react-dom is not available in this unit test')
  throw new Error('unexpected require ' + name)
}, {})

const internals = globalThis.__feedbackInternals
const dicts = globalThis.__feedbackDicts
const { BoardPage, FEEDBACK_EMAIL, ISSUE_BASE, RADAR_VERSION, S } = internals

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }
const tZh = key => (dicts.zh[key] !== undefined ? dicts.zh[key] : key)
const tEn = key => (dicts.en[key] !== undefined ? dicts.en[key] : key)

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
const findAll = tree => {
  const out = []
  walk(tree, node => { if (node !== null && typeof node === 'object' && node.props) out.push(node) })
  return out
}
const decodeMailto = href => {
  const subjectRaw = href.split('?subject=')[1].split('&body=')[0]
  const bodyRaw = href.split('&body=')[1]
  return { subject: decodeURIComponent(subjectRaw), body: decodeURIComponent(bodyRaw) }
}
const CJK = /[\u3400-\u9fff]/

// ----------------------------------------------------------------------
// Dictionaries: both languages complete, no Chinese leaking into English
// ----------------------------------------------------------------------
{
  const required = ['feedbackCta', 'feedbackSubject', 'feedbackTypePrompt', 'feedbackKindBug', 'feedbackKindIdea',
    'feedbackDescriptionLabel', 'feedbackDescriptionHint', 'feedbackStepsLabel', 'feedbackExpectedLabel',
    'feedbackContactLabel', 'feedbackDiagnostics', 'feedbackDiagPlugin', 'feedbackDiagDsh', 'feedbackDiagLocale',
    'feedbackDiagPlatform', 'feedbackDiagViewport', 'feedbackGithubHint', 'feedbackGithubBug', 'feedbackGithubIdea',
    'feedbackMailHint']
  const keysZh = Object.keys(dicts.zh).filter(key => key.startsWith('feedback'))
  const keysEn = Object.keys(dicts.en).filter(key => key.startsWith('feedback'))
  check('all required feedback keys exist in zh and en', required.every(key => typeof dicts.zh[key] === 'string' && dicts.zh[key].trim() !== '' && typeof dicts.en[key] === 'string' && dicts.en[key].trim() !== ''))
  check('feedback keys are in sync between zh and en', keysZh.length === keysEn.length && keysZh.every(key => keysEn.includes(key)))
  check('english feedback copy has no CJK', keysEn.every(key => !CJK.test(dicts.en[key])))
  check('zh CTA names email feedback', dicts.zh.feedbackCta.includes('邮件反馈'))
  check('en CTA names email feedback', dicts.en.feedbackCta.toLowerCase().includes('email') && dicts.en.feedbackCta.toLowerCase().includes('feedback'))
  check('zh subject is generic and versioned', dicts.zh.feedbackSubject.includes('用户反馈') && dicts.zh.feedbackSubject.includes('{version}') && !dicts.zh.feedbackSubject.includes('Bug') && !dicts.zh.feedbackSubject.includes('功能建议'))
  check('en subject is generic and versioned', dicts.en.feedbackSubject.toLowerCase().includes('feedback') && dicts.en.feedbackSubject.includes('{version}') && !dicts.en.feedbackSubject.toLowerCase().includes('bug') && !dicts.en.feedbackSubject.toLowerCase().includes('feature'))
}

// ----------------------------------------------------------------------
// Pure helpers and template
// ----------------------------------------------------------------------
check('feedback email constant', FEEDBACK_EMAIL === 'dsh_radar@163.com')
check('feedback version matches package', RADAR_VERSION === pkg.version)
check('github issue base retained', ISSUE_BASE === 'https://github.com/y-Adrian/dsh-radar/issues/new')

{
  const mailto = internals.feedbackMailto(`dsh-radar 用户反馈 v${pkg.version}`, 'line1\nline2', 'dsh_radar@163.com')
  check('mailto uses feedback address', mailto.startsWith('mailto:dsh_radar@163.com?'))
  check('mailto encodes subject', mailto.includes(`subject=${encodeURIComponent(`dsh-radar 用户反馈 v${pkg.version}`)}`))
  check('mailto normalizes newlines', mailto.includes(`body=${encodeURIComponent('line1\r\nline2')}`))
  check('mailto allows alternate address', internals.feedbackMailto('s', 'b', 'other@example.com').startsWith('mailto:other@example.com?'))
  check('mailto handles missing body and email', internals.feedbackMailto('s').startsWith('mailto:dsh_radar@163.com?subject=s&body='))
  check('mailto handles missing subject', internals.feedbackMailto(undefined, undefined).startsWith('mailto:dsh_radar@163.com?subject=&body='))
}

{
  const zh = internals.feedbackSubject(tZh, '9.9.9')
  const en = internals.feedbackSubject(tEn, '9.9.9')
  check('zh subject has version and no placeholder', zh.includes('9.9.9') && !zh.includes('{version}'))
  check('en subject has version and no placeholder', en.includes('9.9.9') && en.toLowerCase().includes('feedback') && !en.includes('{version}'))
  check('generic subject does not preselect a type', !zh.includes('Bug') && !zh.includes('功能建议') && !en.toLowerCase().includes('bug') && !en.toLowerCase().includes('feature'))
}

{
  globalThis.window.__DSH_BOOT__ = { version: '0.4.0-rc.1' }
  defineNavigator({ language: 'zh-CN', userAgent: 'TestBrowser/1.0', platform: 'MacIntel' })
  const env = internals.readFeedbackEnvironment()
  check('environment reads DSH version', env.dshVersion === '0.4.0-rc.1')
  check('environment reads language and viewport', env.language === 'zh-CN' && env.viewport === '1280\u00d7800')
  check('environment reads platform info', env.platform.includes('TestBrowser/1.0') && env.platform.includes('MacIntel'))
  delete globalThis.window.__DSH_BOOT__
  check('missing DSH version is blank', internals.readFeedbackEnvironment().dshVersion === '')
  const diagnostics = internals.feedbackDiagnosticsText(tZh, env)
  check('diagnostics has plugin version', diagnostics.includes(`v${pkg.version}`))
  check('diagnostics has DSH version', diagnostics.includes('0.4.0-rc.1'))
  check('diagnostics labels in zh', diagnostics.includes('插件版本') && diagnostics.includes('DSH 版本') && diagnostics.includes('浏览器 / 系统'))
  const diagnosticsEn = internals.feedbackDiagnosticsText(tEn, { dshVersion: '', language: '', platform: '', viewport: '' })
  check('diagnostics omits missing fields', diagnosticsEn.split('\n').length === 1 && diagnosticsEn.includes('Plugin version'))
}

{
  const env = { dshVersion: '0.4.0-rc.1', language: 'zh-CN', platform: 'TestBrowser/1.0 (MacIntel)', viewport: '1280\u00d7800' }
  const zh = internals.feedbackCompose(tZh, env)
  const en = internals.feedbackCompose(tEn, env)
  check('compose returns mailto and parts', zh.href.startsWith('mailto:dsh_radar@163.com?') && zh.subject === zh.subject && typeof zh.body === 'string')
  check('compose mailto decodes to subject and CRLF body', (() => {
    const decoded = decodeMailto(zh.href)
    return decoded.subject === zh.subject && decoded.body === zh.body.replace(/\n/g, '\r\n')
  })())
  check('zh template lets user choose both types', zh.body.includes('反馈类型（请二选一') && zh.body.includes('[ ] Bug / 问题反馈') && zh.body.includes('[ ] 功能建议'))
  check('zh template does not preselect either type', zh.body.indexOf('[x]') === -1 && zh.body.indexOf('[✓]') === -1)
  check('zh template has fill-in sections', zh.body.includes('反馈内容:') && zh.body.includes('复现步骤') && zh.body.includes('期望结果') && zh.body.includes('联系方式'))
  check('zh template includes diagnostics by default', zh.body.includes('运行信息（自动生成，可删除）') && zh.body.includes(`插件版本: v${pkg.version}`) && zh.body.includes('DSH 版本: 0.4.0-rc.1') && zh.body.includes('TestBrowser/1.0'))
  check('zh subject is generic and contains version', zh.subject.includes(`v${pkg.version}`) && zh.subject.includes('用户反馈') && !zh.subject.includes('Bug') && !zh.subject.includes('功能建议'))
  check('en template lets user choose both types', en.body.startsWith('Feedback type (choose one') && en.body.includes('[ ] Bug report') && en.body.includes('[ ] Feature idea'))
  check('en template does not preselect either type', en.body.indexOf('[x]') === -1 && en.body.indexOf('[✓]') === -1)
  check('en template has fill-in sections', en.body.includes('Details:') && en.body.includes('Steps to reproduce') && en.body.includes('Expected behaviour') && en.body.includes('Contact (optional):'))
  check('en template includes diagnostics by default', en.body.includes('Runtime info (generated automatically, safe to delete)') && en.body.includes(`Plugin version: v${pkg.version}`) && en.body.includes('DSH version: 0.4.0-rc.1'))
  check('en subject is generic and contains version', en.subject.includes(`v${pkg.version}`) && en.subject.toLowerCase().includes('feedback') && !en.subject.toLowerCase().includes('bug') && !en.subject.toLowerCase().includes('feature'))
  check('english template has no CJK', !CJK.test(en.body) && !CJK.test(en.subject))
  check('both templates carry no session payload keys', !/sessionId|sessionKey|tokens|secret|webhookUrl/i.test(zh.body) && !/sessionId|sessionKey|tokens|secret|webhookUrl/i.test(en.body))
  check('mailto stays within common length limits', zh.href.length < 2200 && en.href.length < 2200)
  const emptyDiag = internals.buildFeedbackBody({ t: tEn, diagnostics: '' })
  check('empty diagnostics is safe', typeof emptyDiag === 'string' && !emptyDiag.includes('undefined') && emptyDiag.includes('[ ] Bug report'))
}

// ----------------------------------------------------------------------
// Board footer: prominent direct mailto link, no dialog, GitHub secondary
// ----------------------------------------------------------------------
{
  const sessions = { phase: 'ready', ids: ['A'], byId: { A: { displayTitle: 'alpha-task', cwd: '/w', updatedAt: 1000, blank: false } } }
  const statuses = new Map([['A', { running: false }]])
  const renderBoard = (t) => {
    slots = []; hookIndex = 0; effects = []
    return BoardPage({
      t,
      useSessions: sel => sel(sessions),
      useSessionStatus: sel => sel(statuses),
      openSession: () => {},
      sessionId: 'A',
    })
  }

  globalThis.window.__DSH_BOOT__ = { version: '0.4.0-rc.1' }
  defineNavigator({ language: 'zh-CN', userAgent: 'TestBrowser/1.0', platform: 'MacIntel' })
  const zhTree = renderBoard(tZh)
  const zhNodes = findAll(zhTree)
  const zhLinks = zhNodes.filter(node => node.type === 'a')
  const zhCta = zhLinks.filter(node => node.props['data-feedback-cta'] === 'true')
  check('board renders exactly one direct mailto CTA', zhCta.length === 1 && zhLinks.filter(node => String(node.props.href || '').startsWith('mailto:')).length === 1)
  const zhAnchor = zhCta[0]
  check('CTA href is a complete mailto template', zhAnchor !== undefined && zhAnchor.props.href.startsWith('mailto:dsh_radar@163.com?subject=') && zhAnchor.props.href.includes('&body='))
  check('CTA is a native anchor with no JS dialog handler', zhAnchor !== undefined && zhAnchor.type === 'a' && zhAnchor.props.onClick === undefined)
  const zhLabel = textOf(zhAnchor)
  check('CTA shows the email feedback label and address', zhLabel.includes('邮件反馈') && zhLabel.includes('dsh_radar@163.com'))
  check('CTA tooltip explains direct mail template', String(zhAnchor.props.title || '').includes('直接打开系统默认邮件客户端') && String(zhAnchor.props.title || '').includes('Bug 或功能建议'))
  check('CTA is visually enlarged pill button', S.feedbackCta.display === 'inline-flex' && S.feedbackCta.padding === '9px 16px' && S.feedbackCta.fontSize === '13px' && S.feedbackCta.fontWeight === 600 && S.feedbackCta.borderRadius === '999px' && S.feedbackCta.background.includes('state-business-primary'))
  const zhComposed = decodeMailto(zhAnchor.props.href)
  check('board CTA template has both type choices and version', zhComposed.body.includes('[ ] Bug / 问题反馈') && zhComposed.body.includes('[ ] 功能建议') && zhComposed.subject.includes(`v${RADAR_VERSION}`))
  check('no feedback dialog or old footer buttons remain', zhNodes.every(node => node.props['data-feedback-dialog'] !== 'true' && node.props.role !== 'dialog') && zhNodes.every(node => !(node.type === 'button' && (textOf(node) === '报告 Bug' || textOf(node) === '功能建议'))))
  const zhGithub = zhLinks.filter(node => String(node.props.href || '').includes('github.com/y-Adrian/dsh-radar/issues/new'))
  check('GitHub forms remain as secondary footer links', zhGithub.length === 2 && zhGithub.some(node => node.props.href.includes('bug_report.yml')) && zhGithub.some(node => node.props.href.includes('feature_request.yml')) && zhGithub.every(node => node.props.target === '_blank'))
  check('footer still renders version', findAll(zhTree).some(node => typeof node.props.children === 'string' && node.props.children === `v${RADAR_VERSION}`))

  defineNavigator({ language: 'en-US', userAgent: 'TestBrowser/1.0', platform: 'MacIntel' })
  const enTree = renderBoard(tEn)
  const enNodes = findAll(enTree)
  const enCta = enNodes.find(node => node.type === 'a' && node.props['data-feedback-cta'] === 'true')
  check('English board has exactly one CTA', enNodes.filter(node => node.type === 'a' && String(node.props.href || '').startsWith('mailto:')).length === 1)
  const enLabel = textOf(enCta)
  check('English CTA shows email feedback and address', enLabel.includes('Email feedback') && enLabel.includes('dsh_radar@163.com') && !CJK.test(enLabel))
  const enComposed = decodeMailto(enCta.props.href)
  check('English board CTA body offers both type choices', enComposed.body.includes('[ ] Bug report') && enComposed.body.includes('[ ] Feature idea') && enComposed.body.includes('Feedback type (choose one'))
  check('English board CTA subject is generic', enComposed.subject.toLowerCase().includes('feedback') && enComposed.subject.includes(`v${RADAR_VERSION}`) && !enComposed.subject.toLowerCase().includes('bug') && !enComposed.subject.toLowerCase().includes('feature'))
  check('English CTA tooltip has no CJK', enCta.props.title && !CJK.test(enCta.props.title))
  check('English CTA body has no CJK', !CJK.test(enComposed.body) && !CJK.test(enComposed.subject))
  const enGithub = enNodes.filter(node => node.type === 'a' && String(node.props.href || '').includes('github.com/y-Adrian/dsh-radar/issues/new'))
  check('English footer keeps GitHub links', enGithub.length === 2)
}

console.log(JSON.stringify({ passes, total }))
if (passes !== total) process.exit(1)
