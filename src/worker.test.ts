import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { asChat, DEMO, writeDemoProfile } from './fixtures'
import { DEFAULT_LIMITS } from './logic'
import type { Watch } from './protocol'
import { DB_NAME, readChats, type Chat, type ChatsReport } from './reader'
import { createWatcher, type Read } from './worker'

async function start(read: Read, settings: Record<string, number | boolean> = {}) {
  const host = mockHost({ settings })
  let orca!: OrcaWorkerApi
  const worker = await mountWorker({ default: (o: OrcaWorkerApi) => { orca = o } }, { host })
  return { host, worker, watcher: createWatcher(orca, read) }
}

const report = (chats: Chat[]): ChatsReport => ({ db: '/db', schema_problem: null, chats })
const chatAt = (used: number): Chat => ({ ...asChat(DEMO[0]), session_id: 'x', name: 'X', used_tokens: used })

test('reads the database, applies the limit settings, posts the reading and sets the status bar', async () => {
  const dir = writeDemoProfile(Date.now())
  try {
    const { host, worker, watcher } = await start(() => readChats(join(dir, DB_NAME)), { softTokens: 450_000, hardTokens: 550_000 })
    const got = await watcher.refresh()
    assert.equal(got.rows.length, DEMO.length)
    assert.equal(got.rows[0].hard, 550_000)
    assert.equal(worker.posts.at(-1)?.event, 'watch.changed')
    assert.equal((host.callsOf('statusBar.update').at(-1) as { tone: string }).tone, 'danger')
    assert.deepEqual(host.refusals, [])
    await worker.deactivate()
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('one notification per soft crossing across readings; none when turned off', async () => {
  for (const notify of [true, false]) {
    const readings = [100_000, 760_000, 770_000, 900_000, 20_000, 710_000].map((n) => report([chatAt(n)]))
    const { host, worker, watcher } = await start(() => readings.shift()!, { notify })
    for (let i = 0; i < 6; i++) await watcher.refresh()
    const notes = host.callsOf('notifications.show').map((c) => (c as { title: string }).title)
    assert.deepEqual(notes, notify ? ['X passed its soft limit', 'X passed its soft limit'] : [])
    await worker.deactivate()
  }
})

test('no burst after a start: the first reading only records who is above soft', async () => {
  const readings = [760_000, 770_000, 20_000, 710_000].map((n) => report([chatAt(n)]))
  const { host, worker, watcher } = await start(() => readings.shift()!)
  await watcher.refresh()
  assert.equal(host.callsOf('notifications.show').length, 0)
  for (let i = 0; i < 3; i++) await watcher.refresh()
  assert.equal(host.callsOf('notifications.show').length, 1)
  await worker.deactivate()
})

test('a really locked database is one line in the panel and the status bar, not a crash', async () => {
  const dir = writeDemoProfile(Date.now())
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
  const holder = new DatabaseSync(join(dir, DB_NAME)) // the demo database uses a rollback journal: an exclusive lock shuts readers out
  try {
    holder.exec('BEGIN EXCLUSIVE')
    const { host, worker, watcher } = await start(() => readChats(join(dir, DB_NAME)))
    const got = await watcher.refresh() // waits out the reader's 2 s busy timeout
    assert.equal(got.error, "Orca's chat database could not be read: database is locked")
    assert.deepEqual(got.rows, [])
    assert.equal((host.callsOf('statusBar.update').at(-1) as { tooltip: string }).tooltip, got.error)
    await worker.deactivate()
  } finally {
    holder.exec('ROLLBACK')
    holder.close()
    rmSync(dir, { recursive: true })
  }
})

test('settings that cannot be read: the defaults, one clear line, no crash', async () => {
  const host = mockHost({ results: { 'settings.get': () => { throw hostError('unavailable', 'settings store busy') } } })
  let orca!: OrcaWorkerApi
  const worker = await mountWorker({ default: (o: OrcaWorkerApi) => { orca = o } }, { host })
  const got = await createWatcher(orca, () => report([chatAt(760_000)])).refresh()
  assert.equal(got.error, null)
  assert.deepEqual(got.limits, DEFAULT_LIMITS)
  assert.deepEqual(got.limit_problems, [])
  assert.match(got.settings_error ?? '', /^The plugin's settings could not be read \(.*settings store busy.*\); using the defaults\.$/)
  assert.equal(got.rows[0].level, 'warn', 'the reading still happens with the default limits')
  await worker.deactivate()
})

test('no database yet: no error, a quiet note', async () => {
  const { worker, watcher } = await start(() => ({ db: null, schema_problem: null, chats: [] }))
  const got: Watch = await watcher.refresh()
  assert.equal(got.error, null)
  assert.match(got.note ?? '', /not saved a chat/)
  await worker.deactivate()
})

test('bad limit settings: the reading still happens, each problem named once with what is used instead', async () => {
  const { worker, watcher } = await start(() => report([chatAt(810_000)]), { softPercent: 90, hardPercent: 80, softTokens: -1 })
  const got = await watcher.refresh()
  assert.equal(got.error, null)
  assert.deepEqual([got.rows[0].soft, got.rows[0].hard, got.rows[0].level], [800_000, 800_000, 'over'], 'soft lowered to the hard 80 %')
  assert.deepEqual(got.limit_problems?.map((m) => m.split(/ is| \d/)[0]), ['Soft limit (tokens)', 'Soft limit (%)'])
  await worker.deactivate()
})
