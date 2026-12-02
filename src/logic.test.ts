import { assert, test } from 'orca/testing'
import { ALL_STATES, row } from './fixtures'
import { chatLimits, crossings, DEFAULT_LIMITS, fmtAge, fmtTokens, level, markSegments, readLimits, statusItem, toRows, usedPercent } from './logic'

test('formats tokens and ages', () => {
  assert.equal(fmtTokens(null), '–')
  assert.equal(fmtTokens(950), '950')
  assert.equal(fmtTokens(450_000), '450k')
  assert.equal(fmtTokens(1_000_000), '1M')
  assert.equal(fmtAge(null), 'age unknown')
  assert.equal(fmtAge(59), '59s ago')
  assert.equal(fmtAge(125), '2m ago')
  assert.equal(fmtAge(7200), '2h ago')
})

test('limits come from the settings, each falling back to its default', () => {
  assert.deepEqual(readLimits({}), DEFAULT_LIMITS)
  assert.deepEqual(readLimits({ softPercent: 60, hardPercent: 80, softTokens: 450_000, hardTokens: 550_000 }),
    { softPercent: 60, hardPercent: 80, softTokens: 450_000, hardTokens: 550_000 })
  assert.deepEqual(readLimits({ softPercent: 'x', hardPercent: 0, softTokens: -1, hardTokens: 1.5 }), DEFAULT_LIMITS)
  assert.equal(readLimits({ softPercent: 95, hardPercent: 80 }).softPercent, 80, 'soft never above hard')
})

test('a chat\'s limits: the lower of the window share and the token cap; none without either', () => {
  assert.deepEqual(chatLimits(1_000_000, DEFAULT_LIMITS), { soft: 700_000, hard: 850_000 })
  assert.deepEqual(chatLimits(200_000, DEFAULT_LIMITS), { soft: 140_000, hard: 170_000 })
  const caps = { ...DEFAULT_LIMITS, softTokens: 450_000, hardTokens: 550_000 }
  assert.deepEqual(chatLimits(1_000_000, caps), { soft: 450_000, hard: 550_000 })
  assert.deepEqual(chatLimits(200_000, caps), { soft: 140_000, hard: 170_000 }, 'a small window wins over the caps')
  assert.deepEqual(chatLimits(null, DEFAULT_LIMITS), { soft: null, hard: null }, 'unknown window, no caps: no marks')
  assert.deepEqual(chatLimits(null, caps), { soft: 450_000, hard: 550_000 }, 'unknown window: the caps still apply')
  assert.deepEqual(chatLimits(1_000_000, { ...DEFAULT_LIMITS, softTokens: 900_000 }), { soft: 700_000, hard: 850_000 })
  assert.deepEqual(chatLimits(1_000_000, { ...DEFAULT_LIMITS, hardTokens: 500_000 }), { soft: 500_000, hard: 500_000 }, 'soft never above hard')
})

test('levels and order: nearest its hard limit first, unknown last', () => {
  assert.equal(level(null, 1, 2), 'unknown')
  assert.equal(level(5, null, null), 'nolimits')
  assert.equal(level(850, 700, 850), 'over')
  assert.equal(level(700, 700, 850), 'warn')
  assert.equal(level(630, 700, 850), 'near')
  assert.equal(level(629, 700, 850), 'ok')
  const names = ALL_STATES.rows.map((r) => r.name)
  assert.deepEqual(names.slice(0, 3), ['Refactor the parser', 'Write the release notes', 'Fix the flaky login test'])
  assert.ok(ALL_STATES.rows.slice(-4).every((r) => r.level === 'unknown'))
  const [a, b] = toRows([{ ...row({ session_id: 'x' }), used_tokens: 10, window_tokens: null }, { ...row({ session_id: 'y' }), used_tokens: 10 }], DEFAULT_LIMITS)
  assert.deepEqual([a.session_id, a.level, b.level], ['y', 'ok', 'nolimits'], 'a reading without limits sorts after one with')
})

test('one notification per soft crossing, re-armed only by a reading below soft', () => {
  const told = new Set<string>()
  const at = (lv: 'ok' | 'near' | 'warn' | 'over' | 'unknown') => [row({ session_id: 's', used_tokens: lv === 'unknown' ? null : 1, level: lv })]
  assert.equal(crossings(told, at('near')).length, 0)
  assert.equal(crossings(told, at('warn')).length, 1)
  assert.equal(crossings(told, at('warn')).length, 0, 'same crossing, next reading')
  assert.equal(crossings(told, at('over')).length, 0, 'soft to hard is the same crossing')
  assert.equal(crossings(told, at('unknown')).length, 0, 'unknown does not re-arm')
  assert.equal(crossings(told, at('over')).length, 0)
  assert.equal(crossings(told, at('ok')).length, 0, 'back below soft re-arms')
  assert.equal(crossings(told, at('warn')).length, 1, 'a new crossing tells again')
})

test('marks sit at soft and hard; unknown draws no bar, never zero', () => {
  const kinds = (r: ReturnType<typeof row>) => markSegments(r).map((m) => [m.kind, m.width])
  assert.deepEqual(kinds(row({ session_id: 'b', used_tokens: 100_000 })), [['track', 70], ['soft', 0], ['track', 15], ['hard', 0], ['track', 15]])
  assert.deepEqual(markSegments(row({ session_id: 'u', level: 'unknown' })), [])
  assert.equal(usedPercent(row({ session_id: 'u', level: 'unknown' })), null)
  assert.equal(usedPercent(row({ session_id: 'o', used_tokens: 1_200_000 })), 100)
  assert.deepEqual(kinds(row({ session_id: 'n', used_tokens: 3, soft: null, hard: null })), [['track', 100]])
})

test('status bar shows the worst chat only, in Orca tones', () => {
  const item = statusItem(ALL_STATES.rows, null)
  assert.equal(item.tone, 'danger')
  assert.equal(item.text, 'Refactor the parser 872k / 850k · past hard')
  assert.equal(statusItem(ALL_STATES.rows.slice(1), null).text, 'Write the release notes 742k / 850k · past soft')
  assert.equal(statusItem(ALL_STATES.rows.slice(2), null).text, 'Fix the flaky login test 655k / 850k')
  const changed = statusItem([], null, 'table journal_items is missing')
  assert.equal(changed.text, 'Context: unavailable')
  assert.equal(changed.tooltip, "Context Watch: Orca's database changed (table journal_items is missing)")
  assert.equal(statusItem([], null).text, 'Context: –')
  assert.equal(statusItem(ALL_STATES.rows.slice(-4), null).text, 'Context: –', 'unknown rows are not a worst')
  assert.equal(statusItem([], 'boom').tooltip, 'boom')
  assert.equal(statusItem(ALL_STATES.rows.slice(1), null).tone, 'warning')
  assert.equal(statusItem(ALL_STATES.rows.slice(2), null).tone, 'neutral')
})
