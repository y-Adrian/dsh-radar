// Website motion regression: scroll progress bar, reveal-on-enter and the
// Apple-style "settle a new section under the sticky bar" snap, in both
// languages, plus the prefers-reduced-motion opt-out.
import { chromium } from 'playwright'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const docs = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../docs')
const mime = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.gif': 'image/gif' }
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x')
  let f = path.join(docs, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname))
  if (!f.startsWith(docs)) { res.writeHead(403); return res.end() }
  fs.readFile(f, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found') }
    res.writeHead(200, { 'content-type': mime[path.extname(f)] || 'application/octet-stream' })
    res.end(buf)
  })
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const port = server.address().port
const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome' })
const fails = []
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails.push(m) }

for (const lang of ['zh', 'en']) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`http://127.0.0.1:${port}/?lang=${lang}`, { waitUntil: 'load' })
  await page.waitForTimeout(500)
  const info = await page.evaluate(() => {
    window.scrollTo(0, 0)
    const topbar = document.querySelector('.topbar')
    const panel = document.querySelector('.lang-panel:not([hidden])')
    const secs = Array.from(panel.querySelectorAll('section')).map(s => ({ id: s.id, top: s.getBoundingClientRect().top + window.scrollY }))
    return {
      head: topbar.getBoundingClientRect().height,
      secs,
      revealCount: document.querySelectorAll('.reveal').length,
      inCount: document.querySelectorAll('.reveal.in').length,
      willChange: Array.from(document.querySelectorAll('.reveal')).filter(e => getComputedStyle(e).willChange !== 'auto').length,
    }
  })
  ok(info.revealCount > 30, `${lang}: reveal nodes added (${info.revealCount})`)
  ok(info.willChange === 0, `${lang}: no will-change layers left on reveal nodes (${info.willChange})`)
  const off = info.head + 4
  const featuresId = lang === 'zh' ? 'features-zh' : 'features-en'
  const t = info.secs.find(s => s.id === featuresId).top - off

  await page.evaluate(y => window.scrollTo(0, y), t - 60)
  await page.waitForTimeout(1000)
  let y = await page.evaluate(() => window.pageYOffset)
  ok(Math.abs(y - t) <= 2, `${lang}: settles to the section top from 60px before (y=${y.toFixed(1)} target=${t.toFixed(1)})`)
  const inAfter = await page.evaluate(() => document.querySelectorAll('.reveal.in').length)
  ok(inAfter > 0, `${lang}: feature cards revealed once scrolled into view (${inAfter})`)

  await page.evaluate(y => window.scrollTo(0, y + 70), t)
  await page.waitForTimeout(1000)
  y = await page.evaluate(() => window.pageYOffset)
  ok(Math.abs(y - t) <= 2, `${lang}: settles back from 70px past the boundary (y=${y.toFixed(1)})`)

  await page.evaluate(y => window.scrollTo(0, y), t + 500)
  await page.waitForTimeout(1000)
  y = await page.evaluate(() => window.pageYOffset)
  ok(Math.abs(y - (t + 500)) <= 2, `${lang}: no snap deep inside a section (y=${y.toFixed(1)})`)

  const barNow = await page.evaluate(() => document.querySelector('.progress').style.transform)
  ok(barNow.indexOf('scaleX(') === 0 && barNow !== 'scaleX(0.000)', `${lang}: progress bar updated (${barNow})`)

  const installId = lang === 'zh' ? 'install-zh' : 'install-en'
  const lt = info.secs.find(s => s.id === installId).top - off
  await page.evaluate(y => window.scrollTo(0, y), lt - 50)
  await page.waitForTimeout(1000)
  y = await page.evaluate(() => window.pageYOffset)
  ok(Math.abs(y - lt) <= 2, `${lang}: ${installId} settles to its top (y=${y.toFixed(1)} target=${lt.toFixed(1)})`)
  await page.close()
}

{
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } })
  const page = await ctx.newPage()
  await page.goto(`http://127.0.0.1:${port}/?lang=zh`, { waitUntil: 'load' })
  await page.waitForTimeout(300)
  const r = await page.evaluate(() => {
    const panel = document.querySelector('.lang-panel:not([hidden])')
    const s = panel.querySelector('#features-zh')
    return { reveal: document.querySelectorAll('.reveal').length, top: s.getBoundingClientRect().top + window.scrollY, head: document.querySelector('.topbar').getBoundingClientRect().height }
  })
  ok(r.reveal === 0, 'reduced motion: no reveal classes')
  await page.evaluate(y => window.scrollTo(0, y), r.top - r.head - 4 - 60)
  await page.waitForTimeout(500)
  const y = await page.evaluate(() => window.pageYOffset)
  ok(Math.abs(y - (r.top - r.head - 4 - 60)) <= 2, 'reduced motion: no auto snap')
  await ctx.close()
}

await browser.close()
server.close()
console.log(fails.length ? `FAILURES: ${fails.length}` : 'site motion checks passed')
process.exit(fails.length ? 1 : 0)
