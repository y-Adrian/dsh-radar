// Cross-session memory for the right-Sidebar board.
// DSH persists the sidebar layout per session, so the plugin keeps one global
// preference (`dsh-radar:board-on`) and follows `sidebarRight.mounted` /
// `sidebarRight.openTabs`: once turned on the board is reopened in every
// session, and closing it turns the preference off for good.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()
const src = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
const store = new Map()
const localStorage = {
  getItem: key => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key),
}
let timerId = 0
const timers = new Map()
globalThis.window = {
  __ModuleLoader__: { load (mod) { globalThis.__loadedModule = mod } },
  localStorage,
  setTimeout (fn) { const id = ++timerId; timers.set(id, fn); return id },
  clearTimeout (id) { timers.delete(id) },
  addEventListener () {}, removeEventListener () {},
}
globalThis.document = { addEventListener () {}, removeEventListener () {}, hidden: false }

function flushTimers () {
  let guard = 0
  while (timers.size && guard < 200) {
    guard += 1
    const [id, fn] = [...timers][0]
    timers.delete(id)
    fn()
  }
}

let loaded
;(0, eval)(src)
loaded = globalThis.__loadedModule
const hooks = {
  useState: init => [typeof init === 'function' ? init() : init, () => {}],
  useRef: init => ({ current: init }), useEffect: () => {}, useMemo: fn => fn(), useCallback: fn => fn(),
}
const ReactShim = { createElement: React.createElement, Fragment: React.Fragment, ...hooks }
const fakeRequire = name => {
  if (name === 'react') return ReactShim
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
const instance = loaded.factory(fakeRequire, {})

const snap = initial => {
  let value = initial
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
    set: next => { value = next; for (const fn of [...listeners]) fn() },
  }
}

const mounted = snap('A')
const openTabs = snap([])
const calls = []
const state = { failures: 0, isOpen: sessionId => openTabs.getSnapshot().some(tab => tab.sessionId === sessionId && tab.kind === 'radar') }
const boardTab = sessionId => ({ sessionId, tabId: 't-' + sessionId, kind: 'radar', contentId: 'dsh-radar-board' })
const right = {
  mounted,
  openTabs,
  openTab (kind) {
    calls.push(kind)
    if (state.failures > 0) { state.failures -= 1; throw new Error('sidebarRight: no session surface is mounted') }
    const sessionId = mounted.getSnapshot()
    if (!state.isOpen(sessionId)) openTabs.set([...openTabs.getSnapshot(), boardTab(sessionId)])
  },
}

const registrations = {}
const locale = {
  register () {},
  bind: () => key => key,
}
const scope = {
  effect (fn) { return fn() },
  inject (names, fn) { fn(scope) },
  sidebarRightTabs: { register () { return () => {} } },
  sidebarRight: right,
}
const ctx = {
  get: name => (name === 'sidebarRight' ? right : name === 'locale' ? locale : undefined),
  effect: fn => { fn() },
  inject: (names, fn) => fn(scope),
  slots: {
    inject: (name, fn) => fn(),
    register: (def, component) => { registrations[def.name] = { def, component } },
  },
}
instance.apply(ctx)
const readBoardOn = () => { const raw = store.get('dsh-radar:board-on'); return raw === '1' ? true : raw === '0' ? false : null }

const expect = (cond, label) => { console.log((cond ? 'ok   ' : 'FAIL ') + label); if (!cond) process.exitCode = 1 }

expect(readBoardOn() === null, 'fresh profile: preference unset')
expect(calls.length === 0, 'fresh profile: board not auto-opened')
expect(mounted.getSnapshot() === 'A', 'initial mounted session is A')

// 1. The header chip turns the board on (and opens it in the current session).
const header = registrations['conversation.session.header.actions']
const headerInject = header.def.inject ? header.def.inject() : {}
headerInject.openSidebar()
expect(readBoardOn() === true, 'chip click stores the global on preference')
expect(state.isOpen('A'), 'chip click opens the board in session A')

// 2. Switching to another session reopens the board there.
mounted.set('B')
expect(state.isOpen('B'), 'switching to a new session opens the board there too')
expect(readBoardOn() === true, 'preference still on after switching')
const callsAfterB = calls.length

// 3. Closing the board in a session turns the preference off…
openTabs.set(openTabs.getSnapshot().filter(tab => !(tab.sessionId === 'B' && tab.kind === 'radar')))
expect(readBoardOn() === false, 'closing the board stores the off preference')

// 4. …so later sessions stay untouched.
mounted.set('C')
expect(!state.isOpen('C'), 'with preference off, a new session does not auto-open the board')

// 5. Opening the board from the Sidebar guide page turns it back on.
openTabs.set([...openTabs.getSnapshot(), boardTab('C')])
expect(readBoardOn() === true, 'opening the board by hand turns the preference back on')
mounted.set('D')
expect(state.isOpen('D'), 'after a manual open, new sessions get the board again')

// 6. Legacy profile: board open somewhere but no preference stored yet → on.
store.delete('dsh-radar:board-on')
mounted.set('E')
openTabs.set([...openTabs.getSnapshot(), boardTab('E')])
expect(readBoardOn() === true, 'existing board without preference migrates to on')

// 7. A freshly switched-to session may reject openTab until its store is
//    adopted; the retry timer must open the board a moment later.
state.failures = 2
mounted.set('G')
expect(!state.isOpen('G'), 'first attempts can fail while the session store is not adopted yet')
flushTimers()
expect(state.isOpen('G'), 'retry timer opens the board once the store is ready')

// 8. Another close turns it off for good (again).
openTabs.set(openTabs.getSnapshot().filter(tab => !(tab.sessionId === 'G' && tab.kind === 'radar')))
expect(readBoardOn() === false, 'second close stores off again')
mounted.set('H')
expect(!state.isOpen('H'), 'off again: session H stays without the board')
expect(calls.every(kind => kind === 'radar'), 'only the radar tab kind is ever opened')

console.log(process.exitCode ? 'FAIL sidebar-memory-test' : 'PASS sidebar-memory-test')
