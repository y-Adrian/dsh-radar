#!/usr/bin/env node
// Keeps docs/index.html in step with the release it describes.
// Every release is expected to update the bilingual page, its screenshots and
// the "What's new" list; CI runs this so a forgotten page update fails loudly.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const errors = []
const ok = (cond, message) => { if (!cond) errors.push(message) }

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const version = pkg.version
const html = fs.readFileSync(path.join(root, 'docs/index.html'), 'utf8')
const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')

// 1. CHANGELOG and package.json agree, and the page names the current version.
const versions = [...changelog.matchAll(/^##\s+([0-9]+\.[0-9]+\.[0-9]+[^\s]*)/gm)].map(m => m[1])
ok(versions.length > 0, 'CHANGELOG.md has no version headings')
ok(versions[0] === version, `CHANGELOG top version ${versions[0]} != package.json ${version}`)
ok(html.includes('v' + version), `docs/index.html does not mention the current version v${version}`)
for (const m of html.matchAll(/dsh-radar-board@([0-9]+\.[0-9]+\.[0-9]+)/g)) ok(m[1] === version, `docs/index.html pins dsh-radar-board@${m[1]} but current version is ${version}`)

// 2. Both language panels exist, are switched by the toggle, and are fully populated.
const zhStart = html.indexOf('<div class="lang-panel" data-lang="zh"')
const enStart = html.indexOf('<div class="lang-panel" data-lang="en"')
ok(zhStart !== -1, 'missing zh language panel')
ok(enStart !== -1 && enStart > zhStart, 'missing en language panel')
const zhHtml = zhStart === -1 || enStart === -1 ? '' : html.slice(zhStart, enStart)
const enHtml = enStart === -1 ? '' : html.slice(enStart)
ok(/data-lang="en"[^>]*hidden/.test(html), 'en panel should start hidden (zh is the default)')
ok(enHtml.includes('data-lang="en"'), 'en panel malformed')
ok(html.includes('data-set-lang="zh"') && html.includes('data-set-lang="en"'), 'language toggle buttons missing')
for (const id of ['features', 'shots', 'install', 'updates', 'faq', 'feedback']) {
  ok(zhHtml.includes(`id="${id}-zh"`), `zh panel is missing section #${id}-zh`)
  ok(enHtml.includes(`id="${id}-en"`), `en panel is missing section #${id}-en`)
}
// English panel must not be a copy of the Chinese one.
const zhWords = (zhHtml.match(/[\u4e00-\u9fff]/g) || []).length
const enWords = (enHtml.match(/[\u4e00-\u9fff]/g) || []).length
ok(zhWords > 800, `zh panel looks too thin (${zhWords} CJK chars)`)
ok(enWords < zhWords / 10, `en panel still contains ${enWords} CJK chars — not actually translated`)

// 3. Both panels show the current version and the newest few CHANGELOG entries.
for (const [name, part] of [['zh', zhHtml], ['en', enHtml]]) {
  ok(part.includes('v' + version), `${name} panel does not show v${version}`)
  for (const v of versions.slice(0, 4)) ok(part.includes(v), `${name} panel's "What's new" does not list ${v}`)
  ok(part.includes('screenshots/' + name + '-overview.png'), `${name} panel lacks its own overview screenshot`)
  ok(part.includes('screenshots/' + name + '-queue.png'), `${name} panel lacks its own queue screenshot`)
  ok(part.includes('screenshots/' + name + '-reminders.png'), `${name} panel lacks its own reminder-centre screenshot`)
  ok(part.includes('screenshots/' + name + '-command.png'), `${name} panel lacks its own multi-agent command-view screenshot`)
  ok(part.includes('screenshots/' + name + '-cost.png'), `${name} panel lacks its own spend-guard screenshot`)
  ok(part.includes('screenshots/' + name + '-ask.png'), `${name} panel lacks its own cross-session-answers screenshot`)
}

// 4. Every referenced screenshot exists and each language has its own files.
const shotNames = ['zh-overview', 'zh-queue', 'zh-reminders', 'zh-command', 'zh-cost', 'zh-ask', 'en-overview', 'en-queue', 'en-reminders', 'en-command', 'en-cost', 'en-ask']
for (const name of shotNames) {
  const file = path.join(root, 'docs/screenshots', name + '.png')
  ok(fs.existsSync(file), `docs/screenshots/${name}.png is missing`)
  ok(fs.statSync(file).size > 20000, `docs/screenshots/${name}.png looks too small to be a real screenshot`)
  ok(html.includes('screenshots/' + name + '.png'), `page does not reference screenshots/${name}.png`)
}
for (const m of html.matchAll(/(?:src|href)="\.\/([^"#?]+)"/g)) {
  const target = path.join(root, 'docs', m[1])
  ok(fs.existsSync(target), `docs/index.html references missing local file ./${m[1]}`)
}

// 4b. The npm download counter must be wired in both panels.
ok(html.includes('api.npmjs.org/downloads/point'), 'page does not call the npm downloads API')
for (const [name, part] of [['zh', zhHtml], ['en', enHtml]]) {
  ok(part.includes('data-dl-month') && part.includes('data-dl-total'), `${name} panel lacks the npm download badge`)
}

// 4c. Feedback entry points: the website links to both issue forms and the board footer ships them.
const FEEDBACK_EMAIL = 'dsh_radar@163.com'
for (const [name, part, bugChoice, ideaChoice] of [
  ['zh', zhHtml, '[ ] Bug / 问题反馈', '[ ] 功能建议'],
  ['en', enHtml, '[ ] Bug report', '[ ] Feature idea'],
]) {
  ok(part.includes('issues/new?template=bug_report.yml'), `${name} panel does not link the bug report form`)
  ok(part.includes('issues/new?template=feature_request.yml'), `${name} panel does not link the feature request form`)
  ok(part.includes(`mailto:${FEEDBACK_EMAIL}`), `${name} panel does not link the feedback email`)
  ok(part.includes(FEEDBACK_EMAIL), `${name} panel does not show the feedback email`)
  const templateLink = [...part.matchAll(/href="(mailto:dsh_radar@163\.com\?subject=[^"]+)"/g)]
    .map(m => m[1].replaceAll('&amp;', '&'))[0]
  ok(templateLink !== undefined, `${name} panel lacks a prefilled email feedback template link`)
  const [, subjectRaw, bodyRaw] = templateLink ? templateLink.match(/subject=([^&]*)&body=(.*)$/) || [] : []
  const subject = decodeURIComponent(subjectRaw || '')
  const body = decodeURIComponent(bodyRaw || '')
  ok(subject !== '' && !/bug|功能建议/i.test(subject), `${name} template subject should not preselect a feedback type`)
  ok(body.includes(bugChoice) && body.includes(ideaChoice), `${name} template must offer both Bug and Feature choices`)
  ok(body.toLowerCase().includes('contact') || body.includes('联系方式'), `${name} template lacks a contact field`)
  ok(body.includes('reproduce') || body.includes('复现步骤'), `${name} template lacks a repro-steps field`)
}
for (const f of ['bug_report.yml', 'feature_request.yml', 'config.yml']) {
  ok(fs.existsSync(path.join(root, '.github/ISSUE_TEMPLATE', f)), `.github/ISSUE_TEMPLATE/${f} is missing`)
}
const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
ok(client.includes('issues/new') && client.includes('template=bug_report.yml') && client.includes('template=feature_request.yml'), 'client.js lacks the footer feedback links')
ok(client.includes(FEEDBACK_EMAIL) && client.includes('mailto:'), 'client.js lacks the feedback email channel')
for (const f of ['docs/plugin-details.zh.md', 'docs/plugin-details.md']) {
  ok(fs.readFileSync(path.join(root, f), 'utf8').includes(FEEDBACK_EMAIL), `${f} does not mention the feedback email`)
}
ok(!client.includes('__RADAR_VERSION__'), 'client.js still contains the __RADAR_VERSION__ placeholder')

// 4d. Motion: progress bar, reveal observer, smooth section settle, reduced-motion fallback.
ok(html.includes('class="progress"'), 'missing scroll progress bar')
ok(html.includes('prefers-reduced-motion: reduce'), 'missing prefers-reduced-motion handling')
ok(html.includes('IntersectionObserver'), 'missing reveal IntersectionObserver')
ok(html.includes('function settle()') && html.includes('function glideTo('), 'missing section settle glide')
ok(html.includes('function stopGlide()') || html.includes('stopGlide'), 'missing user-input cancellation of the glide')
ok(!html.includes('will-change:'), 'motion CSS should not put will-change on many nodes')
ok(!html.includes('animation-timeline'), 'scroll-linked image animation was removed for smoothness')

// 5. Don't let stale npm names or local-machine paths creep into the public page.
ok(!html.includes('/Users/'), 'docs/index.html contains a local absolute path')
ok(!/dsh plugin[^<\n]*add dsh-radar(?![-a-z])/.test(html), 'docs/index.html tells users to install the old package name "dsh-radar"')

if (errors.length > 0) {
  console.error('site check failed:')
  for (const e of errors) console.error('  - ' + e)
  process.exit(1)
}
console.log(`site check ok (v${version}, zh ${zhWords} CJK chars, en ${enWords}, ${shotNames.length} screenshots)`)
