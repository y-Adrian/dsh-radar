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
