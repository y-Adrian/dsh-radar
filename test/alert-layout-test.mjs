// Alert menu placement: the menu is portaled to <body> and positioned in
// viewport coordinates, clamped to the radar pane so a narrow right Sidebar
// cannot clip it.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const raw = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const ANCHOR = "    return {\n      inject: ['slots', 'locale'],"
const src = raw.replace(ANCHOR, `    globalThis.__alertLayoutInternals = { alertsMenuLayout, AlertsLayer }\n${ANCHOR}`)

let loaded
globalThis.window = {
  __ModuleLoader__: { load(mod) { loaded = mod } },
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener() {},
  removeEventListener() {},
}
globalThis.document = { addEventListener() {}, removeEventListener() {} }
;(0, eval)(src)
loaded.factory(name => {
  if (name === 'react') return React
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}, {})

const { alertsMenuLayout, AlertsLayer } = globalThis.__alertLayoutInternals
let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }
const near = (a, b) => Math.abs(a - b) < 0.001
const inside = (box, left, right) => box.left >= left - 0.001 && box.left + box.width <= right + 0.001

// 1. Narrow left-aligned pane (the reported right-Sidebar case, 278px wide).
{
  const box = alertsMenuLayout({ left: 240, right: 276, top: 16, bottom: 52 }, { left: 0, right: 278, top: 0, bottom: 720 }, 1280, 800)
  check('narrow pane stays within 8px margins', near(box.left, 8) && near(box.width, 262) && inside(box, 8, 270))
  check('narrow pane opens below the bell', box.top === 58 && box.bottom === null && near(box.maxHeight, 680))
}

// 2. Narrow pane anchored to the right edge of a wide desktop window.
{
  const box = alertsMenuLayout({ left: 1240, right: 1276, top: 16, bottom: 52 }, { left: 1002, right: 1280, top: 0, bottom: 720 }, 1280, 800)
  check('right-edge narrow pane clamps to pane', near(box.left, 1010) && near(box.width, 262) && inside(box, 1010, 1272))
  check('right-edge narrow pane is not clipped by 100vw', box.left + box.width <= 1272)
}

// 3. Wide pane keeps the full 320px menu, right-aligned to the bell.
{
  const box = alertsMenuLayout({ left: 1234, right: 1270, top: 20, bottom: 56 }, { left: 760, right: 1280, top: 0, bottom: 720 }, 1280, 800)
  check('wide pane keeps 320px width', near(box.width, 320) && near(box.left, 950) && inside(box, 768, 1272))
}

// 4. Phone-sized viewport clamps to the window.
{
  const box = alertsMenuLayout({ left: 304, right: 340, top: 60, bottom: 96 }, { left: 0, right: 375, top: 0, bottom: 667 }, 375, 667)
  check('mobile menu fits the viewport', near(box.left, 20) && near(box.width, 320) && inside(box, 8, 367))
  check('mobile max height uses available space', near(box.maxHeight, 557) && box.top === 102)
}

// 5. Very narrow pane shrinks further and stays inside.
{
  const box = alertsMenuLayout({ left: 150, right: 190, top: 10, bottom: 42 }, { left: 0, right: 200, top: 0, bottom: 600 }, 1280, 800)
  check('very narrow pane shrinks to pane width', near(box.width, 184) && near(box.left, 8) && inside(box, 8, 192))
}

// 6. Bell near the bottom flips above when below has less room.
{
  const box = alertsMenuLayout({ left: 240, right: 276, top: 690, bottom: 720 }, { left: 0, right: 278, top: 0, bottom: 720 }, 1280, 720)
  check('low bell flips the menu above', box.top === null && near(box.bottom, 36) && near(box.maxHeight, 676))
  check('above menu stays inside the viewport', near(720 - box.bottom - box.maxHeight, 8) && inside(box, 8, 270))
}

// 7. Do not flip when above is not actually roomier (short viewport).
{
  const box = alertsMenuLayout({ left: 240, right: 276, top: 150, bottom: 186 }, { left: 0, right: 278, top: 0, bottom: 400 }, 1280, 400)
  check('short viewport keeps the menu below with a smaller max height', box.top === 192 && box.bottom === null && near(box.maxHeight, 200))
}

// 8. Missing measurements (unit-test shims / first render) fall back to the window.
{
  const box = alertsMenuLayout(null, null, 1280, 720)
  check('fallback aligns to the window right edge', near(box.left, 952) && near(box.width, 320) && inside(box, 8, 1272))
  check('fallback starts below a nominal bell and caps height', box.top === 14 && near(box.maxHeight, 680))
  const zero = alertsMenuLayout({ right: 300, top: 10, bottom: 46 }, { left: 0, right: 0, top: 0, bottom: 0 }, 1000, 700)
  check('zero-sized pane falls back to the viewport', near(zero.width, 320) && inside(zero, 8, 992))
}

// 9. Pane extending past the window is clipped to the window before inset.
{
  const box = alertsMenuLayout({ right: 1390, top: 10, bottom: 46 }, { left: 1200, right: 1400, top: 0, bottom: 720 }, 1280, 720)
  check('off-screen pane edge is clamped to viewport', near(box.left, 1208) && near(box.width, 64) && inside(box, 1200, 1272))
}

// 10. Anchor outside the pane is clamped to the pane's inner edge.
{
  const box = alertsMenuLayout({ right: 500, top: 10, bottom: 46 }, { left: 600, right: 900, top: 0, bottom: 720 }, 1280, 720)
  check('out-of-pane anchor aligns inside pane left edge', near(box.left, 608) && near(box.width, 284) && inside(box, 608, 892))
}

// 11. Component: fallback when createPortal is unavailable still renders a dialog.
{
  const style = { left: '8px', width: '262px' }
  const node = AlertsLayer({ style, label: '提醒', children: '内容' })
  check('fallback AlertsLayer renders a labelled dialog', node !== null && node.type === 'div' && node.props.role === 'dialog' &&
    node.props['aria-label'] === '提醒' && node.props.style === style && node.props.children === '内容')
}

console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
