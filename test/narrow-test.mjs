import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'
const { React, jsxRuntime } = resolveReact()
const src0 = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const src = src0.replace("    return {\n      inject: ['slots', 'locale'],", "    globalThis.__boardInternals = { SessionRow }\n    return {\n      inject: ['slots', 'locale'],")
let loaded
globalThis.window = { __ModuleLoader__: { load (mod) { loaded = mod } } }
const hooks = { useState: init => [typeof init === 'function' ? init() : init, () => {}], useRef: init => ({ current: init }), useEffect: () => {}, useMemo: fn => fn(), useCallback: fn => fn, useReducer: (r, i) => [r(i, {type:'init'}), () => {}] }
const ReactShim = { createElement: React.createElement, Fragment: React.Fragment, ...hooks }
const fakeRequire = name => { if (name === 'react') return ReactShim; if (name === 'react/jsx-runtime') return jsxRuntime; throw new Error(name) }
;(0, eval)(src)
const run = loaded.factory(fakeRequire, {})
const t = key => key
const row = { id: 'A', title: 'alpha-task', cwd: '/w', updatedAt: 1000, priority: 0, status: { running: true }, extras: undefined, running: true, waiting: false, unread: false }
const sched = { runMsOf: () => 2500 }
const render = narrow => {
  const tree = globalThis.__boardInternals.SessionRow({ row, rank: 1, current: false, expanded: false, onToggle: () => {}, onOpen: () => {}, sched, t, query: '', narrow })
  const texts = []
  const walk = n => { if (n === null || n === undefined || typeof n === 'boolean') return; if (typeof n === 'string' || typeof n === 'number') { texts.push(String(n)); return }; if (Array.isArray(n)) { n.forEach(walk); return }; if (n.props && n.props.children !== undefined) walk(n.props.children) }
  walk(tree)
  return texts
}
const wide = render(false)
const slim = render(true)
console.log('wide has rank:', wide.includes('#1'), '| wide has runtime:', wide.some(x => x.includes('⏱')))
console.log('narrow has rank:', slim.includes('#1'), '(expect false) | narrow has runtime:', slim.some(x => x.includes('⏱')), '(expect false)')
console.log('narrow keeps title:', slim.includes('alpha-task'), '| wide pill:', wide.includes('statusRunning'), '| narrow pill:', slim.includes('statusRunning'), '| slim:', JSON.stringify(slim.slice(0,8)))
