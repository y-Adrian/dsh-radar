// Renders the README demo GIF from three hand-drawn SVG frames.
// Requires rsvg-convert and ffmpeg; skips quietly when they are absent.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const W = 560
const H = 800
const C = {
  bg: '#F6F7F9',
  panel: '#FFFFFF',
  text: '#1B1D21',
  secondary: '#5A5E68',
  border: '#E4E6EA',
  cardBg: '#FFFFFF',
  hover: '#F4F5F7',
  danger: '#B73535',
  dangerBg: '#FDECEC',
  info: '#4150B8',
  infoBg: '#EAEDFB',
  warn: '#A9540E',
  warnBg: '#FDF0E6',
  ok: '#1D7A3C',
  okBg: '#E7F6EC',
  muted: '#6B6E7A',
  mutedBg: '#F0F1F4',
}

const esc = value => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')

const FONT = `font-family="PingFang SC, Helvetica Neue, Arial, sans-serif"`

const rect = (x, y, w, h, fill, radius = 8, stroke = 'none') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" stroke="${stroke}"/>`

const text = (x, y, size, fill, value, weight = 400, extra = '') =>
  `<text x="${x}" y="${y}" ${FONT} font-size="${size}" fill="${fill}" font-weight="${weight}" ${extra}>${esc(value)}</text>`

const pill = (x, y, label, tone) => {
  const color = C[tone]
  const bg = C[`${tone}Bg`]
  return `${rect(x, y, 56, 20, bg, 6, color)}${text(x + 28, y + 14, 11, color, label, 600, 'text-anchor="middle"')}`
}

const card = ({ y, tone, label, title, meta, summary }) => {
  const body = [
    rect(14, y, W - 28, 74, C.cardBg, 10, C.border),
    pill(26, y + 12, label, tone),
    text(92, y + 27, 13.5, C.text, title, 600),
    text(W - 100, y + 27, 11, C.secondary, '⏱ 12m', 400, 'text-anchor="end"'),
    text(92, y + 46, 11, C.secondary, meta),
    text(26, y + 64, 11.5, C.secondary, summary),
  ]
  return body.join('')
}

const frame = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="${W}" height="${H}" fill="${C.bg}"/>
${body}
</svg>`

const header = () => [
  text(18, 34, 16, C.text, 'dsh-radar', 700),
  text(W - 18, 34, 12, C.secondary, '↺  − 100% +', 400, 'text-anchor="end"'),
  rect(14, 44, W - 28, 26, C.panel, 7, C.border),
  text(24, 62, 11.5, C.muted, '搜索会话、摘要、提纲…'),
].join('')

const chips = (labels) => {
  let x = 16
  const out = []
  for (const [label, active, tone] of labels) {
    const width = Math.max(64, 16 + label.length * 7)
    out.push(rect(x, 82, width, 22, active ? C.hover : 'transparent', 11, active ? C.info : C.border))
    out.push(text(x + width / 2, 97, 11.5, tone ?? (active ? C.text : C.secondary), label, active ? 600 : 400, 'text-anchor="middle"'))
    x += width + 8
  }
  return out.join('')
}

const group = (y, title, count, cardsSvg, alert = '') => [
  text(18, y, 12, C.secondary, '▾', 400),
  text(34, y, 12.5, C.text, title, 600),
  text(34 + title.length * 13 + 6, y, 12, C.secondary, String(count)),
  alert ? text(120, y, 11.5, C.danger, alert, 600) : '',
  cardsSvg,
].join('')

const frame1 = frame([
  header(),
  chips([['全部工作区 4', true], ['dsh-radar 3'], ['canvas 1']]),
  group(124, '进行中', 2,
    card({ y: 134, tone: 'info', label: '运行中', title: '竞品调研', meta: '/w/market · 8 轮 · 更新 2m', summary: 'DAG 调度器调研：对比 Airflow、Dagster 的失败重试策略。' }) +
    card({ y: 214, tone: 'info', label: '运行中', title: '修复登录页样式', meta: '/w/app · 3 轮 · 更新 5m', summary: '复现 375px 宽度下的按钮换行问题，并补一条回归用例。' })),
  group(304, '待你处理', 1,
    card({ y: 314, tone: 'warn', label: '等待批准', title: '发布准备', meta: '/w/dsh-radar · 12 轮', summary: 'npm pack 自检后推送 v0.4.0：等待 Bash 批准执行 git push。' }) +
    rect(14, 396, W - 28, 76, C.warnBg, 10, C.warn) +
    text(26, 416, 11.5, C.warn, '等待批准', 600) +
    text(76, 416, 11.5, C.text, 'Bash', 600) +
    text(112, 416, 11, C.secondary, '· 执行命令') +
    text(26, 438, 11.5, C.text, 'git push origin main', 400, 'style="font-family:Menlo, monospace"') +
    rect(W - 128, 440, 46, 22, C.panel, 6, C.border) + text(W - 105, 455, 11, C.secondary, '拒绝', 400, 'text-anchor="middle"') +
    rect(W - 76, 440, 62, 22, C.panel, 6, C.ok) + text(W - 45, 455, 11, C.ok, '批准一次', 600, 'text-anchor="middle"')),
  group(500, '已完成', 1,
    card({ y: 510, tone: 'ok', label: '已完成', title: 'README 校对', meta: '/w/docs · 6 轮 · 更新 1h', summary: '校对安装步骤与截图链接，尚无未读。' })),
  text(18, 786, 11, C.muted, '就绪队列按 CFS 虚拟运行时间排序 · 底部提示行展示调度说明'),
].join(''))

const frame2 = frame([
  header(),
  chips([['全部工作区 4', true], ['dsh-radar 3'], ['canvas 1'], ['批准只读 (1)', false, C.info]]),
  group(124, '进行中', 2,
    card({ y: 134, tone: 'info', label: '运行中', title: '竞品调研', meta: '/w/market · 8 轮 · 更新 2m', summary: 'DAG 调度器调研：对比 Airflow、Dagster 的失败重试策略。' }) +
    card({ y: 214, tone: 'info', label: '运行中', title: '修复登录页样式', meta: '/w/app · 3 轮 · 更新 5m', summary: '复现 375px 宽度下的按钮换行问题，并补一条回归用例。' })),
  group(304, '待你处理', 1,
    card({ y: 314, tone: 'warn', label: '等待批准', title: '发布准备', meta: '/w/dsh-radar · 12 轮', summary: 'npm pack 自检后推送 v0.4.0：等待 Bash 批准执行 git push。' }) +
    rect(14, 396, W - 28, 76, C.warnBg, 10, C.warn) +
    text(26, 416, 11.5, C.warn, '等待批准', 600) +
    text(76, 416, 11.5, C.text, 'Bash', 600) +
    text(112, 416, 11, C.secondary, '· 执行命令') +
    text(26, 438, 11.5, C.text, 'git push origin main', 400, 'style="font-family:Menlo, monospace"') +
    rect(W - 128, 440, 46, 22, C.panel, 6, C.border) + text(W - 105, 455, 11, C.secondary, '拒绝', 400, 'text-anchor="middle"') +
    rect(W - 76, 440, 62, 22, C.panel, 6, C.ok) + text(W - 45, 455, 11, C.ok, '批准一次', 600, 'text-anchor="middle"')),
  group(500, '已完成', 1,
    card({ y: 510, tone: 'ok', label: '已完成', title: 'README 校对', meta: '/w/docs · 6 轮 · 更新 1h', summary: '校对安装步骤与截图链接，尚无未读。' })),
  rect(14, 596, W - 28, 44, C.panel, 10, C.info),
  text(26, 616, 11.5, C.text, '只读工具的待批准请求，可一次性批准', 600),
  rect(26, 624, 132, 22, C.info, 6) + text(92, 639, 11, '#fff', '确认批准 (1)', 600, 'text-anchor="middle"'),
  text(18, 786, 11, C.muted, '就绪队列按 CFS 虚拟运行时间排序 · 底部提示行展示调度说明'),
].join(''))

const frame3 = frame([
  header(),
  chips([['全部工作区 4', true], ['dsh-radar 3'], ['canvas 1']]),
  group(124, '进行中', 2,
    card({ y: 134, tone: 'info', label: '运行中', title: '竞品调研', meta: '/w/market · 8 轮 · 更新 2m', summary: 'DAG 调度器调研：对比 Airflow、Dagster 的失败重试策略。' }) +
    card({ y: 214, tone: 'info', label: '运行中', title: '修复登录页样式', meta: '/w/app · 3 轮 · 更新 5m', summary: '复现 375px 宽度下的按钮换行问题，并补一条回归用例。' })),
  group(304, '已完成', 2,
    card({ y: 314, tone: 'ok', label: '已完成', title: '发布准备', meta: '/w/dsh-radar · 13 轮 · 更新 now', summary: 'v0.4.0 已推送：0.4.0 tarball 自检通过，演示 GIF 已更新。' }) +
    card({ y: 396, tone: 'ok', label: '已完成', title: 'README 校对', meta: '/w/docs · 6 轮 · 更新 1h', summary: '校对安装步骤与截图链接，尚无未读。' })),
  rect(14, 486, W - 28, 44, C.okBg, 10, C.ok),
  text(26, 506, 11.5, C.ok, '批准已完成 · 该会话继续执行，卡片自动移入「已完成」', 600),
  text(18, 786, 11, C.muted, '就绪队列按 CFS 虚拟运行时间排序 · 底部提示行展示调度说明'),
].join(''))

const outDir = new URL('../docs/demo/', import.meta.url).pathname
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'board-demo-'))
const frames = [frame1, frame2, frame3]
const pngs = []
try {
  frames.forEach((svg, index) => {
    const svgPath = path.join(tmpDir, `frame${index + 1}.svg`)
    const pngPath = path.join(tmpDir, `frame${index + 1}.png`)
    fs.writeFileSync(svgPath, svg)
    execFileSync('rsvg-convert', ['-w', String(W * 2), '-h', String(H * 2), '-o', pngPath, svgPath], { stdio: 'pipe' })
    pngs.push(pngPath)
  })
  fs.mkdirSync(outDir, { recursive: true })
  const concatPath = path.join(tmpDir, 'concat.txt')
  fs.writeFileSync(concatPath, [
    `file '${pngs[0]}'`, 'duration 2',
    `file '${pngs[1]}'`, 'duration 2',
    `file '${pngs[2]}'`, 'duration 3',
    `file '${pngs[2]}'`, '',
  ].join('\n'))
  const filter = 'scale=560:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer'
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concatPath, '-filter_complex', filter, '-loop', '0', 'docs/demo.gif'], { stdio: 'pipe', cwd: new URL('../', import.meta.url).pathname })
  console.log(`demo gif written: docs/demo.gif (${fs.statSync(new URL('../docs/demo.gif', import.meta.url)).size} bytes)`)
  // High-resolution stills declared to storefronts via screenshots.json.
  const assetDir = new URL('../assets/', import.meta.url).pathname
  fs.mkdirSync(assetDir, { recursive: true })
  pngs.forEach((png, index) => fs.copyFileSync(png, path.join(assetDir, `screenshot-${index + 1}.png`)))
  fs.writeFileSync(new URL('../screenshots.json', import.meta.url), JSON.stringify(
    ['assets/screenshot-1.png', 'assets/screenshot-2.png', 'assets/screenshot-3.png'], null, 2,
  ) + '\n')
  console.log('storefront screenshots written: assets/screenshot-{1,2,3}.png')
} catch (error) {
  console.error('demo gif skipped:', error instanceof Error ? error.message.split('\n')[0] : error)
  console.error('install rsvg-convert and ffmpeg to regenerate docs/demo.gif')
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
