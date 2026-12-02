import { assert, mockHost, mount, test } from 'orca/testing'
import { ALL_STATES, asChat, DEMO } from './fixtures'
import { toRows } from './logic'
import * as panel from './panel'

test('one row per chat, worst first, unknown shown as unknown with its reason', async () => {
  const host = mockHost({ requests: { 'watch.get': () => ALL_STATES } })
  const view = await mount(panel, { host })
  const text = view.findAll({ type: 'Text' }).map((t) => t.text).join('\n')
  assert.ok(text.indexOf('Refactor the parser') < text.indexOf('Plan the database migration'), 'sorted as the worker sends')
  assert.match(text, /872k \/ 1M/)
  assert.match(text, /unknown: estimate without a window/)
  assert.match(text, /unknown: compaction, reset or model change/)
  assert.match(text, /unknown: no reading yet/)
  assert.match(text, /estimate 6s ago/)
  assert.match(text, /past hard · claude · opus-5-5 · report 12s ago\n/)
  assert.match(text, /past soft · claude · opus-5-5 · report 1m ago\n/)
  assert.match(text, /\nclaude · sonnet-5-5 · report 5m ago/, 'near soft: no word')
  assert.match(text, /10 chats · soft 70% · hard 85% of each window/)
  assert.ok(!/ 0 \/ /.test(text), 'unknown is never shown as zero')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('each bar has a text alternative with the numbers and the limits', () => {
  assert.equal(panel.barLabel(ALL_STATES.rows[0]),
    'Refactor the parser: 872k of 1M tokens, 87% of the window; soft limit 700k, hard limit 850k')
})

test('errors, a changed database and an empty Orca each show one clear line', async () => {
  const host = mockHost({ requests: { 'watch.get': () => ALL_STATES } })
  const view = await mount(panel, { host })
  await view.post('watch.changed', { ...ALL_STATES, error: "Orca's chat database could not be read: locked", rows: [] })
  assert.match(view.summary().join('\n'), /Nothing could be read/)
  await view.post('watch.changed', { ...ALL_STATES, rows: [], schema_problem: 'table journal_items is missing' })
  assert.match(view.summary().join('\n'), /Orca's database changed/)
  await view.post('watch.changed', { ...ALL_STATES, settings_error: "The plugin's settings could not be read (refused); using the defaults." })
  assert.match(view.summary().join('\n'), /Settings not read/)
  await view.post('watch.changed', { ...ALL_STATES, rows: [], note: 'Orca has not saved a chat on this computer yet.' })
  assert.match(view.summary().join('\n'), /No open agent chats/)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('token count: the header says so, a small window says its limits are above it, past hard still shows', async () => {
  const limits = { by: 'tokens' as const, softPercent: 70, hardPercent: 85, softTokens: 140_000, hardTokens: 170_000 }
  const rows = toRows([
    { ...asChat(DEMO[0]), used_tokens: 180_000 },
    { ...asChat(DEMO[4]), window_tokens: 100_000, used_tokens: 61_000 }
  ], limits)
  const host = mockHost({ requests: { 'watch.get': () => ({ ...ALL_STATES, limits, rows, limit_problems: ['Soft limit (tokens) is 0, which cannot mean "no limit" here; using 140,000.'] }) } })
  const view = await mount(panel, { host })
  const text = view.findAll({ type: 'Text' }).map((t) => t.text).join('\n')
  assert.match(text, /2 chats · soft 140k · hard 170k tokens/)
  assert.match(text, /past hard · claude · opus-5-5 · report 12s ago/)
  assert.match(text, /codex · estimate 1h ago · limits above this 100k window/)
  assert.match(view.summary().join('\n'), /Limit settings not usable/)
  assert.equal(panel.barLabel(rows[1]), 'Review the cache change: 61k of 100k tokens, 61% of the window; soft limit 140k, hard limit 170k (limits above this 100k window)')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
