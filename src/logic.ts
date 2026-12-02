// Pure helpers shared by the worker and the panel (tested in logic.test.ts).
import type { Level, Limits, WatchRow } from './protocol'
import type { Chat } from './reader'

export const DEFAULT_LIMITS: Limits = { softPercent: 70, hardPercent: 85, softTokens: 0, hardTokens: 0 }
const NEAR_SHARE = 0.9 // "near soft": at least 90 % of the soft limit

/** The limit settings, each falling back to its default when missing or out of range. */
export function readLimits(settings: Record<string, unknown>): Limits {
  const pick = (key: keyof Limits, lo: number, hi: number) => {
    const v = settings[key]
    return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : DEFAULT_LIMITS[key]
  }
  const l = {
    softPercent: pick('softPercent', 1, 100), hardPercent: pick('hardPercent', 1, 100),
    softTokens: pick('softTokens', 0, 100_000_000), hardTokens: pick('hardTokens', 0, 100_000_000)
  }
  if (l.softPercent > l.hardPercent) l.softPercent = l.hardPercent
  return l
}

/** A chat's soft and hard limit in tokens: the lower of its window share and the token cap, either
 *  of which may be absent (unknown window, cap 0); soft never above hard. */
export function chatLimits(window: number | null, l: Limits): { soft: number | null; hard: number | null } {
  const one = (pct: number, cap: number) => {
    const all = [window ? Math.floor((window * pct) / 100) : 0, cap].filter((n) => n > 0)
    return all.length ? Math.min(...all) : null
  }
  const hard = one(l.hardPercent, l.hardTokens)
  const soft = one(l.softPercent, l.softTokens)
  return { soft: soft !== null && hard !== null ? Math.min(soft, hard) : soft, hard }
}

export function level(used: number | null, soft: number | null, hard: number | null): Level {
  if (used === null) return 'unknown'
  if (soft === null || hard === null) return 'nolimits'
  if (used >= hard) return 'over'
  if (used >= soft) return 'warn'
  if (used >= NEAR_SHARE * soft) return 'near'
  return 'ok'
}

/** Rows nearest to their hard limit first; chats without limits by share of window; unknown last. */
export function toRows(chats: Chat[], l: Limits): WatchRow[] {
  const rows = chats.map((c): WatchRow => {
    const { soft, hard } = chatLimits(c.window_tokens, l)
    const percentage = c.used_tokens !== null && c.window_tokens ? Math.round((c.used_tokens / c.window_tokens) * 100) : null
    return { ...c, percentage, soft, hard, level: level(c.used_tokens, soft, hard) }
  })
  const key = (r: WatchRow): [number, number] =>
    r.used_tokens === null ? [2, 0] : r.hard ? [0, -r.used_tokens / r.hard] : [1, -(r.percentage ?? 0)]
  return rows.sort((a, b) => {
    const [ka, kb] = [key(a), key(b)]
    return ka[0] - kb[0] || ka[1] - kb[1] || (a.name ?? '').localeCompare(b.name ?? '')
  })
}

export function fmtTokens(n: number | null): string {
  if (n === null) return '–'
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(2)}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`
  return String(n)
}

export function fmtAge(sec: number | null): string {
  if (sec === null) return 'age unknown'
  if (sec < 60) return `${sec}s ago`
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`
  if (sec < 172800) return `${Math.floor(sec / 3600)}h ago`
  return `${Math.floor(sec / 86400)}d ago`
}

const ABOVE_SOFT: Level[] = ['warn', 'over']
const BELOW_SOFT: Level[] = ['ok', 'near']

/** One notification per soft crossing per chat: `notified` holds the chats already told. A chat
 *  is told again only after a reading below soft (a /clear or compaction) re-arms it; an unknown
 *  reading neither tells nor re-arms. */
export function crossings(notified: Set<string>, rows: WatchRow[]): WatchRow[] {
  const fresh: WatchRow[] = []
  for (const row of rows) {
    if (ABOVE_SOFT.includes(row.level)) {
      if (!notified.has(row.session_id)) {
        notified.add(row.session_id)
        fresh.push(row)
      }
    } else if (BELOW_SOFT.includes(row.level)) {
      notified.delete(row.session_id)
    }
  }
  return fresh
}

/** The level in words, so a past-limit chat is not told by colour alone. */
export function levelWord(row: WatchRow): string | null {
  return row.level === 'over' ? 'past hard' : row.level === 'warn' ? 'past soft' : null
}

export function displayName(row: WatchRow): string {
  return row.name || row.session_id.slice(0, 8)
}

export type StatusItem = { text: string; tone: 'neutral' | 'warning' | 'danger'; tooltip: string }

/** The status bar shows the worst chat only: rows come sorted nearest to its limit first. */
export function statusItem(rows: WatchRow[], error: string | null, schemaProblem?: string | null): StatusItem {
  if (error) return { text: 'Context: unavailable', tone: 'neutral', tooltip: error }
  if (schemaProblem) return { text: 'Context: unavailable', tone: 'neutral', tooltip: `Context Watch: Orca's database changed (${schemaProblem})` }
  const worst = rows.find((r) => r.used_tokens !== null)
  if (!worst) {
    return { text: 'Context: –', tone: 'neutral', tooltip: `${rows.length} chats, no reading yet` }
  }
  const name = displayName(worst)
  const short = name.length > 28 ? `${name.slice(0, 27)}…` : name
  const of = worst.hard ? ` / ${fmtTokens(worst.hard)}` : ` (${worst.percentage}%)`
  const tone = worst.level === 'over' ? 'danger' : worst.level === 'warn' ? 'warning' : 'neutral'
  return {
    text: `${short} ${fmtTokens(worst.used_tokens)}${of}${levelWord(worst) ? ` · ${levelWord(worst)}` : ''}`,
    tone,
    tooltip: `Context Watch: ${name}, ${fmtTokens(worst.used_tokens)} of a ${fmtTokens(worst.window_tokens)} window` +
      (worst.soft ? `; soft ${fmtTokens(worst.soft)}, hard ${fmtTokens(worst.hard)}` : '')
  }
}

export type Segment = { kind: 'track' | 'soft' | 'hard'; width: number }

/** Where the soft and hard marks sit under the bar, as whole-percent gaps of the window between
 *  thin mark pieces (components have no absolute positioning). */
export function markSegments(row: WatchRow): Segment[] {
  if (row.used_tokens === null || !row.window_tokens) return []
  const pct = (n: number) => Math.min(100, Math.max(0, Math.round((n / row.window_tokens!) * 100)))
  const marks = (
    [
      ['soft', row.soft],
      ['hard', row.hard]
    ] as const
  ).filter(([, n]) => n)
  const out: Segment[] = []
  let at = 0
  for (const [kind, n] of marks) {
    const to = pct(n!)
    out.push({ kind: 'track', width: Math.max(0, to - at) }, { kind, width: 0 })
    at = Math.max(at, to)
  }
  out.push({ kind: 'track', width: 100 - at })
  return out
}

/** The bar's fill, in whole percent of the window, never past 100. */
export function usedPercent(row: WatchRow): number | null {
  if (row.used_tokens === null || !row.window_tokens) return null
  return Math.min(100, Math.round((row.used_tokens / row.window_tokens) * 100))
}
