// Browser smoke test: load the built client bundle through the DSH module
// loader contract, mount the header chip and the right-sidebar board, then
// exercise the real DOM (approve + keyboard). Catches the class of bug that
// unit tests miss (loader id mismatch, slot wiring, DOM event paths).
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const channel = process.env.CI ? undefined : 'chrome'
const browser = await chromium.launch({ channel })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.goto('file://' + path.join(root, 'e2e', 'index.html'))
  await page.waitForFunction(() => window.__e2eReady === true, undefined, { timeout: 15000 })
  const harnessErrors = await page.evaluate(() => window.__errors)
  assert.deepEqual(harnessErrors, [], 'harness errors: ' + harnessErrors.join('; '))

  const result = await page.evaluate(() => window.__e2e.result)
  assert.equal(result.moduleId, 'dsh-radar-board', 'module id must equal the package name')
  for (const name of ['main', 'sidebar.right.pane.tab', 'conversation.session.header.actions', 'shell.overlay']) {
    assert.ok(result.registrations.includes(name), `missing registration: ${name}`)
  }
  const tabTitle = await page.evaluate(() => {
    const type = window.__e2e.result.tabType
    return type && typeof type.title === 'function' ? type.title() : null
  })
  assert.equal(tabTitle, 'dsh-radar', 'sidebar tab type title should be localized')

  const chipTitle = await page.evaluate(() => document.querySelector('#chip button').title)
  assert.ok(chipTitle.includes('dsh-radar'), 'header chip title: ' + chipTitle)
  const chipBadge = await page.evaluate(() => document.querySelector('#chip').textContent)
  assert.ok(chipBadge.includes('1'), 'header chip should show the waiting count: ' + chipBadge)

  await page.evaluate(() => window.__e2e.clickHeaderChip())
  await page.waitForFunction(() => document.querySelector('#pane').textContent.includes('alpha'), undefined, { timeout: 8000 })
  const paneText = await page.evaluate(() => document.querySelector('#pane').textContent)
  assert.ok(paneText.includes('e2e summary') || paneText.includes('alpha'), 'board did not render rows')

  // Feedback footer: one quiet native mailto text link that opens a template
  // with both Bug and Feature choices; no intermediate dialog and no exposed
  // email address in the footer.
  const feedback = await page.evaluate(() => {
    const link = document.querySelector('#pane a[data-feedback-cta="true"]')
    if (!link) return null
    let clickedHref = null
    const onClick = event => { clickedHref = link.getAttribute('href'); event.preventDefault() }
    link.addEventListener('click', onClick)
    link.click()
    link.removeEventListener('click', onClick)
    return {
      href: link.getAttribute('href'),
      label: link.textContent,
      clickedHref,
      mailtoCount: document.querySelectorAll('#pane a[href^="mailto:"]').length,
    }
  })
  assert.ok(feedback, 'feedback CTA should be rendered in the footer')
  assert.equal(feedback.mailtoCount, 1, 'footer should expose exactly one mailto action')
  assert.equal(feedback.clickedHref, feedback.href, 'clicking the CTA should trigger its mailto link directly')
  assert.ok(feedback.href.startsWith('mailto:dsh_radar@163.com?subject=') && feedback.href.includes('&body='), 'feedback CTA should carry a prefilled template')
  assert.ok(
    feedback.label.includes('邮件反馈') || feedback.label.includes('Email feedback'),
    'feedback CTA should be a quiet text link: ' + feedback.label,
  )
  assert.ok(!feedback.label.includes('dsh_radar@163.com') && !feedback.label.includes('✉'), 'feedback CTA should not expose the email address or a prominent pill icon')
  const feedbackSubject = decodeURIComponent(feedback.href.split('?subject=')[1].split('&body=')[0])
  const feedbackBody = decodeURIComponent(feedback.href.split('&body=')[1])
  assert.ok(!/bug|功能建议/i.test(feedbackSubject), 'feedback template subject should not preselect a type')
  assert.ok(
    (feedbackBody.includes('[ ] Bug / 问题反馈') && feedbackBody.includes('[ ] 功能建议')) ||
    (feedbackBody.includes('[ ] Bug report') && feedbackBody.includes('[ ] Feature idea')),
    'feedback template should offer both Bug and Feature choices',
  )
  assert.ok(feedbackBody.includes('contact') || feedbackBody.includes('联系方式'), 'feedback template should include a contact field')

  // DSH Desktop: the shell blocks native mailto: navigation, so the same CTA
  // must POST the template to the authenticated host opener and show status.
  const desktop = await browser.newPage()
  const desktopErrors = []
  desktop.on('pageerror', error => desktopErrors.push(String(error)))
  desktop.on('console', message => {
    if (message.type() === 'error') desktopErrors.push(message.text())
  })
  await desktop.addInitScript(() => { window.dshDesktop = { protocolVersion: 1 } })
  await desktop.goto('file://' + path.join(root, 'e2e', 'index.html'))
  await desktop.waitForFunction(() => window.__e2eReady === true, undefined, { timeout: 15000 })
  assert.deepEqual(await desktop.evaluate(() => window.__errors), [], 'desktop harness errors')
  await desktop.evaluate(() => window.__e2e.clickHeaderChip())
  await desktop.waitForFunction(() => document.querySelector('#pane').textContent.includes('alpha'), undefined, { timeout: 8000 })
  await desktop.evaluate(() => document.querySelector('#pane a[data-feedback-cta="true"]').click())
  await desktop.waitForSelector('#pane [data-feedback-status="opened"]', { timeout: 5000 })
  const desktopOpened = await desktop.evaluate(() => ({
    status: document.querySelector('#pane [data-feedback-status="opened"]').textContent,
    calls: window.__feedbackOpens.map(call => ({
      url: call.url,
      method: call.method,
      body: call.body ? JSON.parse(call.body) : null,
    })),
    href: document.querySelector('#pane a[data-feedback-cta="true"]').getAttribute('href'),
  }))
  assert.equal(desktopOpened.calls.length, 1, 'desktop CTA should call the host opener once')
  assert.ok(desktopOpened.calls[0].url.includes('/plugins/dsh-radar/open-email'), 'desktop CTA should use the host opener route: ' + desktopOpened.calls[0].url)
  assert.equal(desktopOpened.calls[0].method, 'POST', 'desktop opener should be a POST')
  assert.ok(desktopOpened.calls[0].body && desktopOpened.calls[0].body.subject && desktopOpened.calls[0].body.body.includes('[ ] Bug / 问题反馈'), 'desktop opener should carry the generated template')
  assert.ok(!desktopOpened.calls[0].body.email && !desktopOpened.calls[0].body.url, 'desktop opener should not allow recipient or URL overrides')
  assert.ok(desktopOpened.status.includes('已请求打开系统邮件客户端'), 'desktop should show the opened status')
  assert.ok(desktopOpened.href.startsWith('mailto:dsh_radar@163.com?'), 'desktop keeps the mailto href as a fallback')

  await desktop.evaluate(() => {
    window.__feedbackFail = true
    document.querySelector('#pane a[data-feedback-cta="true"]').click()
  })
  await desktop.waitForSelector('#pane [data-feedback-fallback="true"]', { timeout: 5000 })
  const desktopFallback = await desktop.evaluate(() => ({
    text: document.querySelector('#pane [data-feedback-fallback="true"]').textContent,
    copyButtons: [...document.querySelectorAll('#pane [data-feedback-fallback="true"] [data-feedback-copy]')].map(button => button.textContent),
  }))
  assert.ok(desktopFallback.text.includes('未能自动打开邮件客户端'), 'desktop failure should explain the fallback')
  assert.deepEqual(desktopFallback.copyButtons, ['复制邮箱', '复制反馈模板'], 'desktop failure should offer copy email and copy template')
  assert.deepEqual(desktopErrors, [], 'desktop page errors: ' + desktopErrors.join('; '))
  await desktop.close()

  await page.evaluate(() => window.__e2e.clickApprove())
  await page.waitForFunction(() => window.__approved === 'allowed-once', undefined, { timeout: 5000 })

  await page.evaluate(() => window.__e2e.press('j'))
  await page.evaluate(() => window.__e2e.press('Enter'))
  await page.waitForFunction(() => window.__openedSession === 'A', undefined, { timeout: 5000 })

  // Narrow right Sidebar (278px content width): the alert dialog must portal
  // out of the clipped pane and stay inside the pane horizontally, with a
  // viewport-bounded height and internal scrolling.
  await page.evaluate(() => { document.querySelector('#pane').style.width = '278px' })
  await page.waitForTimeout(100)
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('#pane button')]
    const bell = buttons.find(button => button.getAttribute('aria-label') === '提醒' || button.getAttribute('aria-label') === 'Alerts')
    if (!bell) throw new Error('alert bell not found: ' + buttons.map(b => b.getAttribute('aria-label') || b.textContent).join('|'))
    bell.click()
  })
  await page.waitForFunction(() => {
    const dialog = document.querySelector('body > [role="dialog"]')
    return dialog !== null && dialog.getBoundingClientRect().width > 0
  }, undefined, { timeout: 5000 })
  const alertLayout = await page.evaluate(() => {
    const page = document.querySelector('#pane > div').getBoundingClientRect()
    const dialog = document.querySelector('body > [role="dialog"]')
    const menu = dialog.getBoundingClientRect()
    const style = getComputedStyle(dialog)
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      page: { left: page.left, right: page.right, width: page.width },
      menu: { left: menu.left, right: menu.right, top: menu.top, bottom: menu.bottom, width: menu.width, height: menu.height },
      position: style.position,
      overflowY: style.overflowY,
      parentIsBody: dialog.parentElement === document.body,
      scrollHeight: dialog.scrollHeight,
      clientHeight: dialog.clientHeight,
    }
  })
  assert.equal(alertLayout.parentIsBody, true, 'alert dialog should portal to body: ' + JSON.stringify(alertLayout))
  assert.equal(alertLayout.position, 'fixed', 'alert dialog should use fixed viewport positioning')
  assert.ok(alertLayout.page.width <= 280, 'pane content should be narrow in the regression scenario: ' + JSON.stringify(alertLayout))
  assert.ok(alertLayout.menu.left >= alertLayout.page.left + 7.5, 'alert dialog must not clip on the left: ' + JSON.stringify(alertLayout))
  assert.ok(alertLayout.menu.right <= alertLayout.page.right - 7.5, 'alert dialog must not clip on the right: ' + JSON.stringify(alertLayout))
  assert.ok(alertLayout.menu.width <= alertLayout.page.width - 15.5, 'alert dialog must narrow to the pane: ' + JSON.stringify(alertLayout))
  assert.ok(alertLayout.menu.top >= 0 && alertLayout.menu.bottom <= alertLayout.viewport.height + 0.5, 'alert dialog must fit vertically: ' + JSON.stringify(alertLayout))
  assert.equal(alertLayout.overflowY, 'auto', 'alert dialog must scroll internally when content is taller than the available height')

  assert.deepEqual(errors, [], 'page errors: ' + errors.join('; '))
  console.log(JSON.stringify({ ok: true, moduleId: result.moduleId, registrations: result.registrations.length, approved: 'allowed-once', opened: 'A', alertMenuWidth: Math.round(alertLayout.menu.width), paneWidth: Math.round(alertLayout.page.width) }))
} finally {
  await browser.close()
}
