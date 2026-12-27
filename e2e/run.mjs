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

  assert.deepEqual(errors, [], 'page errors: ' + errors.join('; '))
  console.log(JSON.stringify({ ok: true, moduleId: result.moduleId, registrations: result.registrations.length, approved: 'allowed-once', opened: 'A' }))
} finally {
  await browser.close()
}
