// The Context Watch worker. Read only: every 15 s, and soon after an agent changes status, it reads
// Orca's journal database (opened read-only, in this process: no child process, no network), keeps
// the newest reading in memory, posts it to open panels, updates the status bar item and shows one
// notification per soft-limit crossing. It writes no file and sends nothing to any agent. Orca
// keeps it running while the plugin is enabled because the plugin has a status bar item.
import type { OrcaWorkerApi } from 'orca/worker'
import { crossings, displayName, fmtTokens, readLimits, statusItem, toRows } from './logic'
import type { Watch } from './protocol'
import { defaultDbPath, readChats, type ChatsReport } from './reader'

export const REFRESH_MS = 15_000
const EVENT_DEBOUNCE_MS = 1_500

export type Read = () => ChatsReport
export const readOrca: Read = () => readChats(defaultDbPath())

export function createWatcher(orca: OrcaWorkerApi, read: Read = readOrca) {
  let latest: Watch | null = null
  let inFlight: Promise<Watch> | null = null
  const notified = new Set<string>()
  let first = true // the first reading after a start only records who is above soft; no burst after a restart

  async function readOnce(): Promise<Watch> {
    // A refused settings read must not reject: Orca treats an unhandled rejection as fatal and restarts the worker.
    let settings: Record<string, unknown> = {}
    let settingsError: string | null = null
    try {
      settings = (await orca.host.call('settings.get')).settings
    } catch (err) {
      settingsError = `The plugin's settings could not be read (${String((err as Error).message).split('\n')[0]}); using the defaults.`
    }
    const { limits, problems } = readLimits(settings)
    let watch: Watch
    try {
      const report = read()
      watch = {
        generated_at: Date.now(), error: null, limits, rows: toRows(report.chats, limits),
        schema_problem: report.schema_problem, settings_error: settingsError, limit_problems: problems,
        note: report.db === null ? 'Orca has not saved a chat on this computer yet.' : null
      }
    } catch (err) {
      watch = { generated_at: Date.now(), error: `Orca's chat database could not be read: ${String((err as Error).message).split('\n')[0]}`, settings_error: settingsError, limit_problems: problems, limits, rows: [] }
    }
    latest = watch
    orca.panels.post('watch.changed', watch)
    if (orca.host.has('statusBar.update')) {
      await orca.host.call('statusBar.update', { id: 'worst', ...statusItem(watch.rows, watch.error, watch.schema_problem) }).catch(() => undefined)
    }
    const fresh = crossings(notified, watch.rows)
    const wasFirst = first
    if (!watch.error) first = false
    if (!wasFirst && settings.notify !== false) for (const row of fresh) {
      const over = row.level === 'over' ? 'hard' : 'soft'
      await orca.host
        .call('notifications.show', {
          title: `${displayName(row)} passed its ${over} limit`,
          body: `${fmtTokens(row.used_tokens)} of ${fmtTokens(row.window_tokens)} used; soft ${fmtTokens(row.soft)}, hard ${fmtTokens(row.hard)}.`
        })
        .catch(() => undefined)
    }
    return watch
  }

  /** One reading at a time: a call while one runs shares it. */
  function refresh(): Promise<Watch> {
    inFlight ??= readOnce().finally(() => (inFlight = null))
    return inFlight
  }

  return { refresh, latest: () => latest }
}

let stop: (() => void) | null = null

export default function activate(orca: OrcaWorkerApi): void {
  const watcher = createWatcher(orca)
  orca.panels.handle('watch.get', async () => watcher.latest() ?? (await watcher.refresh()))
  const timer = setInterval(() => void watcher.refresh(), REFRESH_MS)
  let pending: ReturnType<typeof setTimeout> | null = null
  orca.events.on('agent.status.changed', () => {
    pending ??= setTimeout(() => {
      pending = null
      void watcher.refresh()
    }, EVENT_DEBOUNCE_MS)
  })
  void watcher.refresh()
  stop = () => {
    clearInterval(timer)
    if (pending) clearTimeout(pending)
  }
}

export function deactivate(): void {
  stop?.()
}
