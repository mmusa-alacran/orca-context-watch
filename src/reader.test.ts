import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { asChat, DEMO, writeDemoProfile } from './fixtures'
import { DB_NAME, defaultDbPath, latestFacts, readChats, summarize } from './reader'

const NOW = 1_764_400_000_000

test('reads every open chat in tab order: report, estimate, unknown and why', () => {
  const dir = writeDemoProfile(NOW)
  try {
    const got = readChats(join(dir, DB_NAME), NOW)
    assert.equal(got.schema_problem, null)
    assert.deepEqual(got.chats.map(({ session_id: _s, ...c }) => c), DEMO.map(asChat).map(({ session_id: _s, ...c }) => c))
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('a fresh Orca with no database yet reads as no chats, not as an error', () => {
  assert.deepEqual(readChats('/nowhere/agent-session-domain.db', NOW), { db: null, schema_problem: null, chats: [] })
})

test('an unknown database layout is named, never guessed at', () => {
  const dir = writeDemoProfile(NOW)
  try {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
    const db = new DatabaseSync(join(dir, DB_NAME))
    db.exec('PRAGMA user_version = 3')
    db.close()
    const got = readChats(join(dir, DB_NAME), NOW)
    assert.equal(got.schema_problem, 'journal user_version 3 is not one this reader knows')
    assert.deepEqual(got.chats, [])
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('a malformed fact makes that chat unknown with the reason; the other chats still read', () => {
  const dir = writeDemoProfile(NOW)
  try {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
    const db = new DatabaseSync(join(dir, DB_NAME))
    const first = (db.prepare('SELECT session_id FROM agent_session_tabs ORDER BY position LIMIT 1').get() as { session_id: string }).session_id
    const bad = JSON.stringify({ sequence: 9, body: { kind: 'turn', contextUsage: { used: { kind: 'report', capturedAt: 1 } } } })
    db.prepare("INSERT INTO journal_items VALUES (?, 'e1', 'bad', 0, 9, 0, 1, ?)").run(first, bad)
    db.close()
    const got = readChats(join(dir, DB_NAME), NOW)
    assert.deepEqual([got.chats[0].status, got.chats[0].used_tokens, got.chats[0].reason],
      ['unknown', null, 'schema mismatch: a contextUsage fact does not have the shape this reader knows'])
    assert.equal(got.chats[1].used_tokens, DEMO[1].used_tokens, 'one bad chat does not spoil the others')
    assert.throws(() => latestFacts(['not json']), /not JSON/)
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('a /clear hides what came before it; a later reading counts again', () => {
  const turn = (seq: number, used: number) => JSON.stringify({ sequence: seq, body: { kind: 'turn', contextUsage: { used: { kind: 'report', capturedAt: NOW, model: 'm', usedTokens: used, windowTokens: 1000, percentage: 1, categories: [] } } } })
  const clear = (seq: number) => JSON.stringify({ sequence: seq, body: { kind: 'status', contextClear: { operationId: 'o', afterFence: 1, clearedAt: 1 } } })
  assert.equal(summarize(latestFacts([clear(2), turn(1, 500)]), NOW).reason, 'cleared, no reading since')
  assert.equal(summarize(latestFacts([turn(3, 40), clear(2), turn(1, 500)]), NOW).used_tokens, 40)
})

test('finds Orca\'s profile from ORCA_USER_DATA_PATH, else the default for each system', () => {
  assert.equal(defaultDbPath({ ORCA_USER_DATA_PATH: join('p', 'orca') }, 'linux', 'h'), join('p', 'orca', DB_NAME))
  assert.equal(defaultDbPath({}, 'linux', 'h'), join('h', '.config', 'orca', DB_NAME))
  assert.equal(defaultDbPath({ XDG_CONFIG_HOME: 'x' }, 'linux', 'h'), join('x', 'orca', DB_NAME))
  assert.equal(defaultDbPath({}, 'darwin', 'h'), join('h', 'Library', 'Application Support', 'orca', DB_NAME))
  assert.equal(defaultDbPath({ APPDATA: 'a' }, 'win32', 'h'), join('a', 'orca', DB_NAME))
})
