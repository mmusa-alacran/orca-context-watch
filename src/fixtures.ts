// Invented chats for tests, check scenarios and screenshots; no real session is in here.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_LIMITS, toRows } from './logic'
import type { Watch, WatchRow } from './protocol'
import { DB_NAME, type Chat } from './reader'

const NOW = 1_764_400_000_000

type Demo = Chat & { kind: 'report' | 'estimate' | 'unknown' | 'none' | 'cleared' }

const chat = (session_id: string, name: string, over: Partial<Demo>): Demo => ({
  session_id, name, agent: 'claude', model: 'claude-opus-5-5', status: 'report', kind: 'report',
  used_tokens: null, window_tokens: 1_000_000, age_seconds: 40, reason: null, ...over
})

/** One chat per state the panel knows. */
export const DEMO: Demo[] = [
  chat('a1', 'Refactor the parser', { used_tokens: 872_000, age_seconds: 12 }),
  chat('a2', 'Write the release notes', { used_tokens: 742_000, age_seconds: 95 }),
  chat('a3', 'Fix the flaky login test', { used_tokens: 655_000, model: 'claude-sonnet-5-5', age_seconds: 300 }),
  chat('a4', 'Update the API docs', { kind: 'estimate', status: 'estimate', model: null, used_tokens: 131_000, age_seconds: 6 }),
  chat('a5', 'Review the cache change', { agent: 'codex', kind: 'estimate', status: 'estimate', model: null, used_tokens: 61_000, window_tokens: 272_000, age_seconds: 4000 }),
  chat('a6', 'Plan the database migration', { used_tokens: 84_000, age_seconds: 7200 }),
  chat('a7', 'Add a dark mode toggle', { kind: 'estimate', status: 'unknown', model: null, window_tokens: null, reason: 'estimate without a window' }),
  chat('a8', 'Speed up the CI cache', { kind: 'unknown', status: 'unknown', model: null, window_tokens: null, reason: 'compaction, reset or model change' }),
  chat('a9', 'Translate the settings page', { kind: 'cleared', status: 'unknown', model: null, window_tokens: null, age_seconds: null, reason: 'cleared, no reading since' }),
  chat('a10', 'New chat', { kind: 'none', status: 'unknown', model: null, window_tokens: null, age_seconds: null, reason: 'no reading yet' })
]

/** A demo chat as the reader returns it. */
export const asChat = ({ kind: _k, ...c }: Demo): Chat => c

export const ALL_STATES: Watch = {
  generated_at: NOW, error: null, limits: DEFAULT_LIMITS, rows: toRows(DEMO.map(asChat), DEFAULT_LIMITS)
}

/** One row with defaults, for unit tests. */
export function row(over: Partial<WatchRow> & Pick<WatchRow, 'session_id'>): WatchRow {
  return {
    name: null, agent: 'claude', model: 'claude-opus-5-5', status: 'report', used_tokens: null,
    window_tokens: 1_000_000, percentage: null, age_seconds: 40, reason: null, soft: 700_000, hard: 850_000,
    level: 'ok', ...over
  }
}

/** Writes DEMO as an Orca journal database (only the tables and columns the reader uses) into a
 *  new temporary folder and returns that folder, to stand in for ORCA_USER_DATA_PATH. */
export function writeDemoProfile(now = NOW, chats: Demo[] = DEMO): string {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
  const dir = mkdtempSync(join(tmpdir(), 'context-watch-demo-'))
  const db = new DatabaseSync(join(dir, DB_NAME))
  db.exec(`PRAGMA user_version = 2;
    CREATE TABLE journal_items (session_id TEXT, epoch TEXT, item_id TEXT, ordinal INTEGER, sequence INTEGER,
      hidden INTEGER, turn_marker INTEGER, payload_json TEXT);
    CREATE TABLE journal_chat_state (session_id TEXT PRIMARY KEY, epoch TEXT);
    CREATE TABLE agent_session_tabs (tab_id TEXT PRIMARY KEY, session_id TEXT, position INTEGER);
    CREATE TABLE agent_session_records (session_id TEXT PRIMARY KEY, record_json TEXT);`)
  const item = db.prepare('INSERT INTO journal_items VALUES (?, ?, ?, ?, ?, 0, 1, ?)')
  chats.forEach((c, i) => {
    const sid = `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`
    db.prepare('INSERT INTO agent_session_tabs VALUES (?, ?, ?)').run(`tab-${i}`, sid, i)
    db.prepare('INSERT INTO agent_session_records VALUES (?, ?)').run(sid, JSON.stringify({ conversationName: c.name, provider: c.agent }))
    db.prepare('INSERT INTO journal_chat_state VALUES (?, ?)').run(sid, 'e1')
    const at = now - (c.age_seconds ?? 0) * 1000
    const turn = (seq: number, contextUsage: unknown) =>
      item.run(sid, 'e1', `t${seq}`, 0, seq, JSON.stringify({ sequence: seq, body: { kind: 'turn', contextUsage } }))
    const used = c.used_tokens ?? 0
    if (c.kind === 'report') {
      turn(1, { used: { kind: 'report', capturedAt: at, model: c.model, usedTokens: used, windowTokens: c.window_tokens,
        percentage: Math.round((used / c.window_tokens!) * 100), categories: [] } })
    } else if (c.kind === 'estimate') {
      turn(1, { used: { kind: 'estimate', capturedAt: at, usage: { inputTokens: used, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, outputTokens: 500 } },
        ...(c.window_tokens ? { window: { tokens: c.window_tokens, capturedAt: at } } : {}) })
    } else if (c.kind === 'unknown') {
      turn(1, { used: { kind: 'estimate', capturedAt: at - 60_000, usage: { inputTokens: 500_000, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, outputTokens: 1 } }, window: { tokens: 1_000_000, capturedAt: at } })
      turn(2, { used: { kind: 'unknown', capturedAt: at } })
    } else if (c.kind === 'cleared') {
      turn(1, { used: { kind: 'report', capturedAt: at, model: 'claude-opus-5-5', usedTokens: 300_000, windowTokens: 1_000_000, percentage: 30, categories: [] } })
      item.run(sid, 'e1', 'c2', 0, 2, JSON.stringify({ sequence: 2, body: { kind: 'status', contextClear: { operationId: 'op-1', afterFence: 1, clearedAt: now } } }))
    }
  })
  db.close()
  return dir
}
