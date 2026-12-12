import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'
const { React, jsxRuntime } = resolveReact()
const src = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
let loaded
globalThis.window = { __ModuleLoader__: { load (mod) { loaded = mod } }, localStorage: { getItem: () => null, setItem: () => {} } }
const hooks = { useState: init => [typeof init === 'function' ? init() : init, () => {}], useRef: init => ({ current: init }), useEffect: () => {}, useMemo: fn => fn(), useCallback: fn => fn }
const ReactShim = { createElement: React.createElement, Fragment: React.Fragment, ...hooks }
const fakeRequire = name => { if (name === 'react') return ReactShim; if (name === 'react/jsx-runtime') return jsxRuntime; throw new Error(name) }
;(0, eval)(src)
const run = loaded.factory(fakeRequire, {})
const registrations = {}
const scope = { effect () {}, inject (names, fn) { fn(scope) }, sidebarRightTabs: { register () {} } }
const ctx = {
  slots: {
    inject (name, register) {
      if (name === 'main') throw new Error('wrong shape')

      register()
    },
    register (def, component) { registrations[def.name] = { def, component } },
  },
  locale: { register () {}, bind: () => key => key },
  get: () => undefined,
  effect: () => {},
  inject: (names, fn) => fn(scope),
}
let threw = false
try { run.apply(ctx) } catch { threw = true }
console.log('mount survives a broken slot:', threw === false)
console.log('sidebar tab still mounted:', registrations['sidebar.right.pane.tab'] !== undefined)
console.log('overlays still mounted:', registrations['shell.overlay'] !== undefined)
const tab = registrations['sidebar.right.pane.tab'].component
const tree = tab({ t: key => key, openSession: () => {}, sessionId: 'A' })
const texts = []
const walk = n => { if (n === null || n === undefined || typeof n === 'boolean') return; if (typeof n === 'string' || typeof n === 'number') { texts.push(String(n)); return }; if (Array.isArray(n)) { n.forEach(walk); return }; if (n.props && n.props.children !== undefined) walk(n.props.children) }
walk(tree)
console.log('missing hooks render a clear message:', texts.includes('unsupported'))
