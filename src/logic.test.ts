import { assert, test } from 'orca/testing'
import { ALL_STATES, row } from './fixtures'
import { aboveWindow, chatLimits, crossings, DEFAULT_LIMITS, fmtAge, fmtTokens, level, levelWord, markSegments, readLimits, ruleText, statusItem, toRows, usedPercent } from './logic'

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

const lim = (settings: Record<string, unknown>) => readLimits(settings)

test('the two choices x window known, unknown, and smaller than the token limit', () => {
  const caps = { softTokens: 450_000, hardTokens: 550_000 }
  const cases: [string, Record<string, unknown>, number | null, { soft: number | null; hard: number | null }][] = [
    ['percent, 1M', {}, 1_000_000, { soft: 700_000, hard: 850_000 }],
    ['percent, unknown window: no marks', {}, null, { soft: null, hard: null }],
    ['percent, 200k', {}, 200_000, { soft: 140_000, hard: 170_000 }],
    ['percent with token limits, 1M: the lower of the two', caps, 1_000_000, { soft: 450_000, hard: 550_000 }],
    ['percent with token limits, unknown window', caps, null, { soft: 450_000, hard: 550_000 }],
    ['percent with token limits, 200k', caps, 200_000, { soft: 140_000, hard: 170_000 }],
    ['tokens, 1M', { limitBy: 'tokens', ...caps }, 1_000_000, { soft: 450_000, hard: 550_000 }],
    ['tokens, unknown window: still marks', { limitBy: 'tokens', ...caps }, null, { soft: 450_000, hard: 550_000 }],
    ['tokens, 200k: limits above the window', { limitBy: 'tokens', ...caps }, 200_000, { soft: 450_000, hard: 550_000 }]
  ]
  for (const [name, settings, window, want] of cases) {
    const { limits, problems } = lim(settings)
    assert.deepEqual(problems, [], name)
    assert.deepEqual(chatLimits(window, limits), want, name)
  }
  assert.deepEqual(chatLimits(1_000_000, lim({ limitBy: 'tokens' }).limits), { soft: 140_000, hard: 170_000 }, 'token 0 falls back to 140k / 170k')
})

test('0.2.0 settings keep 0.2.0 limits after the update, limitBy never set or filled with its default', () => {
  // Orca merges declared defaults into settings.get, so an updated 0.2.0 user arrives with limitBy 'percent' or, on an older host, none.
  // Expected numbers: 0.2.0's own readLimits + chatLimits (commit 99d9a4c), run under Orca's Node on 1M / 272k / 200k / unknown windows.
  const v020: [string, Record<string, number>, { soft: number | null; hard: number | null }[]][] = [
    ['no caps', {}, [{ soft: 700_000, hard: 850_000 }, { soft: 190_400, hard: 231_200 }, { soft: 140_000, hard: 170_000 }, { soft: null, hard: null }]],
    ['caps 450k / 550k', { softTokens: 450_000, hardTokens: 550_000 }, [{ soft: 450_000, hard: 550_000 }, { soft: 190_400, hard: 231_200 }, { soft: 140_000, hard: 170_000 }, { soft: 450_000, hard: 550_000 }]],
    ['hard 500k cap only', { hardTokens: 500_000 }, [{ soft: 500_000, hard: 500_000 }, { soft: 190_400, hard: 231_200 }, { soft: 140_000, hard: 170_000 }, { soft: null, hard: 500_000 }]],
    ['hard % 60 only', { hardPercent: 60 }, [{ soft: 600_000, hard: 600_000 }, { soft: 163_200, hard: 163_200 }, { soft: 120_000, hard: 120_000 }, { soft: null, hard: null }]],
    ['85 / 85', { softPercent: 85, hardPercent: 85 }, [{ soft: 850_000, hard: 850_000 }, { soft: 231_200, hard: 231_200 }, { soft: 170_000, hard: 170_000 }, { soft: null, hard: null }]],
    ['caps 500k / 500k', { softTokens: 500_000, hardTokens: 500_000 }, [{ soft: 500_000, hard: 500_000 }, { soft: 190_400, hard: 231_200 }, { soft: 140_000, hard: 170_000 }, { soft: 500_000, hard: 500_000 }]],
    ['caps 600k / 500k', { softTokens: 600_000, hardTokens: 500_000 }, [{ soft: 500_000, hard: 500_000 }, { soft: 190_400, hard: 231_200 }, { soft: 140_000, hard: 170_000 }, { soft: 500_000, hard: 500_000 }]]
  ]
  for (const by of [undefined, 'percent']) {
    for (const [name, stored, want] of v020) {
      const { limits } = lim({ ...(by ? { limitBy: by } : {}), softPercent: 70, hardPercent: 85, softTokens: 0, hardTokens: 0, notify: true, ...stored })
      assert.deepEqual([1_000_000, 272_000, 200_000, null].map((w) => chatLimits(w, limits)), want, `${name}, limitBy ${by}`)
    }
  }
  assert.deepEqual(lim({}).limits, DEFAULT_LIMITS)
})

test('Token count: a 0 replaces only its own side, and soft stays at or below hard', () => {
  const a = lim({ limitBy: 'tokens', softTokens: 0, hardTokens: 100_000 })
  assert.deepEqual(chatLimits(1_000_000, a.limits), { soft: 100_000, hard: 100_000 }, "the user's 100k hard limit is kept")
  assert.deepEqual(a.problems, ['Soft limit (tokens) is 0, which cannot mean "no limit" under Token count; using 100,000.'])
  const b = lim({ limitBy: 'tokens', softTokens: 300_000, hardTokens: 0 })
  assert.deepEqual(chatLimits(1_000_000, b.limits), { soft: 170_000, hard: 170_000 })
  assert.deepEqual(b.problems, ['Hard limit (tokens) is 0, which cannot mean "no limit" under Token count; using 170,000.',
    'Soft limit (tokens) 300,000 is above Hard limit (tokens) 170,000: using the hard limit for both.'])
  assert.deepEqual(lim({ limitBy: 'tokens', softPercent: 90, hardPercent: 80, softTokens: 100_000, hardTokens: 200_000 }).problems, [], 'percents are not checked under Token count')
})

test('bad input: one message naming the setting and what is used instead', () => {
  const bad: [Record<string, unknown>, RegExp, Partial<ReturnType<typeof lim>['limits']>][] = [
    [{ softPercent: 90, hardPercent: 80 }, /^Soft limit \(%\) 90 is above Hard limit \(%\) 80: using the hard limit for both\.$/, { softPercent: 80, hardPercent: 80 }],
    [{ softPercent: 150 }, /^Soft limit \(%\) is 150, not a whole number from 1 to 100; using the default\.$/, { softPercent: 70 }],
    [{ hardPercent: 'x' }, /^Hard limit \(%\) is "x"/, { hardPercent: 85 }],
    [{ softTokens: -5 }, /^Soft limit \(tokens\) is -5/, { softTokens: 0 }],
    [{ hardTokens: 1e12 }, /^Hard limit \(tokens\) is 1000000000000/, { hardTokens: 0 }],
    [{ softTokens: 1.5 }, /^Soft limit \(tokens\) is 1.5/, { softTokens: 0 }],
    [{ limitBy: 'pages' }, /^Limits set by is "pages", not one of its choices; using percent of the window\.$/, { by: 'percent' }],
    [{ limitBy: 'lower', softTokens: 450_000, hardTokens: 550_000 }, /^Limits set by is "lower", not one of its choices/, { by: 'percent', softTokens: 450_000, hardTokens: 550_000 }],
    [{ limitBy: 'tokens', softTokens: 500_000, hardTokens: 400_000 }, /^Soft limit \(tokens\) 500,000 is above Hard limit \(tokens\) 400,000: using the hard limit for both\.$/, { softTokens: 400_000, hardTokens: 400_000 }],
    [{ softTokens: 600_000, hardTokens: 500_000 }, /Soft limit \(tokens\) 600,000 is above Hard limit \(tokens\) 500,000: using the hard limit for both\./, { softTokens: 500_000, hardTokens: 500_000 }]
  ]
  for (const [settings, message, want] of bad) {
    const { limits, problems } = lim(settings)
    assert.equal(problems.length, 1, JSON.stringify(settings))
    assert.match(problems[0], message)
    for (const [k, v] of Object.entries(want)) assert.equal(limits[k as keyof typeof limits], v, `${JSON.stringify(settings)} ${k}`)
  }
  const zero = lim({ limitBy: 'tokens', softTokens: 0, hardTokens: 0 })
  assert.deepEqual(zero.problems.map((m) => m.split(' is 0')[0]), ['Hard limit (tokens)', 'Soft limit (tokens)'])
  assert.deepEqual([zero.limits.softTokens, zero.limits.hardTokens], [140_000, 170_000])
  assert.deepEqual(lim({ softPercent: 85, hardPercent: 85, softTokens: 500_000, hardTokens: 500_000 }).problems, [], 'soft equal to hard: kept as set, nothing to say')
  assert.deepEqual(lim({ softPercent: undefined, limitBy: null }).problems, [], 'missing values: defaults, no message')
})

test('the header names the rule in force; a limit above a window is said, never drawn outside the bar', () => {
  assert.equal(ruleText(lim({}).limits), 'soft 70% · hard 85% of each window')
  assert.equal(ruleText(lim({ limitBy: 'tokens' }).limits), 'soft 140k · hard 170k tokens')
  assert.equal(ruleText(lim({ softTokens: 450_000, hardTokens: 550_000 }).limits), 'the lower of 70% / 85% and 450k / 550k', 'percent with token limits')
  assert.equal(ruleText(lim({ hardTokens: 550_000 }).limits), 'the lower of 70% / 85% and none / 550k')
  const small = row({ session_id: 's', used_tokens: 150_000, window_tokens: 200_000, soft: 450_000, hard: 550_000 })
  assert.equal(aboveWindow(small), 'limits above this 200k window')
  assert.equal(aboveWindow(row({ session_id: 'h', used_tokens: 1, window_tokens: 200_000, soft: 150_000, hard: 550_000 })), 'hard 550k above this 200k window')
  assert.equal(aboveWindow(row({ session_id: 'f', used_tokens: 1 })), null)
  assert.deepEqual(markSegments(small).map((m) => [m.kind, m.width]), [['track', 100], ['soft', 0], ['track', 0], ['hard', 0], ['track', 0]], 'both marks at the end of the bar')
  assert.equal(aboveWindow(row({ session_id: 'u', window_tokens: null, soft: 450_000, hard: 550_000 })), null, 'unknown window: no division')
})

test('past soft and past hard in both choices, with and without token limits', () => {
  for (const settings of [{}, { limitBy: 'tokens', softTokens: 450_000, hardTokens: 550_000 }, { softTokens: 450_000, hardTokens: 550_000 }]) {
    const { limits } = lim(settings)
    const [over, warn, ok] = toRows([
      { ...row({ session_id: 'o' }), used_tokens: 900_000 },
      { ...row({ session_id: 'w' }), used_tokens: limits.softTokens ? 500_000 : 720_000 },
      { ...row({ session_id: 'k' }), used_tokens: 10_000 }
    ], limits)
    assert.deepEqual([levelWord(over), levelWord(warn), levelWord(ok)], ['past hard', 'past soft', null], JSON.stringify(settings))
  }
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
