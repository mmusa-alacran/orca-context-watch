// Reads the context numbers Orca already stores for its open chat tabs. Read only.
//
// Orca keeps, for every chat session, how much of the model's context window is in use: the
// provider's own report, an estimate from the last response, or "unknown" after a compaction, a
// reset or a model change. The numbers live in Orca's journal database (`agent-session-domain.db`,
// table `journal_items`, field `contextUsage` of a turn row's payload). This module reads them the
// way Orca's chat view does, mirroring these Orca sources:
// - src/main/native-chat/agent-session-journal/journal-sql-item-reads.ts `readContextUsage`: the
//   session's current epoch, rows `hidden=0 AND turn_marker=1`, newest first (sequence, ordinal),
//   stopping at the newest `/clear` boundary.
// - src/shared/agent-session/conversation-context/structured-agent-session-context-usage.ts: the
//   newest `used` fact and the newest `window` fact are resolved independently; a report gives used
//   and window itself; an estimate needs a window; `unknown` (or a kind not known here) gives none.
// - .../agent-session-context-usage.ts: context = input + cache creation + cache read tokens.
// - .../agent-session-context-usage-schema.ts: what a well-formed fact is.
//
// The database is internal to Orca and may change in any release, so the schema is probed on every
// read and a mismatch reads as `unknown` with a reason instead of a guess. The file is opened
// read-only; only the numeric context facts, the model id, the chat's title and its agent are kept.
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

export const DB_NAME = 'agent-session-domain.db'
const KNOWN_USER_VERSIONS = new Set([2])
const REQUIRED_COLUMNS: Record<string, string[]> = {
  journal_items: ['session_id', 'epoch', 'sequence', 'ordinal', 'hidden', 'turn_marker', 'payload_json'],
  journal_chat_state: ['session_id', 'epoch'],
  agent_session_tabs: ['session_id', 'position'],
  agent_session_records: ['session_id', 'record_json']
}
const MAX_MODEL_ID = 256
const MAX_CATEGORIES = 64
const MAX_CATEGORY_NAME = 80

export type Reading = {
  status: 'report' | 'estimate' | 'unknown'
  used_tokens: number | null
  window_tokens: number | null
  model: string | null
  age_seconds: number | null
  reason: string | null
}

export type Chat = Reading & { session_id: string; name: string | null; agent: string | null }

export type ChatsReport = {
  /** null: the database does not exist yet (a fresh Orca with no chats). */
  db: string | null
  schema_problem: string | null
  chats: Chat[]
}

/** Orca's profile folder: the worker gets ORCA_USER_DATA_PATH; else Electron's default per platform. */
export function defaultDbPath(env: NodeJS.ProcessEnv = process.env, platform = process.platform, home = homedir()): string {
  if (env.ORCA_USER_DATA_PATH) return join(env.ORCA_USER_DATA_PATH, DB_NAME)
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'orca', DB_NAME)
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'orca', DB_NAME)
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'orca', DB_NAME)
}

class SchemaMismatch extends Error {}

// --- fact validation (agent-session-context-usage-schema.ts) ---------------------------------

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const count = (v: unknown): v is number => num(v) && v >= 0
const positive = (v: unknown): v is number => num(v) && v > 0
const int = (v: unknown): v is number => Number.isInteger(v)

const validUsage = (u: unknown) =>
  isObj(u) && ['inputTokens', 'cacheCreationInputTokens', 'cacheReadInputTokens', 'outputTokens'].every((k) => count(u[k]))

const validCategory = (c: unknown) =>
  isObj(c) && typeof c.name === 'string' && c.name.length >= 1 && c.name.length <= MAX_CATEGORY_NAME &&
  count(c.tokens) && (c.deferred === undefined || c.deferred === true)

function validUsed(used: unknown): boolean {
  if (!isObj(used) || !num(used.capturedAt)) return false
  if (used.kind === 'report') {
    const cats = used.categories
    return typeof used.model === 'string' && used.model.length >= 1 && used.model.length <= MAX_MODEL_ID &&
      count(used.usedTokens) && positive(used.windowTokens) && num(used.percentage) &&
      (!('autoCompactAtTokens' in used) || count(used.autoCompactAtTokens)) &&
      Array.isArray(cats) && cats.length <= MAX_CATEGORIES && cats.every(validCategory)
  }
  if (used.kind === 'estimate') return validUsage(used.usage)
  return used.kind === 'unknown' // a kind a newer Orca writes is not measurable here
}

export function validContextUsage(facts: unknown): boolean {
  if (!isObj(facts)) return false
  const w = facts.window
  if (w !== undefined && w !== null && !(isObj(w) && positive(w.tokens) && num(w.capturedAt))) return false
  return facts.used === undefined || facts.used === null || validUsed(facts.used)
}

/** agent-session-context-clear.ts / agent-session-provider-context.ts */
function isContextClear(body: Obj): boolean {
  if (body.kind !== 'status' || !isObj(body.contextClear)) return false
  const b = body.contextClear
  return typeof b.operationId === 'string' && b.operationId.length > 0 && b.operationId.length <= 512 &&
    int(b.afterFence) && (b.afterFence as number) >= 0 && int(b.clearedAt) && (b.clearedAt as number) >= 0
}

/** readAgentJournalTurn(body)?.contextUsage, for current and legacy rows. */
function turnContextUsage(body: Obj): unknown {
  if (body.kind === 'turn') return body.contextUsage
  if (body.kind === 'status' && isObj(body.turnLifecycle)) return body.turnLifecycle.contextUsage
  return undefined
}

// --- the fold (structured-agent-session-context-usage.ts, journal-sql-item-reads.ts) ---------

function decodeRow(payload: unknown): [number, Obj] {
  let item: unknown
  try {
    item = JSON.parse(String(payload))
  } catch {
    throw new SchemaMismatch("a turn row's payload is not JSON")
  }
  if (!isObj(item)) throw new SchemaMismatch("a turn row's payload is not an object")
  const { sequence, body } = item
  if (!int(sequence) || !isObj(body)) throw new SchemaMismatch('a turn row lacks a numeric sequence or a body')
  if (typeof body.kind !== 'string') throw new SchemaMismatch("a turn row's body has no kind")
  return [sequence as number, body]
}

type Facts = { used: Obj | null; window: Obj | null; cleared: boolean }

/** The newest used and window facts from turn payloads given newest first. */
export function latestFacts(payloadsNewestFirst: Iterable<unknown>): Facts {
  const turns: [number, Obj][] = []
  let usedSeq: number | null = null
  let windowSeq: number | null = null
  for (const payload of payloadsNewestFirst) {
    const [seq, body] = decodeRow(payload)
    if (usedSeq !== null && windowSeq !== null && seq < Math.min(usedSeq, windowSeq)) break
    turns.push([seq, body])
    if (isContextClear(body)) break
    const facts = turnContextUsage(body)
    if (facts === undefined || facts === null) continue
    if (!validContextUsage(facts)) throw new SchemaMismatch('a contextUsage fact does not have the shape this reader knows')
    const f = facts as Obj
    if (usedSeq === null && f.used != null) usedSeq = seq
    if (windowSeq === null && f.window != null) windowSeq = seq
  }
  let minimum = 0
  let used: [number, Obj] | null = null
  let window: [number, Obj] | null = null
  for (const [seq, body] of turns.reverse()) {
    if (isContextClear(body) && seq > minimum) {
      minimum = seq
      if (used && used[0] <= minimum) used = null
      if (window && window[0] <= minimum) window = null
    }
    if (seq <= minimum) continue
    const f = (turnContextUsage(body) ?? {}) as Obj
    if (f.used != null && (used === null || seq >= used[0])) used = [seq, f.used as Obj]
    if (f.window != null && (window === null || seq >= window[0])) window = [seq, f.window as Obj]
  }
  return { used: used?.[1] ?? null, window: window?.[1] ?? null, cleared: minimum > 0 }
}

export const unknownReading = (reason: string): Reading => ({
  status: 'unknown', used_tokens: null, window_tokens: null, model: null, age_seconds: null, reason
})

/** summarizeStructuredAgentContextFacts, plus the reason when there is no number. */
export function summarize(facts: Facts, nowMs: number): Reading {
  const { used, window } = facts
  if (!used) return unknownReading(facts.cleared ? 'cleared, no reading since' : 'no reading yet')
  const age = num(used.capturedAt) ? Math.max(0, Math.round((nowMs - used.capturedAt) / 1000)) : null
  if (used.kind === 'report') {
    return { status: 'report', used_tokens: used.usedTokens as number, window_tokens: used.windowTokens as number,
      model: used.model as string, age_seconds: age, reason: null }
  }
  if (used.kind === 'estimate') {
    if (!window) return { ...unknownReading('estimate without a window'), age_seconds: age }
    const u = used.usage as Record<string, number>
    return { status: 'estimate', used_tokens: u.inputTokens + u.cacheCreationInputTokens + u.cacheReadInputTokens,
      window_tokens: window.tokens as number, model: null, age_seconds: age, reason: null }
  }
  return { ...unknownReading(used.kind === 'unknown' ? 'compaction, reset or model change' : `unknown kind ${String(used.kind)}`), age_seconds: age }
}

// --- database access --------------------------------------------------------------------------

/** The subset of node:sqlite's DatabaseSync this module uses. */
type Db = {
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; iterate(...a: unknown[]): Iterable<unknown> }
  close(): void
}

function probeSchema(db: Db): void {
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
  if (!KNOWN_USER_VERSIONS.has(version)) throw new SchemaMismatch(`journal user_version ${version} is not one this reader knows`)
  for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
    const present = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((r) => r.name))
    if (present.size === 0) throw new SchemaMismatch(`table ${table} is missing`)
    const missing = columns.filter((c) => !present.has(c))
    if (missing.length) throw new SchemaMismatch(`table ${table} lacks column(s) ${missing.join(', ')}`)
  }
}

const TURNS_NEWEST_FIRST =
  'SELECT payload_json FROM journal_items WHERE session_id=? AND epoch=? AND hidden=0 AND turn_marker=1 ' +
  'ORDER BY sequence DESC, ordinal DESC'

const OPEN_TABS =
  'SELECT t.session_id AS id, s.epoch AS epoch, r.record_json AS record FROM agent_session_tabs t ' +
  'LEFT JOIN journal_chat_state s ON s.session_id = t.session_id ' +
  'LEFT JOIN agent_session_records r ON r.session_id = t.session_id ORDER BY t.position'

/** Title and agent from a session record; nothing else is read from it. */
function nameAndAgent(record: unknown): { name: string | null; agent: string | null } {
  try {
    const r = JSON.parse(String(record)) as Obj
    return {
      name: typeof r.conversationName === 'string' && r.conversationName.trim() ? r.conversationName.trim() : null,
      agent: typeof r.provider === 'string' ? r.provider : null
    }
  } catch {
    return { name: null, agent: null }
  }
}

function readSession(db: Db, id: string, epoch: unknown, nowMs: number): Reading {
  if (typeof epoch !== 'string') return unknownReading('no journal yet')
  try {
    const rows = db.prepare(TURNS_NEWEST_FIRST).iterate(id, epoch)
    return summarize(latestFacts((function* () { for (const r of rows) yield (r as { payload_json: unknown }).payload_json })()), nowMs)
  } catch (err) {
    if (err instanceof SchemaMismatch) return unknownReading(`schema mismatch: ${err.message}`)
    throw err
  }
}

export type OpenDb = (path: string) => Db

/** node:sqlite, loaded only when a read happens, so a worker without it fails with one line. */
export const openReadOnly: OpenDb = (path) => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
  return new DatabaseSync(path, { readOnly: true, timeout: 2000 }) as unknown as Db
}

/** Every chat with an open tab in Orca, in tab order, with its context reading. */
export function readChats(path: string, nowMs = Date.now(), open: OpenDb = openReadOnly, exists: (p: string) => boolean = fileExists): ChatsReport {
  if (!exists(path)) return { db: null, schema_problem: null, chats: [] }
  const db = open(path)
  try {
    try {
      probeSchema(db)
    } catch (err) {
      if (!(err instanceof SchemaMismatch)) throw err
      return { db: path, schema_problem: err.message, chats: [] }
    }
    const tabs = db.prepare(OPEN_TABS).all() as { id: string; epoch: unknown; record: unknown }[]
    const chats = tabs.map((t) => ({ session_id: t.id, ...nameAndAgent(t.record), ...readSession(db, t.id, t.epoch, nowMs) }))
    return { db: path, schema_problem: null, chats }
  } finally {
    db.close()
  }
}

function fileExists(p: string): boolean {
  return statSync(p, { throwIfNoEntry: false })?.isFile() ?? false
}
