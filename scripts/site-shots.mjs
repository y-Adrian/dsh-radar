// Renders the bilingual website screenshots from the real client bundle.
// Three states per language (Chinese + English): the board overview, the
// task queue, and the reminder centre menu. Writes docs/screenshots/<lang>-{shot}.png.
import { chromium } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'docs', 'screenshots')
fs.mkdirSync(outDir, { recursive: true })
const tmp = path.resolve(os.tmpdir(), 'radar-site-shots')
fs.mkdirSync(tmp, { recursive: true })

const bundleUrl = pathToFileURL(path.join(root, 'e2e', 'vendor', 'bundle.js')).href
const clientUrl = pathToFileURL(path.join(root, 'client.js')).href

const theme = `
  :root {
    --dsw-alias-bg-base: #F6F7F9;
    --dsw-alias-bg-layer-1: #FFFFFF;
    --dsw-alias-bg-layer-2: #F4F5F7;
    --dsw-alias-border-secondary: #E4E6EA;
    --dsw-alias-border-l1: #E4E6EA;
    --dsw-alias-border-l2: #D6D9DF;
    --dsw-alias-border-default: #E4E6EA;
    --dsw-alias-border-accent: #4150B8;
    --dsw-alias-label-primary: #1B1D21;
    --dsw-alias-label-secondary: #5A5E68;
    --dsw-alias-label-tertiary: #6B6E7A;
    --dsw-alias-label-quaternary: #8A8F9A;
    --dsw-alias-state-error-primary: #B73535;
    --dsw-alias-state-warning-primary: #A9540E;
    --dsw-alias-state-success-primary: #1D7A3C;
    --dsw-alias-state-business-primary: #4150B8;
    --dsw-alias-brand-primary: #3360C6;
    --dsw-alias-bg-warning-weak: #FDF0E6;
    --dsw-alias-bg-business-weak: #EAEDFB;
    --dsw-font-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  html, body { margin: 0; padding: 0; background: #F6F7F9; }
  #pane { width: 760px; height: 900px; overflow: hidden; }
`

function pageHtml (lang) {
  return `<!doctype html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head><meta charset="utf-8" /><style>${theme}</style></head>
<body>
<div id="pane"></div>
<script src="${bundleUrl}"></script>
<script>window.__ModuleLoader__ = { load (mod) { window.__radarModule = mod } }</script>
<script src="${clientUrl}"></script>
<script>
window.__lang = ${JSON.stringify(lang)}
window.__shot = new URLSearchParams(location.search).get('shot') || 'overview'
window.__ready = (async () => {
  const React = window.React
  const { createRoot } = window.ReactDOM
  const mod = window.__radarModule
  const instance = mod.factory(name => {
    if (name === 'react') return React
    if (name === 'react/jsx-runtime') return { jsx: React.createElement, jsxs: React.createElement, Fragment: React.Fragment }
    throw new Error('unexpected require: ' + name)
  })
  let dicts = {}
  const locale = {
    register (ns, d) { dicts = d },
    bind () { return key => { const table = dicts[window.__lang] || dicts.zh || {}; return key in table ? table[key] : key } },
  }
  const registered = []
  const ctx = {
    get (name) { return name === 'locale' ? locale : undefined },
    effect (fn) { return fn() },
    inject () {},
    slots: {
      inject (name, fn) { fn() },
      register (def, component) { registered.push(Object.assign({}, def, { component })) },
    },
  }
  instance.apply(ctx)
  const t = locale.bind()
  const now = Date.now()
  const lang = window.__lang
  const zh = lang === 'zh'
  const T = (a, b) => (zh ? a : b)
  const statuses = new Map()
  const ids = ['A', 'B', 'C', 'D']
  const byId = {
    A: { displayTitle: T('竞品调研', 'Competitor research'), cwd: '/work/market', updatedAt: now - 120000, blank: false },
    B: { displayTitle: T('修复登录页样式', 'Fix login page layout'), cwd: '/work/web', updatedAt: now - 300000, blank: false },
    C: { displayTitle: T('发布准备', 'Release checklist'), cwd: '/work/dsh-radar', updatedAt: now - 60000, blank: false },
    D: { displayTitle: T('README 校对', 'README proofread'), cwd: '/work/docs', updatedAt: now - 3600000, blank: false },
  }
  statuses.set('A', { running: true, pendingInteraction: undefined, completionUnread: false })
  statuses.set('B', { running: true, pendingInteraction: undefined, completionUnread: false })
  statuses.set('C', {
    running: true,
    pendingInteraction: {
      key: 'ap:1', kind: 'approval', toolName: 'Bash', callId: 'c1',
      reason: T('需要运行 git push origin main', 'Run git push origin main'),
      answer: function () {},
    },
    completionUnread: false,
  })
  statuses.set('D', { running: false, pendingInteraction: undefined, completionUnread: false })
  const sessions = { phase: 'ready', ids, byId }
  const useSessions = selector => selector(sessions)
  const useSessionStatus = selector => selector(statuses)
  const persisted = {
    sessions: [
      { id: 'A', summary: T('调研 DAG 调度器：对比 Airflow 与 Dagster 的失败重试策略，并整理出适合会话调度的方案。', 'Survey DAG schedulers: compare failure retry policies in Airflow and Dagster and summarise what fits session scheduling.'), firstPrompt: T('调研 DAG 调度器…', 'Survey DAG schedulers…'), messageCount: 8, turnCount: 8, updatedAt: now - 120000, outlineCount: 8, usage: { input: 182000, output: 41000, cacheRead: 120000, cacheWrite: 12000, total: 223000 } },
      { id: 'B', summary: T('复现 375px 宽度下的按钮换行问题，并补一条回归用例。', 'Reproduce the button wrapping at 375px width and add a regression test.'), firstPrompt: T('复现 375px 宽度下的按钮换行问题…', 'Reproduce the button wrapping at 375px…'), messageCount: 3, turnCount: 3, updatedAt: now - 300000, outlineCount: 3, usage: { input: 41000, output: 9000, cacheRead: 20000, cacheWrite: 3000, total: 50000 } },
      { id: 'C', summary: T('npm pack 自检通过，发布 v0.5.5：等待 Bash 批准执行 git push。', 'npm pack self-check passed; publishing v0.5.5: waiting for Bash approval to run git push.'), firstPrompt: T('npm pack 自检后推送 v0.5.5…', 'Push v0.5.5 after the npm pack self-check…'), messageCount: 13, turnCount: 13, updatedAt: now - 60000, outlineCount: 13, usage: { input: 302000, output: 88000, cacheRead: 251000, cacheWrite: 18000, total: 390000 } },
      { id: 'D', summary: T('校对安装步骤与截图链接，尚无未读。', 'Proofread install steps and screenshot links; no unread items yet.'), firstPrompt: T('校对 README 的安装步骤与截图链接…', 'Proofread the README install steps and screenshot links…'), messageCount: 6, turnCount: 6, updatedAt: now - 3600000, outlineCount: 6, usage: { input: 88000, output: 15000, cacheRead: 64000, cacheWrite: 5000, total: 103000 } },
    ],
  }
  const queue = [
    { id: 'q-1', prompt: T('调研竞品功能矩阵，给出三条优化建议', 'Research the feature matrix of similar plugins and suggest three improvements'), sessionId: '', cwd: '/work/market', priority: 1, status: 'queued', createdAt: now - 90000, startedAt: 0, endedAt: 0, seenRunning: false, error: '' },
    { id: 'q-2', prompt: T('给网站补英文版介绍与英文截图', 'Add the English introduction and English screenshots to the website'), sessionId: '', cwd: '', priority: 3, status: 'queued', createdAt: now - 60000, startedAt: 0, endedAt: 0, seenRunning: false, error: '', followUps: [T('按审查意见修改并补充测试', 'Apply review feedback and add tests'), T('更新 CHANGELOG 与官网截图', 'Update the CHANGELOG and website screenshots')], step: 0 },
    { id: 'q-3', prompt: T('修复登录页 375px 断点下的按钮换行', 'Fix button wrapping at the 375px breakpoint on the login page'), sessionId: 'B', cwd: '', priority: 5, status: 'done', createdAt: now - 3600000, startedAt: now - 3500000, endedAt: now - 3000000, seenRunning: true, error: '' },
  ]
  window.localStorage.clear()
  window.localStorage.setItem('dsh-radar:finished', JSON.stringify({ D: now - 3000000 }))
  if (window.__shot === 'queue') window.localStorage.setItem('dsh-radar:queue', JSON.stringify(queue))
  if (window.__shot === 'reminders') {
    window.Notification = class {
      static permission = 'granted'
      constructor () {}
    }
    window.localStorage.setItem('dsh-radar:alert-prefs', JSON.stringify({
      dnd: false,
      muted: {},
      maxPriority: 5,
      focusNotify: true,
      webhookUrl: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=radar-demo',
      webhookEnabled: true,
      digest: true,
    }))
  }
  window.fetch = async url => {
    const target = String(url)
    if (target.indexOf('/webhook') !== -1) return { ok: true, status: 200, json: async () => ({ ok: true }) }
    if (target.indexOf('/sessions') !== -1) return { ok: true, status: 200, json: async () => persisted }
    if (target.indexOf('/toolcall') !== -1) return {
      ok: true, status: 200,
      json: async () => ({ name: 'Bash', arguments: JSON.stringify({ command: 'git push origin main', description: T('推送主分支', 'Push the main branch') }) }),
    }
    return { ok: true, status: 200, json: async () => ({ sessions: [] }) }
  }
  const main = registered.find(entry => entry.name === 'sidebar.right.pane.tab') || registered.find(entry => entry.name === 'main')
  if (!main) throw new Error('board slot not registered: ' + registered.map(r => r.name).join(','))
  const pane = document.getElementById('pane')
  if (window.__shot === 'queue') pane.style.height = '1240px'
  const root = createRoot(pane)
  root.render(React.createElement(main.component, { t, useSessions, useSessionStatus, openSession: function () {}, sessionId: 'A' }))
  await new Promise(resolve => setTimeout(resolve, 900))
  return true
})()
</script>
</body>
</html>`
}

const channel = process.env.CI ? undefined : 'chrome'
const browser = await chromium.launch({ channel })
try {
  for (const lang of ['zh', 'en']) {
    for (const shot of ['overview', 'queue', 'reminders']) {
      const htmlPath = path.join(tmp, `${lang}-${shot}.html`)
      fs.writeFileSync(htmlPath, pageHtml(lang))
      const page = await browser.newPage({ viewport: { width: 760, height: shot === 'queue' ? 1240 : 900 }, deviceScaleFactor: 2 })
      page.on('pageerror', error => console.error(`[${lang}/${shot}] pageerror: ${error}`))
      await page.goto(pathToFileURL(htmlPath).href + '?shot=' + shot)
      await page.waitForFunction(() => window.__ready !== undefined, undefined, { timeout: 15000 })
      const result = await page.evaluate(() => window.__ready)
      await page.waitForTimeout(400)
      if (shot === 'reminders') {
        await page.evaluate(() => {
          const labels = ['提醒', 'Alerts']
          const button = [...document.querySelectorAll('button')].find(node => labels.includes(node.getAttribute('aria-label')))
          if (!button) throw new Error('alerts button not found')
          button.click()
        })
        await page.waitForTimeout(250)
      }
      const pane = await page.$('#pane')
      await pane.screenshot({ path: path.join(outDir, `${lang}-${shot}.png`) })
      console.log('wrote', `docs/screenshots/${lang}-${shot}.png`, result)
      await page.close()
    }
  }
} finally {
  await browser.close()
}
