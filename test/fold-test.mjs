// Host-side foldSession: summary/outline/messages/usage from a session snapshot.
import assert from 'node:assert/strict'
import { foldSession } from '../index.js'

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
]
for (let index = 0; index < 14; index += 1) {
  events.push({ type: 'user/message', time: base + 10_000 + index, data: { content: [{ type: 'text', text: `extra ${index}` }] } })
}

const snapshot = { events }
const folded = foldSession(snapshot)

let passes = 0
let total = 0
const check = (name, ok) => { total += 1; if (ok) passes += 1; else console.error('not ok:', name) }

check('summary keeps first prompt', folded.summary === 'first prompt')
check('lastAnswer keeps newest assistant', folded.lastAnswer === 'answer two')
check('messageCount counts user turns', folded.messageCount === 16)
check('turnCount counts user prompts after compaction', typeof folded.turnCount === 'number' && folded.turnCount === 16)
check('outline keeps 14 turns', folded.outline.length === 14)
check('usage sums input', folded.usage.input === 150)
check('usage sums output', folded.usage.output === 30)
check('usage total sums', folded.usage.total === 225)
check('messages kept to 12', folded.messages.length === 12)
check('messages are oldest→newest tail', folded.messages[folded.messages.length - 1].text === 'extra 13')

// Subagent-origin blank sessions and snapshot without events must not throw.
assert.equal(foldSession({ events: [] }).messageCount, 0)
assert.equal(foldSession({}).messages.length, 0)

console.log(JSON.stringify({ passes, total }))
process.exit(passes === total ? 0 : 1)
