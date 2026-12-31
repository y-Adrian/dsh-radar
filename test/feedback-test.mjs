// Feedback channel: email-first, fully bilingual, with an in-plugin dialog
// that never auto-sends, never touches session content, and keeps GitHub as
// a secondary route.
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
const src = raw.replace(ANCHOR, `    globalThis.__feedbackInternals = { BoardPage, FeedbackDialog, FEEDBACK_EMAIL, ISSUE_BASE, RADAR_VERSION, S, feedbackMailto, feedbackSubjectFor, readFeedbackEnvironment, feedbackDiagnosticsText, buildFeedbackBody, copyFeedbackText }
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
const listeners = {}
const copiedToClipboard = []
let clipboard = { writeText: async text => { copiedToClipboard.push(text) } }
const defineNavigator = value => Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true })
defineNavigator({ language: 'zh-CN', userAgent: 'TestBrowser/1.0', platform: 'MacIntel', clipboard })

let loaded
globalThis.window = {
  __ModuleLoader__: { load(mod) { loaded = mod } },
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn) },
  removeEventListener(name, fn) { if (listeners[name]) listeners[name] = listeners[name].filter(item => item !== fn) },
  requestAnimationFrame(fn) { fn(); return 0 },
  cancelAnimationFrame() {},
  localStorage: {
    getItem(key) { return store.has(key) ? store.get(key) : null },
    setItem(key, value) { store.set(key, String(value)) },
    removeItem(key) { store.delete(key) },
  },
}
const execCommands = []
globalThis.document = {
  hidden: false,
  title: 'DSH',
  addEventListener() {},
  removeEventListener() {},
  createElement() {
    return {
      style: {},
      dataset: {},
      value: '',
      setAttribute() {},
      select() {},
      appendChild() {},
      remove() {},
    }
  },
  execCommand(command) {
    execCommands.push(command)
    return true
  },
  body: {
    children: [],
    appendChild(node) { this.children.push(node) },
    removeChild(node) { this.children = this.children.filter(item => item !== node) },
  },
  head: { appendChild() {} },
}
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.setTimeout = () => 0
globalThis.clearTimeout = () => {}
let fetchCalls = []
globalThis.fetch = async (url, options) => {
  fetchCalls.push({ url, options })
  return { ok: true, status: 200, json: async () => ({ ok: true }) }
}

;(0, eval)(src)
loaded.factory(name => {
  if (name === 'react') return { ...React, ...shim }
  if (name === 'react/jsx-runtime') return jsxRuntime
  if (name === 'react-dom') throw new Error('react-dom is not available in this unit test')
  throw new Error('unexpected require ' + name)
}, {})

const internals = globalThis.__feedbackInternals
const dicts = globalThis.__feedbackDicts
const { BoardPage, FeedbackDialog, FEEDBACK_EMAIL, ISSUE_BASE, RADAR_VERSION, S } = internals

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }

// Switching kinds must not leave a stale `borderColor` override: the active
// style has to replace the base `border` shorthand with another shorthand,
// otherwise React resets `borderColor` to the browser default black.
check('feedback kind base border is set', typeof S.feedbackKind.border === 'string' && S.feedbackKind.border.includes('1px solid'))
check('feedback kind active overrides the border shorthand', typeof S.feedbackKindActive.border === 'string' && S.feedbackKindActive.border.includes('#4150B8') && S.feedbackKindActive.borderColor === undefined)
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
  await new Promise(resolve => setImmediate(resolve))
  for (let i = 0; i < 4; i++) await Promise.resolve()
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
const buttonWithText = (tree, text) => findNode(tree, node => node.type === 'button' && node.props.disabled !== true && textOf(node).includes(text))
const tZh = key => (dicts.zh[key] !== undefined ? dicts.zh[key] : key)
const tEn = key => (dicts.en[key] !== undefined ? dicts.en[key] : key)

const renderDialog = (props, reset = true) => {
  if (reset) { slots = []; hookIndex = 0; effects = [] }
  hookIndex = 0
  effects = []
  return { tree: FeedbackDialog(props), effects: effects.slice() }
}

// ----------------------------------------------------------------------
// Pure helpers and dictionaries
// ----------------------------------------------------------------------
check('feedback email constant', FEEDBACK_EMAIL === 'dsh_radar@163.com')
check('feedback version matches package', RADAR_VERSION === pkg.version)
check('github issue base retained', ISSUE_BASE === 'https://github.com/y-Adrian/dsh-radar/issues/new')

{
  const mailto = internals.feedbackMailto(`dsh-radar 问题反馈 v${pkg.version}`, 'line1\nline2', 'dsh_radar@163.com')
  check('mailto uses feedback address', mailto.startsWith('mailto:dsh_radar@163.com?'))
  check('mailto encodes subject', mailto.includes(`subject=${encodeURIComponent(`dsh-radar 问题反馈 v${pkg.version}`)}`))
  check('mailto normalizes newlines', mailto.includes(`body=${encodeURIComponent('line1\r\nline2')}`))
  check('mailto allows alternate address', internals.feedbackMailto('s', 'b', 'other@example.com').startsWith('mailto:other@example.com?'))
  check('mailto handles missing body and email', internals.feedbackMailto('s').startsWith('mailto:dsh_radar@163.com?subject=s&body='))
  check('mailto handles missing subject', internals.feedbackMailto(undefined, undefined).startsWith('mailto:dsh_radar@163.com?subject=&body='))
}

{
  const zhBug = internals.feedbackSubjectFor('bug', tZh, '9.9.9')
  const zhIdea = internals.feedbackSubjectFor('idea', tZh, '9.9.9')
  const enBug = internals.feedbackSubjectFor('bug', tEn, '9.9.9')
  const enIdea = internals.feedbackSubjectFor('idea', tEn, '9.9.9')
  check('zh bug subject has version', zhBug.includes('9.9.9') && zhBug !== zhIdea && !zhBug.includes('{version}'))
  check('en bug subject has version', enBug.includes('9.9.9') && enBug.includes('bug') && !enBug.includes('{version}'))
  check('idea subject differs in both languages', zhIdea.includes('9.9.9') && enIdea.includes('9.9.9') && enIdea.toLowerCase().includes('idea'))
}

{
  const required = ['feedbackTitle', 'feedbackIntro', 'feedbackKindBug', 'feedbackKindIdea', 'feedbackDescriptionLabel',
    'feedbackPlaceholderBug', 'feedbackPlaceholderIdea', 'feedbackContactLabel', 'feedbackContactField',
    'feedbackContactPlaceholder', 'feedbackDiagnostics', 'feedbackDiagnosticsHint', 'feedbackDiagPlugin',
    'feedbackDiagDsh', 'feedbackDiagLocale', 'feedbackDiagPlatform', 'feedbackDiagViewport', 'feedbackCopy',
    'feedbackCopied', 'feedbackCopyFailed', 'feedbackCopyEmail', 'feedbackEmailCopied', 'feedbackSendEmail',
    'feedbackEmailLabel', 'feedbackSubjectBug', 'feedbackSubjectIdea', 'feedbackGithubHint', 'feedbackGithubBug',
    'feedbackGithubIdea', 'feedbackClose', 'feedbackEmptyHint', 'feedbackMailHint']
  check('all feedback keys exist non-empty in zh', required.every(key => typeof dicts.zh[key] === 'string' && dicts.zh[key].trim() !== ''))
  check('all feedback keys exist non-empty in en', required.every(key => typeof dicts.en[key] === 'string' && dicts.en[key].trim() !== ''))
  check('english feedback copy has no CJK', !Object.keys(dicts.en).filter(key => key.startsWith('feedback')).some(key => /[\u3400-\u9fff]/.test(dicts.en[key])))
  check('zh names the email channel', dicts.zh.feedbackEmailLabel.includes('邮箱') && dicts.zh.feedbackTitle.includes('反馈'))
  check('en names the email channel', dicts.en.feedbackEmailLabel.toLowerCase().includes('email') && dicts.en.feedbackTitle.toLowerCase().includes('feedback'))
  check('contact field values used in body are localized', dicts.zh.feedbackContactField === '联系方式' && dicts.en.feedbackContactField === 'Contact')
}

{
  globalThis.window.__DSH_BOOT__ = { version: '0.4.0-rc.1' }
  defineNavigator({ language: 'zh-CN', userAgent: 'TestBrowser/1.0', platform: 'MacIntel', clipboard })
  const env = internals.readFeedbackEnvironment()
  check('environment reads DSH version', env.dshVersion === '0.4.0-rc.1')
  check('environment reads language and viewport', env.language === 'zh-CN' && env.viewport === '1280\u00d7800')
  check('environment reads platform info', env.platform.includes('TestBrowser/1.0') && env.platform.includes('MacIntel'))
  delete globalThis.window.__DSH_BOOT__
  const noBoot = internals.readFeedbackEnvironment()
  check('missing DSH version is blank', noBoot.dshVersion === '')
  const diagnostics = internals.feedbackDiagnosticsText(tZh, env)
  check('diagnostics has plugin version', diagnostics.includes(`v${pkg.version}`))
  check('diagnostics has DSH version', diagnostics.includes('0.4.0-rc.1'))
  check('diagnostics labels in zh', diagnostics.includes('插件版本') && diagnostics.includes('DSH 版本') && diagnostics.includes('浏览器 / 系统'))
  const diagnosticsEn = internals.feedbackDiagnosticsText(tEn, { dshVersion: '', language: '', platform: '', viewport: '' })
  check('diagnostics omits missing fields', diagnosticsEn.split('\n').length === 1 && diagnosticsEn.includes('Plugin version'))
}

{
  const diagnostics = `Plugin version: v${pkg.version}\nDSH version: 0.4.0-rc.1`
  const body = internals.buildFeedbackBody({
    kind: 'bug', message: '  narrow sidebar clips the menu  ', contact: ' wx:radar-user ',
    includeDiagnostics: true, diagnostics, t: tEn,
  })
  check('body has bug label and trimmed message', body.startsWith('[Bug report]\n\nnarrow sidebar clips the menu'))
  check('body includes contact', body.includes('Contact: wx:radar-user'))
  check('body includes diagnostics block', body.includes('--- Include diagnostics ---') && body.includes(`Plugin version: v${pkg.version}`))
  check('body has no session payload keys', !/sessionId|sessionKey|tokens|secret|webhookUrl/i.test(body))
  const idea = internals.buildFeedbackBody({ kind: 'idea', message: 'add export', contact: '', includeDiagnostics: false, diagnostics, t: tZh })
  check('idea body uses zh label', idea.startsWith('[功能建议]\n\nadd export'))
  check('empty contact is omitted', !idea.includes('联系方式'))
  check('diagnostics can be turned off', !idea.includes('插件版本') && !idea.includes(`v${pkg.version}`))
  const empty = internals.buildFeedbackBody({ kind: 'other', message: '', t: tEn })
  check('unknown kind falls back to bug and empty message is safe', empty === '[Bug report]' || empty === '[Bug report]\n\n--- Include diagnostics ---')
}

// ----------------------------------------------------------------------
// Copy helper: clipboard API and legacy fallback
// ----------------------------------------------------------------------
{
  copiedToClipboard.length = 0
  defineNavigator({ clipboard: { writeText: async text => { copiedToClipboard.push(text) } } })
  check('clipboard write resolves true', (await internals.copyFeedbackText('feedback body')) === true && copiedToClipboard[0] === 'feedback body')
  defineNavigator({ clipboard: { writeText: async () => { throw new Error('denied') } } })
  execCommands.length = 0
  globalThis.document.body.children = []
  const fallback = await internals.copyFeedbackText('fallback body')
  check('legacy execCommand fallback succeeds', fallback === true && execCommands[0] === 'copy' && globalThis.document.body.children.length === 0)
  defineNavigator({})
  globalThis.document.execCommand = () => false
  check('copy failure returns false', (await internals.copyFeedbackText('nope')) === false)
  globalThis.document.execCommand = () => true
}

// ----------------------------------------------------------------------
// Dialog rendering in Chinese: bug report flow, disabled state, diagnostics
// ----------------------------------------------------------------------
{
  defineNavigator({ language: 'zh-CN', userAgent: 'TestBrowser/1.0', platform: 'MacIntel', clipboard })
  globalThis.window.__DSH_BOOT__ = { version: '0.4.0-rc.1' }
  let closed = 0
  const kindChanges = []
  const props = { t: tZh, kind: 'bug', onKind: kind => kindChanges.push(kind), onClose: () => { closed += 1 } }
  let render = renderDialog(props)
  let tree = render.tree
  let flat = allText(tree)
  check('dialog role and modal label', tree.props.children.props.role === 'dialog' && tree.props.children.props['aria-modal'] === 'true')
  check('zh dialog renders email first', flat.includes('反馈与建议') && flat.includes('dsh_radar@163.com'))
  check('zh dialog explains both channels', flat.includes('邮箱') && flat.includes('GitHub'))
  check('zh kind tabs present and bug selected', flat.includes('问题反馈') && flat.includes('功能建议') && tree.props.children.props['data-feedback-kind'] === 'bug')
  let textarea = findNode(tree, node => node.type === 'textarea')
  let contactInput = findNode(tree, node => node.type === 'input' && node.props.type === 'text')
  check('zh textarea placeholder is bug-specific', textarea.props.placeholder === '请描述遇到的问题、复现步骤和期望结果…')
  check('zh contact field is optional', flat.includes('联系方式（可选）') && contactInput.props.placeholder === '邮箱 / 微信 / QQ，方便回复你')
  check('zh diagnostics preview shows version', flat.includes(`v${pkg.version}`) && flat.includes('0.4.0-rc.1') && flat.includes('插件版本'))
  check('zh diagnostics privacy hint present', flat.includes('不会读取或上传任何会话内容'))
  check('primary send disabled before typing', findNode(tree, node => node.props['aria-disabled'] === 'true') !== undefined)
  check('no mailto body before typing', findNode(tree, node => node.type === 'a' && String(node.props.href || '').includes('?subject=')) === undefined)
  const copyButtonBefore = buttonWithText(tree, '复制反馈内容')
  check('copy button disabled before typing', copyButtonBefore === undefined)
  const copyEmailButton = buttonWithText(tree, '复制邮箱')
  check('copy email button available immediately', copyEmailButton !== undefined)
  copiedToClipboard.length = 0
  copyEmailButton.props.onClick()
  await flush()
  tree = renderDialog(props, false).tree
  check('copy email writes address', copiedToClipboard[0] === 'dsh_radar@163.com')
  check('copy email status shown', allText(tree).includes('已复制邮箱'))
  const emailAnchor = findNode(tree, node => node.type === 'a' && node.props.href === 'mailto:dsh_radar@163.com')
  check('email row has mailto anchor', emailAnchor !== undefined && textOf(emailAnchor) === 'dsh_radar@163.com')
  const ghBug = findNode(tree, node => node.type === 'a' && String(node.props.href || '').includes('template=bug_report.yml'))
  const ghIdea = findNode(tree, node => node.type === 'a' && String(node.props.href || '').includes('template=feature_request.yml'))
  check('github forms stay secondary links', ghBug !== undefined && ghIdea !== undefined && ghBug.props.href.includes(`version=${pkg.version}`))

  textarea = findNode(tree, node => node.type === 'textarea')
  textarea.props.onChange({ target: { value: '菜单在窄侧栏里被裁掉了' } })
  tree = renderDialog(props, false).tree
  check('typing enables primary mailto', findNode(tree, node => node.type === 'a' && String(node.props.href || '').startsWith('mailto:dsh_radar@163.com?subject=')) !== undefined)
  const mailAnchor = findNode(tree, node => node.type === 'a' && String(node.props.href || '').includes('?subject='))
  const href = mailAnchor.props.href
  const decodedBody = decodeURIComponent(href.split('&body=')[1])
  check('zh mailto subject identifies bug and version', decodeURIComponent(href.split('subject=')[1].split('&body=')[0]).includes(`v${pkg.version}`))
  check('zh mailto body carries message and diagnostics', decodedBody.includes('菜单在窄侧栏里被裁掉了') && decodedBody.includes('插件版本') && decodedBody.includes('0.4.0-rc.1'))
  check('zh send button visible once message present', findNode(tree, node => node.type === 'a' && textOf(node) === '用邮件发送') !== undefined)
  check('copy button enabled once message present', buttonWithText(tree, '复制反馈内容') !== undefined)

  contactInput = findNode(tree, node => node.type === 'input' && node.props.type === 'text')
  contactInput.props.onChange({ target: { value: 'wx:radar-user' } })
  tree = renderDialog(props, false).tree
  let typedHref = findNode(tree, node => node.type === 'a' && String(node.props.href || '').includes('?subject=')).props.href
  check('mailto body includes optional contact', decodeURIComponent(typedHref.split('&body=')[1]).includes('联系方式: wx:radar-user'))
  const checkbox = findNode(tree, node => node.type === 'input' && node.props.type === 'checkbox')
  check('diagnostics included by default', checkbox.props.checked === true)
  checkbox.props.onChange({ target: { checked: false } })
  tree = renderDialog(props, false).tree
  typedHref = findNode(tree, node => node.type === 'a' && String(node.props.href || '').includes('?subject=')).props.href
  check('diagnostics checkbox removes diagnostics from mailto', !decodeURIComponent(typedHref.split('&body=')[1]).includes('插件版本'))
  check('diagnostics preview hidden when unchecked', !allText(tree).includes('插件版本: v'))
  checkbox.props.onChange({ target: { checked: true } })
  tree = renderDialog(props, false).tree
  copiedToClipboard.length = 0
  buttonWithText(tree, '复制反馈内容').props.onClick()
  await flush()
  tree = renderDialog(props, false).tree
  check('copy body writes message and diagnostics', copiedToClipboard.length === 1 && copiedToClipboard[0].includes('菜单在窄侧栏里被裁掉了') && copiedToClipboard[0].includes('插件版本'))
  check('copy body status shown', allText(tree).includes('已复制，可粘贴到邮件中'))

  buttonWithText(tree, '功能建议').props.onClick()
  check('kind switch notifies parent', kindChanges[0] === 'idea')
  props.kind = 'idea'
  tree = renderDialog(props, false).tree
  check('idea tab switches placeholder', tree.props.children.props['data-feedback-kind'] === 'idea' && findNode(tree, node => node.type === 'textarea').props.placeholder.includes('请描述希望增加或改进的功能'))
  check('idea switching does not send anything', fetchCalls.length === 0)

  const closeButton = findNode(tree, node => node.type === 'button' && node.props['aria-label'] === '关闭反馈')
  check('close button present', closeButton !== undefined)
  closeButton.props.onClick()
  check('close button calls onClose', closed === 1)

  // Escape closes the dialog via its window listener.
  render = renderDialog({ ...props, kind: 'bug' })
  const escapeCleanups = []
  for (const fn of render.effects) {
    const cleanup = fn()
    if (typeof cleanup === 'function') escapeCleanups.push(cleanup)
  }
  const escapeListeners = (listeners.keydown || []).slice()
  check('dialog registers escape listener', escapeListeners.length === 1)
  let stopped = false
  escapeListeners[0]({ key: 'Escape', stopPropagation() { stopped = true } })
  check('escape closes and stops propagation', closed === 2 && stopped === true)
  for (const cleanup of escapeCleanups) cleanup()
  check('dialog unregisters escape listener on cleanup', (listeners.keydown || []).length === 0)
  delete globalThis.window.__DSH_BOOT__
}

// ----------------------------------------------------------------------
// Dialog rendering in English: feature idea flow, no CJK leaks
// ----------------------------------------------------------------------
{
  defineNavigator({ language: 'en-US', userAgent: 'TestBrowser/1.0', platform: 'MacIntel', clipboard })
  let closed = 0
  const props = { t: tEn, kind: 'idea', onKind: () => {}, onClose: () => { closed += 1 } }
  let tree = renderDialog(props).tree
  let flat = allText(tree)
  check('en dialog renders title and email', flat.includes('Feedback & suggestions') && flat.includes('dsh_radar@163.com'))
  check('en dialog kind tabs and selected idea', flat.includes('Bug report') && flat.includes('Feature idea') && tree.props.children.props['data-feedback-kind'] === 'idea')
  check('en placeholder is idea-specific', findNode(tree, node => node.type === 'textarea').props.placeholder.includes('What would you like to add or improve'))
  check('en contact and diagnostics copy', flat.includes('Contact (optional)') && flat.includes('Include diagnostics') && flat.includes('No session content is ever read or uploaded'))
  check('en GitHub secondary links localized', flat.includes('GitHub bug form') && flat.includes('GitHub idea form'))
  check('en dialog contains no CJK', !/[\u3400-\u9fff]/.test(flat))
  check('en dialog contains no raw keys', !/feedback[A-Z]/.test(flat))
  const textarea = findNode(tree, node => node.type === 'textarea')
  textarea.props.onChange({ target: { value: 'Please add a weekly summary.' } })
  tree = renderDialog(props, false).tree
  const mailAnchor = findNode(tree, node => node.type === 'a' && String(node.props.href || '').includes('?subject='))
  check('en mailto subject and body', mailAnchor !== undefined && decodeURIComponent(mailAnchor.props.href.split('subject=')[1].split('&body=')[0]).includes('feature idea') && decodeURIComponent(mailAnchor.props.href.split('&body=')[1]).includes('Please add a weekly summary.'))
  buttonWithText(tree, 'Copy feedback').props.onClick()
  await flush()
  tree = renderDialog(props, false).tree
  check('en copy status localized', allText(tree).includes('Copied — paste it into your email'))
  findNode(tree, node => node.type === 'button' && node.props['aria-label'] === 'Close feedback').props.onClick()
  check('en close button calls onClose', closed === 1)
  check('english flow stays local', fetchCalls.length === 0)
}

// ----------------------------------------------------------------------
// Board footer wiring: direct email, dialog triggers, escape/close state.
// ----------------------------------------------------------------------
{
  {
    const board = BoardPage
    slots = []
    hookIndex = 0
    store.clear()
    fetchCalls = []
    defineNavigator({ language: 'zh-CN', userAgent: 'TestBrowser/1.0', platform: 'MacIntel', clipboard })
    const sessions = {
      phase: 'ready',
      ids: ['A'],
      byId: { A: { displayTitle: 'alpha-task', cwd: '/w', updatedAt: 1000, blank: false } },
    }
    const statuses = new Map([['A', { running: false }]])
    const boardProps = {
      t: tZh,
      useSessions: sel => sel(sessions),
      useSessionStatus: sel => sel(statuses),
      openSession: () => {},
      sessionId: 'A',
    }
    const renderBoard = () => {
      hookIndex = 0
      effects = []
      return board(boardProps)
    }
    const walkHost = (node, visit) => {
      if (node === null || node === undefined || typeof node === 'boolean') return
      if (typeof node === 'string' || typeof node === 'number') { visit({ text: String(node) }); return }
      if (Array.isArray(node)) { node.forEach(child => walkHost(child, visit)); return }
      if (typeof node.type === 'function') { visit(node); return }
      visit(node)
      if (node.props && node.props.children !== undefined) walkHost(node.props.children, visit)
    }
    const findHost = (tree, predicate) => {
      let found
      walkHost(tree, node => { if (found === undefined && node !== null && typeof node === 'object' && node.props && predicate(node)) found = node })
      return found
    }
    let tree = renderBoard()
    const mailLink = findHost(tree, node => node.type === 'a' && node.props.href === 'mailto:dsh_radar@163.com')
    check('board footer exposes feedback email', mailLink !== undefined && textOf(mailLink) === 'dsh_radar@163.com')
    const bugTrigger = findHost(tree, node => node.type === 'button' && textOf(node) === '报告 Bug')
    const ideaTrigger = findHost(tree, node => node.type === 'button' && textOf(node) === '功能建议')
    check('board footer has both dialog triggers', bugTrigger !== undefined && ideaTrigger !== undefined)
    check('no old issue anchors in footer', findHost(tree, node => node.type === 'a' && String(node.props.href || '').includes('template=bug_report.yml')) === undefined)
    check('dialog hidden initially', findHost(tree, node => node.type === FeedbackDialog) === undefined)
    bugTrigger.props.onClick()
    tree = renderBoard()
    let dialogElement = findHost(tree, node => node.type === FeedbackDialog)
    check('clicking bug opens feedback dialog as bug', dialogElement !== undefined && dialogElement.props.kind === 'bug' && dialogElement.props.t === tZh)
    dialogElement.props.onClose()
    tree = renderBoard()
    check('closing dialog removes it', findHost(tree, node => node.type === FeedbackDialog) === undefined)
    findHost(tree, node => node.type === 'button' && textOf(node) === '功能建议').props.onClick()
    tree = renderBoard()
    dialogElement = findHost(tree, node => node.type === FeedbackDialog)
    check('clicking idea opens feedback dialog as idea', dialogElement !== undefined && dialogElement.props.kind === 'idea')
    dialogElement.props.onKind('bug')
    tree = renderBoard()
    dialogElement = findHost(tree, node => node.type === FeedbackDialog)
    check('dialog kind change flows through board state', dialogElement !== undefined && dialogElement.props.kind === 'bug')
  }
}

console.log(JSON.stringify({ passes, total }))
if (passes !== total) process.exit(1)
