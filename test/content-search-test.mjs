// Host-side full-text corpus + matcher for cross-session content search.
import assert from 'node:assert/strict'
import { collectSearchItems, searchItems } from '../index.js'

const long = 'lorem ipsum '.repeat(60) + 'needle in the haystack ' + 'tail '.repeat(40)
const snapshot = {
  events: [
    { type: 'user/message', time: 10, data: { content: [{ type: 'text', text: 'Fix the login page bug' }] } },
    { type: 'assistant/message', time: 20, data: { message: { content: [{ type: 'reasoning', text: 'hidden thoughts' }, { type: 'text', text: long }] } } },
    { type: 'ignorable', data: { content: [{ type: 'text', text: 'needle ignorable' }] } },
    { type: 'user/message', time: 30, data: { content: [{ type: 'text', text: 'Another prompt about NEEDLE and deployment' }] } },
    { type: 'assistant/message', time: 40, data: { message: { content: [{ type: 'text', text: 'Deployed successfully.' }] } } },
  ],
}

const items = collectSearchItems(snapshot)
assert.equal(items.length, 4, 'one item per user/assistant message (ignorable excluded)')
assert.equal(items[0].role, 'user')
assert.equal(items[0].turn, 1)
assert.equal(items[1].role, 'assistant')
assert.equal(items[1].turn, 1)
assert.ok(items[1].text.indexOf('hidden thoughts') === -1, 'reasoning blocks are not indexed')
assert.ok(items[1].text.length > 600, 'full answer kept, not the 160-char timeline clip')
assert.equal(items[2].turn, 2)

const one = searchItems(items, 'login')
assert.equal(one.total, 1)
assert.equal(one.hits.length, 1)
assert.equal(one.hits[0].role, 'user')
assert.ok(one.hits[0].snippet.toLowerCase().includes('login'))

const both = searchItems(items, 'needle')
assert.equal(both.hits.length, 2, 'case-insensitive, one hit per matching message')
assert.equal(both.total, 2, 'counts occurrences in every matching message')
assert.equal(both.hits[1].role, 'user')

const andMatch = searchItems(items, 'needle deployment')
assert.equal(andMatch.hits.length, 1, 'all tokens must appear in the same message')
assert.equal(andMatch.hits[0].role, 'user')

const none = searchItems(items, 'unfindable')
assert.equal(none.hits.length, 0)
assert.equal(none.total, 0)

const capped = searchItems(items, 'needle', 1)
assert.equal(capped.hits.length, 1, 'limit caps snippets, total still counts all')
assert.equal(capped.total, 2)

const longSnippet = searchItems(items, 'haystack').hits[0].snippet
assert.ok(longSnippet.startsWith('…') && longSnippet.endsWith('…'), 'long text is trimmed with ellipses')
assert.ok(longSnippet.length < 200, 'snippet stays short')

assert.deepEqual(searchItems(items, '   '), { hits: [], total: 0 })
assert.deepEqual(searchItems([], 'x'), { hits: [], total: 0 })

console.log('PASS content search corpus + matcher')
