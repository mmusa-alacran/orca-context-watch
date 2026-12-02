// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Chat } from './reader'

export type Level = 'ok' | 'near' | 'warn' | 'over' | 'unknown' | 'nolimits'

/** One open chat with its reading and its own soft and hard limit in tokens (null: none). */
export type WatchRow = Chat & {
  percentage: number | null
  soft: number | null
  hard: number | null
  level: Level
}

/** The settings, checked. `by`: percent of each chat's window (a token setting above 0 also caps it,
 *  the 0.2.0 rule), or a fixed token count for every chat. */
export type Limits = { by: 'percent' | 'tokens'; softPercent: number; hardPercent: number; softTokens: number; hardTokens: number }

export type Watch = {
  generated_at: number
  /** Set when nothing could be read at all. */
  error: string | null
  /** A quiet line for a state that is not an error (no chat database yet). */
  note?: string | null
  /** Orca's database is laid out in a way this plugin does not know. */
  schema_problem?: string | null
  /** The settings could not be read; the defaults are in use. */
  settings_error?: string | null
  /** Limit settings that were out of range or contradictory, each naming the setting; defaults are in use. */
  limit_problems?: string[]
  limits: Limits
  rows: WatchRow[]
}

declare module 'orca' {
  interface PluginRequests {
    /** The newest reading; the worker reads once first if it has none. */
    'watch.get': { output: Watch }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel after each reading. */
    'watch.changed': Watch
  }
}
