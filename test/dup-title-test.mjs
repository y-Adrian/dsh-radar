import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()

const src = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
let loaded
const fakeRequire = name => {
  if (name === 'react') return React
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
globalThis.window = { __ModuleLoader__: { load (mod) { loaded = mod } } }
// stub intervals so the CFS timer does not keep the process alive
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
const slots = []
let slotIndex = 0
const hookOverrides = {
  useState: init => {
    const index = slotIndex++
    if (!(index in slots)) slots[index] = typeof init === 'function' ? init() : init
    return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value }]
  },
  useMemo: fn => { slotIndex++; return fn() },
  useEffect: () => { slotIndex++ },
  useRef: init => { const index = slotIndex++; if (!(index in slots)) slots[index] = { current: init }; return slots[index] },
  useCallback: fn => { slotIndex++; return fn },
}
for (const [key, value] of Object.entries(hookOverrides)) React[key] = value
;(0, eval)(src)
const factory = loaded.factory
const instance = { offsetWidth: 0, offsetHeight: 0 }
const run = factory(fakeRequire, instance)
const registrations = []
let dicts
const ctx = {
  slots: {
    inject (name, fn) { fn() },
    register (def, component) { registrations.push({ ...def, component }) },
  },
  locale: {
    register (ns, d) { dicts = d },
    bind: () => key => key,
  },
}
const scope = { effect (fn) { run.effects.push(fn) }, inject (names, fn) { fn(scope) }, sidebarRightTabs: { register () {} } }
run.inject = run.inject || []
const origInject = run.inject
run.inject = []
run.effects = []
run.apply({ ...ctx, get: () => undefined, inject: (names, fn) => fn(scope), effect: (fn) => run.effects.push(fn) })

const main = registrations.find(r => r.name === 'main' && r.key === 'session-board')
console.log('REG KEYS', registrations.map(r => Object.keys(r).join('+')))
if (!main) { console.error('NO MAIN REG'); process.exit(1) }

let hookIndex = 0
const hooks = {
  useState (init) { return typeof init === 'function' ? init() : init },
  useMemo (fn) { return fn() },
  useEffect () {},
  useRef (init) { return { current: init } },
  useCallback (fn) { return fn },
}
const shim = {
  h: React.createElement, createElement: React.createElement, Fragment: React.Fragment,
  useState: hooks.useState, useMemo: hooks.useMemo, useEffect: hooks.useEffect,
  useRef: hooks.useRef, useCallback: hooks.useCallback,
}

const t = key => (dicts && dicts.zh && dicts.zh[key] !== undefined ? dicts.zh[key] : key)
const sessions2 = {
  phase: 'ready',
  ids: ['A', 'E', 'A'],
  byId: {
    A: { displayTitle: 'same-title', cwd: '/w', updatedAt: 1000, blank: false },
    E: { displayTitle: 'same-title', cwd: '/w', updatedAt: 2000, blank: false },
  },
}
const statuses2 = new Map([['A', { running: true }], ['E', { running: true }]])
const props2 = { t, useSessions: sel => sel(sessions2), useSessionStatus: sel => sel(statuses2), openSession: () => {}, sessionId: 'A' }
const tree2 = main.component(props2)
const texts2 = []
const walk2 = node => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') { texts2.push(String(node)); return }
  if (Array.isArray(node)) { node.forEach(walk2); return }
  if (typeof node.type === 'function') { walk2(node.type(node.props)); return }
  if (node.props && node.props.children !== undefined) walk2(node.props.children)
}
walk2(tree2)
const titles = texts2.filter(x => x.includes('same-title'))
console.log('TITLES:', JSON.stringify(titles))
console.log('distinct:', new Set(titles).size, '(expect 2) | rows:', titles.length, '(expect 2: id dedupe)')
