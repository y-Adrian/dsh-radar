// Renders the bilingual website screenshots from the real client bundle.
// Six states per language (Chinese + English): the board overview, the task
// queue, the reminder centre menu, the multi-agent command view, the spend
// guard and cross-session answers. Writes
// docs/screenshots/<lang>-{shot}.png.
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
  const costShot = window.__shot === 'cost'
  const commandShot = window.__shot === 'command'
  const ids = commandShot ? ['C', 'D', 'F'] : ['A', 'B', 'C', 'D']
  const byId = {
    A: { displayTitle: T('竞品调研', 'Competitor research'), cwd: '/work/market', updatedAt: now - 120000, blank: false },
    B: { displayTitle: T('修复登录页样式', 'Fix login page layout'), cwd: '/work/web', updatedAt: now - (costShot ? 660000 : 300000), blank: false },
    C: { displayTitle: T('发布准备', 'Release checklist'), cwd: '/work/dsh-radar', updatedAt: now - 60000, blank: false },
    D: { displayTitle: T('README 校对', 'README proofread'), cwd: '/work/docs', updatedAt: now - 3600000, blank: false },
  }
  if (commandShot) {
    byId.E = { displayTitle: T('已归档的历史会话', 'Archived historical session'), cwd: '/work/archived', updatedAt: now - 7200000, blank: false }
    byId.E1 = { displayTitle: T('已归档的历史子代理', 'Archived historical subagent'), cwd: '/work/archived', updatedAt: now - 7300000, blank: false }
    byId.F = { displayTitle: T('旧版发布说明整理', 'Release notes cleanup'), cwd: '/work/docs', updatedAt: now - 5400000, blank: false }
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
  if (commandShot) {
    statuses.set('E', { running: true, pendingInteraction: undefined, completionUnread: false })
    statuses.set('E1', { running: true, pendingInteraction: undefined, completionUnread: false })
    statuses.set('F', { running: false, pendingInteraction: undefined, completionUnread: false })
  }
  if (window.__shot === 'command') {
    statuses.set('m-worker', { running: true, pendingInteraction: undefined, completionUnread: false })
    statuses.set('m-reviewer', {
      running: true,
      pendingInteraction: {
        key: 'ap:2', kind: 'approval', toolName: 'Bash', callId: 'c2',
        reason: T('需要运行测试', 'Needs to run tests'),
        answer: function () {},
      },
      completionUnread: false,
    })
    statuses.set('m-ops', { running: false, pendingInteraction: undefined, completionUnread: false })
  }
  const commandTeam = {
    workspace: '/work/dsh-radar',
    teamId: 'radar-0514',
    name: T('发布 0.5.16 · 多代理指挥台', 'Release 0.5.16 · Multi-agent command view'),
    description: T('交付多代理指挥台并完成发布', 'Ship the multi-agent command view and release it'),
    captainSessionId: 'C',
    phase: 'running',
    halted: false,
    members: [
      { id: 'm-worker', name: 'worker', role: T('实现', 'Implementation'), activity: 'working', currentTask: 't2', done: 2, total: 4, unread: 1 },
      { id: 'm-reviewer', name: 'reviewer', role: T('复核', 'Review'), activity: 'working', currentTask: 't3', done: 1, total: 3 },
      { id: 'm-ops', name: 'ops', role: T('发布', 'Release'), activity: 'idle', done: 0, total: 1 },
    ],
    tasks: [
      { id: 't1', subject: T('确认指挥台交互与文案', 'Confirm command view interactions and copy'), status: 'completed', assignee: 'worker', dependencies: [], kind: 'implementation', updatedAt: now - 600000 },
      { id: 't2', subject: T('实现团队瓶颈与子代理谱系', 'Implement team bottleneck and subagent lineage'), status: 'in_progress', assignee: 'worker', dependencies: ['t1'], kind: 'implementation', updatedAt: now - 120000 },
      { id: 't3', subject: T('复核样式、英文文案与回归测试', 'Review styles, English copy and regression tests'), status: 'pending', assignee: 'reviewer', dependencies: ['t2'], kind: 'review', updatedAt: now - 90000 },
      { id: 't4', subject: T('更新官网并发布 0.5.16', 'Update the website and release 0.5.16'), status: 'pending', assignee: 'ops', dependencies: ['t3'], kind: 'integration', updatedAt: now - 60000 },
    ],
    captainInbox: [{ id: 'msg-1' }],
  }
  const commandLineage = [
    { id: 'C', cwd: '/work/dsh-radar', createdAt: now - 3600000 },
    { id: 'D', cwd: '/work/docs', createdAt: now - 7200000 },
    { id: 'D1', parentSession: 'D', origin: 'subagent', delegationDepth: 1, cwd: '/work/docs', createdAt: now - 6000000, updatedAt: now - 3000000 },
    { id: 'D2', parentSession: 'D1', origin: 'subagent', delegationDepth: 2, cwd: '/work/docs', createdAt: now - 5400000, updatedAt: now - 1800000 },
    // Older than five days: must stay out of the command view.
    { id: 'H', cwd: '/work/historical', createdAt: now - 7 * 86400000, updatedAt: now - 6 * 86400000 },
    { id: 'H1', parentSession: 'H', origin: 'subagent', delegationDepth: 1, cwd: '/work/historical', createdAt: now - 6.5 * 86400000, updatedAt: now - 6.2 * 86400000 },
    ...(commandShot ? [
      { id: 'E', cwd: '/work/archived', createdAt: now - 7200000 },
      { id: 'E1', parentSession: 'E', origin: 'subagent', delegationDepth: 1, cwd: '/work/archived' },
    ] : []),
  ]
  const sessions = { phase: 'ready', ids, byId }
  const useSessions = selector => selector(sessions)
  const useSessionStatus = selector => selector(statuses)
  const useWorkspaces = selector => selector({
    archivedSessionIds: commandShot ? ['E'] : [],
    items: [
      { workspaceId: 'w1', title: 'market', path: '/work/market', sessionIds: ['A'] },
      { workspaceId: 'w2', title: 'web', path: '/work/web', sessionIds: ['B'] },
      { workspaceId: 'w3', title: 'dsh-radar', path: '/work/dsh-radar', sessionIds: ['C'] },
      { workspaceId: 'w4', title: 'docs', path: '/work/docs', sessionIds: ['D', 'F'] },
    ],
  })
  const persisted = {
    sessions: [
      { id: 'A', summary: T('调研 DAG 调度器：对比 Airflow 与 Dagster 的失败重试策略，并整理出适合会话调度的方案。', 'Survey DAG schedulers: compare failure retry policies in Airflow and Dagster and summarise what fits session scheduling.'), firstPrompt: T('调研 DAG 调度器…', 'Survey DAG schedulers…'), messageCount: 8, turnCount: 8, updatedAt: now - 120000, outlineCount: 8, usage: { input: 182000, output: 41000, cacheRead: 120000, cacheWrite: 12000, total: 223000, costUsd: 0.84, priced: 3, unpriced: 0 } },
      { id: 'B', summary: T('复现 375px 宽度下的按钮换行问题，并补一条回归用例。', 'Reproduce the button wrapping at 375px width and add a regression test.'), firstPrompt: T('复现 375px 宽度下的按钮换行问题…', 'Reproduce the button wrapping at 375px…'), messageCount: 3, turnCount: 3, updatedAt: now - (costShot ? 660000 : 300000), outlineCount: 3, usage: { input: 41000, output: 9000, cacheRead: 20000, cacheWrite: 3000, total: 50000, costUsd: 0.21, priced: 2, unpriced: 0 } },
      { id: 'C', summary: T('npm pack 自检通过，发布 v0.5.16：等待 Bash 批准执行 git push。', 'npm pack self-check passed; publishing v0.5.16: waiting for Bash approval to run git push.'), firstPrompt: T('npm pack 自检后推送 v0.5.16…', 'Push v0.5.16 after the npm pack self-check…'), messageCount: 13, turnCount: 13, updatedAt: now - 60000, outlineCount: 13, usage: { input: 302000, output: 88000, cacheRead: 251000, cacheWrite: 18000, total: 390000, costUsd: 2.34, priced: 3, unpriced: 1 } },
      { id: 'D', summary: T('校对安装步骤与截图链接，尚无未读。', 'Proofread install steps and screenshot links; no unread items yet.'), firstPrompt: T('校对 README 的安装步骤与截图链接…', 'Proofread the README install steps and screenshot links…'), messageCount: 6, turnCount: 6, updatedAt: now - 3600000, outlineCount: 6, usage: { input: 88000, output: 15000, cacheRead: 64000, cacheWrite: 5000, total: 103000, costUsd: 0.38, priced: 2, unpriced: 0 } },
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
  if (window.__shot === 'command') window.localStorage.setItem('dsh-radar:command-open', '1')
  if (costShot || window.__shot === 'ask' || window.__shot === 'queue') window.localStorage.setItem('dsh-radar:command-open', '0')
  if (window.__shot === 'ask') window.localStorage.setItem('dsh-radar:ask-open', '1')
  if (costShot) {
    window.localStorage.setItem('dsh-radar:alert-prefs', JSON.stringify({
      dnd: false,
      muted: {},
      maxPriority: 5,
      focusNotify: false,
      webhookUrl: '',
      webhookEnabled: false,
      digest: false,
      budgets: { market: 2, web: 1, 'dsh-radar': 5 },
      burnTokens: 50000,
    }))
  }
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
    const day = new Date(now - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
    const workspaces = {
      '/work/market': { usd: 2.34, total: 223000, sessions: 1, unpriced: 0 },
      '/work/web': { usd: 0.42, total: 50000, sessions: 1, unpriced: 0 },
      '/work/dsh-radar': { usd: 3.18, total: 390000, sessions: 1, unpriced: 1 },
      '/work/docs': { usd: 0.19, total: 103000, sessions: 1, unpriced: 0 },
    }
    if (target.indexOf('/plugins/dsh-radar/spend') !== -1) {
      const visible = window.__shot === 'command'
        ? { '/work/dsh-radar': workspaces['/work/dsh-radar'], '/work/docs': workspaces['/work/docs'] }
        : workspaces
      return { ok: true, status: 200, json: async () => ({ day, workspaces: visible, generatedAt: now }) }
    }
    if (target.indexOf('/plugins/dsh-radar/ask') !== -1) {
      return {
        ok: true, status: 200,
        json: async () => ({
          status: 'ok',
          provider: 'deepseek',
          model: 'deepseek-chat',
          retrieval: 'sessionSearch',
          scanned: 2,
          answer: T(
            '竞品调研已经对比了 Airflow 与 Dagster 的失败重试策略，正在整理适合会话调度的方案 [1]；登录页修复已复现 375px 宽度下的按钮换行，并补了一条回归用例 [2]。',
            'The scheduler survey has compared failure retry policies in Airflow and Dagster and is shaping a plan for session scheduling [1]; the login-page fix has reproduced the 375px button wrapping and added a regression test [2].'
          ),
          sources: [
            {
              n: 1, sessionId: 'A', title: T('竞品调研', 'Competitor research'), cwd: '/work/market', updatedAt: now - 120000,
              excerpts: [{ role: 'assistant', turn: 8, text: T('调研 DAG 调度器：对比 Airflow 与 Dagster 的失败重试策略，并整理出适合会话调度的方案。', 'Survey DAG schedulers: compare failure retry policies in Airflow and Dagster and summarise what fits session scheduling.') }],
            },
            {
              n: 2, sessionId: 'B', title: T('修复登录页样式', 'Fix login page layout'), cwd: '/work/web', updatedAt: now - 300000,
              excerpts: [{ role: 'assistant', turn: 3, text: T('复现 375px 宽度下的按钮换行问题，并补一条回归用例。', 'Reproduce the button wrapping at 375px width and add a regression test.') }],
            },
          ],
        }),
      }
    }
    if (target.indexOf('/webhook') !== -1) return { ok: true, status: 200, json: async () => ({ ok: true }) }
    if (target.indexOf('/plugins/dsh-agent-teams/state') !== -1) return { ok: true, status: 200, json: async () => ({ teams: [commandTeam] }) }
    if (target.indexOf('/plugins/dsh-radar/lineage') !== -1) return { ok: true, status: 200, json: async () => ({ sessions: commandLineage }) }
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
  if (window.__shot === 'command') pane.style.height = '1640px'
  if (window.__shot === 'cost') pane.style.height = '980px'
  if (window.__shot === 'ask') pane.style.height = '1340px'
  const root = createRoot(pane)
  root.render(React.createElement(main.component, { t, useSessions, useSessionStatus, useWorkspaces, openSession: function () {}, sessionId: commandShot ? 'C' : 'A' }))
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
    for (const shot of ['overview', 'queue', 'reminders', 'command', 'cost', 'ask']) {
      const htmlPath = path.join(tmp, `${lang}-${shot}.html`)
      fs.writeFileSync(htmlPath, pageHtml(lang))
      const height = shot === 'queue' ? 1240 : shot === 'command' ? 1640 : shot === 'cost' ? 980 : shot === 'ask' ? 1340 : 900
      const page = await browser.newPage({ viewport: { width: 760, height }, deviceScaleFactor: 2 })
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
      if (shot === 'ask') {
        await page.fill('[data-ask-input]', lang === 'zh'
          ? '竞品调研和登录页修复各自进展到哪了？'
          : 'Where do competitor research and the login-page fix stand?')
        await page.click('[data-ask-submit]')
        await page.waitForSelector('[data-ask-result]', { timeout: 10000 })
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
