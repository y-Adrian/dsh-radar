// Inline `ask_user_question` answering: options, free-text fallback, batch shape.
import fs from 'node:fs'
import { resolveReact } from './react-env.mjs'

const { React, jsxRuntime } = resolveReact()

let slots = []
let hookIndex = 0
const shim = {
  createElement: React.createElement,
  Fragment: React.Fragment,
  useRef (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = { current: init }; return slots[i] },
  useState (init) { const i = hookIndex++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useEffect () {},
  useMemo (fn) { hookIndex++; return fn() },
  useCallback (fn) { hookIndex++; return fn() },
}
const fakeReact = { ...React, ...shim }
const fakeRequire = name => {
  if (name === 'react') return fakeReact
  if (name === 'react/jsx-runtime') return jsxRuntime
  throw new Error('unexpected require ' + name)
}
globalThis.window = { __ModuleLoader__: { load (mod) { globalThis.loaded = mod } }, addEventListener () {}, removeEventListener () {} }
globalThis.document = { addEventListener () {}, removeEventListener () {} }
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}

let src = fs.readFileSync(new URL('../client.js', import.meta.url).pathname, 'utf8')
src = src.replace("    return {\n      inject: ['slots', 'locale'],", "    globalThis.__boardInternals = { QuestionEntry }\n    return {\n      inject: ['slots', 'locale'],")
;(0, eval)(src)
const run = globalThis.loaded.factory(fakeRequire, {})
run.apply({
  slots: { inject (n, f) { f() }, register () {} },
  locale: { register () {}, bind: () => key => key },
  get: () => undefined,
  effect: fn => run.effects.push(fn),
})
const { QuestionEntry } = globalThis.__boardInternals
const t = key => key

let captured = null
const pending = {
  kind: 'question',
  key: 'question:A:c1',
  sessionId: 'A',
  questions: [
    { id: 'q1', question: '选哪个方案？', options: [{ label: '方案A', description: '更快' }, { label: '方案B' }] },
    { id: 'q2', question: '补充说明？', options: [] },
  ],
  answer: async payload => { captured = payload },
}
const render = () => {
  hookIndex = 0
  return QuestionEntry({ t, row: { id: 'A' }, pending, onOpen () {} })
}
const collect = node => {
  const texts = []
  const buttons = []
  const inputs = []
  const visit = n => {
    if (n === null || n === undefined || typeof n === 'boolean') return
    if (typeof n === 'string' || typeof n === 'number') { texts.push(String(n)); return }
    if (Array.isArray(n)) { n.forEach(visit); return }
    if (n.type === 'button') buttons.push(n)
    if (n.type === 'input') inputs.push(n)
    if (n.props && n.props.children !== undefined) visit(n.props.children)
  }
  visit(node)
  return { texts, buttons, inputs }
}

let out = collect(render())
const flat = out.texts.join(' | ')
console.log('pill + questions rendered:', flat.includes('statusQuestion'), flat.includes('选哪个方案？'), flat.includes('补充说明？'))
console.log('option buttons:', out.buttons.filter(b => ['方案A', '方案B'].includes(b.props.children)).length, '(expect 2)')
const submitBtn = () => out.buttons.find(b => String(b.props.children).includes('questionSubmit'))
console.log('submit disabled while unanswered:', submitBtn().props.disabled === true)

const optionA = out.buttons.find(b => b.props.children === '方案A')
optionA.props.onClick({ stopPropagation () {} })
out = collect(render())
console.log('after pick A, submit disabled:', submitBtn().props.disabled === true)

const input = out.inputs[1]
input.props.onChange({ target: { value: '  先跑 A 再补 ' } })
out = collect(render())
console.log('after custom text, submit enabled:', submitBtn().props.disabled === false)
submitBtn().props.onClick({ stopPropagation () {} })
await new Promise(r => setTimeout(r, 0))
console.log('captured batch:', JSON.stringify(captured))
const ok = captured !== null
  && captured.answers.length === 2
  && captured.answers[0].id === 'q1' && captured.answers[0].selected.join() === '方案A' && captured.answers[0].custom === undefined
  && captured.answers[1].id === 'q2' && captured.answers[1].custom === '先跑 A 再补'

// Multi-select toggles rather than replacing.
slots = []
hookIndex = 0
const multi = { ...pending, questions: [{ id: 'm1', question: '同时选？', multiSelect: true, options: [{ label: 'x' }, { label: 'y' }] }], answer: async () => {} }
const mrender = () => { hookIndex = 0; return collect(QuestionEntry({ t, row: { id: 'A' }, pending: multi, onOpen () {} })) }
let mout = mrender()
const bx = () => mout.buttons.find(b => b.props.children === 'x')
const by = () => mout.buttons.find(b => b.props.children === 'y')
bx().props.onClick({ stopPropagation () {} })
mout = mrender()
by().props.onClick({ stopPropagation () {} })
mout = mrender()
const msubmit = mout.buttons.find(b => String(b.props.children).includes('questionSubmit'))
const multiOk = bx().props.style.fontWeight === 600 && by().props.style.fontWeight === 600
console.log('multi-select both selected style on:', multiOk)

if (!ok || multiOk !== true) { console.error('FAIL question-entry'); process.exit(1) }
console.log('PASS question-entry')
