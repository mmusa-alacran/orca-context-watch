// `orca plugin check` renders the panel once per scenario. `demo` and `tokens` run the real worker on a
// made-up Orca database (src/fixtures.ts); the others answer watch.get with a made-up reading.
import { defineCheck } from 'orca/testing'
import { ALL_STATES, writeDemoProfile } from './fixtures'

// The worker finds Orca's profile through ORCA_USER_DATA_PATH, as it does inside Orca.
process.env.ORCA_USER_DATA_PATH = writeDemoProfile(Date.now())

export default defineCheck({
  demo: {},
  tokens: { settings: { limitBy: 'tokens', softTokens: 450_000, hardTokens: 550_000 } },
  states: { requests: { 'watch.get': () => ALL_STATES } },
  empty: { requests: { 'watch.get': () => ({ ...ALL_STATES, rows: [], note: 'Orca has not saved a chat on this computer yet.' }) } },
  failed: { requests: { 'watch.get': () => ({ ...ALL_STATES, rows: [], error: "Orca's chat database could not be read: database is locked" }) } }
})
