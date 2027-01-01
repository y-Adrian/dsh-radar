// Host-side foldSession: summary/outline/messages/usage from a session snapshot.
import assert from 'node:assert/strict'
import { collectSearchItems, foldSession } from '../index.js'

const base = Date.now() - 60_000
const events = [
  { type: 'user/message', time: base, data: { content: [{ type: 'text', text: 'first prompt' }] } },
  { type: 'assistant/message', time: base + 1000, data: {
    message: { content: [{ type: 'reasoning', text: 'think' }, { type: 'text', text: 'answer one' }] },
    usage: { uncachedInputTokens: 100, outputTokens: 20, cacheReadTokens: 40, cacheWriteTokens: 5, totalTokens: 165 },
  } },
  { type: 'tool/call', time: base + 2000, data: { callId: 'c1', name: 'Bash', arguments: '{"command":"ls"}' } },
  { type: 'user/message', time: base + 3000, data: { content: [{ type: 'text', text: 'second prompt' }] } },
  { type: 'assistant/message', time: base + 4000, data: {
    message: { content: [{ type: 'text', text: 'answer two' }] },
    usage: { uncachedInputTokens: 50, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 60 },
  } },
  { type: 'ignorable', time: base + 5000, data: { kind: 'x' } },
  // DSH v4 logs framework context as synthetic user/message events.
  { type: 'user/message', time: base + 5100, data: {
    source: { kind: 'time-context' },
    content: [{ type: 'text', text: '<system-reminder>Time sampled while preparing turn 1.</system-reminder>' }],
  } },
  { type: 'user/message', time: base + 5200, data: {
    source: { kind: 'plugin:memsearch' },
    content: [{ type: 'text', text: '[memsearch] Recall available if needed.' }],
  } },
  { type: 'user/message', time: base + 5300, ignorable: true, data: {
    content: [{ type: 'text', text: 'ignored user record' }],
  } },
]
for (let index = 0; index < 14; index += 1) {
  events.push({ type: 'user/message', time: base + 10_000 + index, data: { content: [{ type: 'text', text: `extra ${index}` }] } })
}
events.push({ type: 'user/message', time: base + 20_000, data: {
  source: { kind: 'user' },
  content: [{ type: 'text', text: 'latest from user' }],
} })
events.push({ type: 'user/message', time: base + 21_000, data: {
  source: { kind: 'runtime-context' },
  content: [{ type: 'text', text: 'Current working directory: /work' }],
} })

const snapshot = { events }
const folded = foldSession(snapshot)

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }

check('summary shows latest user prompt', folded.summary === 'latest from user')
check('firstPrompt still keeps first prompt', folded.firstPrompt === 'first prompt')
check('latestPrompt exposes latest user prompt', folded.latestPrompt === 'latest from user')
check('lastAnswer keeps newest assistant', folded.lastAnswer === 'answer two')
check('messageCount counts only real user turns', folded.messageCount === 17)
check('turnCount counts only real user prompts after compaction', typeof folded.turnCount === 'number' && folded.turnCount === 17)
check('outline keeps 14 turns', folded.outline.length === 14)
check('outline ends with latest user prompt', folded.outline[folded.outline.length - 1].prompt === 'latest from user')
check('usage sums input', folded.usage.input === 150)
check('usage sums output', folded.usage.output === 30)
check('usage total sums', folded.usage.total === 225)
check('messages kept to 12', folded.messages.length === 12)
check('messages are oldest→newest tail', folded.messages[folded.messages.length - 1].text === 'latest from user')
check('messages exclude synthetic context', !folded.messages.some(message => message.text.includes('system-reminder') || message.text.includes('[memsearch]')))
check('outline excludes synthetic context', !folded.outline.some(turn => turn.prompt.includes('Time sampled') || turn.prompt.includes('[memsearch]')))

const corpus = collectSearchItems(snapshot)
check('search keeps real user prompts', corpus.some(item => item.role === 'user' && item.text === 'latest from user'))
check('search excludes synthetic context', !corpus.some(item => item.text.includes('system-reminder') || item.text.includes('[memsearch]') || item.text === 'ignored user record'))
check('search turn numbers count only real prompts', corpus.filter(item => item.role === 'user').length === 17 && corpus.filter(item => item.role === 'user').at(-1).turn === 17)

// Subagent-origin blank sessions and snapshot without events must not throw.
assert.equal(foldSession({ events: [] }).messageCount, 0)
assert.equal(foldSession({}).messages.length, 0)
const answerOnly = foldSession({ events: [
  { type: 'assistant/message', time: base, data: { message: { content: [{ type: 'text', text: 'only answer' }] } } },
] })
assert.equal(answerOnly.summary, 'only answer')
assert.equal(answerOnly.latestPrompt, '')

console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
