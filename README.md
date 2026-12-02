# Context Watch

A read-only Orca panel that shows how much of its context window each open agent chat uses,
against a soft and a hard limit you set. A status bar item names the chat nearest its limit,
and you get one desktop notification when a chat passes its soft limit.

![Context Watch in the dark theme: ten made-up chats, nearest their limit first](docs/panel-dark.png)

<!-- The pictures show made-up chats (src/fixtures.ts), rendered with `orca plugin shot . --scenario demo`. -->

## What it shows

- One row per chat with an open tab in Orca, nearest its hard limit first: the chat's title, the
  tokens in use out of the model's window, a bar with the soft (amber) and hard (red) marks, the
  agent and model, and whether the number is the provider's own report or an estimate, and how old it is.
- `unknown` with the reason when Orca has no number: no reading yet, an estimate without a
  known window, or after a compaction, reset, model change or `/clear`. Unknown is never drawn as zero.
- One line instead of rows when there is nothing to show: no chats yet, or Orca's chat database
  could not be read.

The numbers are the ones Orca's own chat view shows. Context Watch reads them from Orca's chat
database on this computer, opened read-only, every 15 seconds and shortly after an agent
changes status. Orca has no plugin method for these numbers yet; when it gets one, this plugin
should switch to it (see Limits).

## Install

Context Watch is a community plugin, listed in Orca's community catalog, which Orca does not
read until you add it. Any one of these:

- **Open in Orca:** [orca.dev/plugins/mmusa-alacran.context-watch?catalog=community](https://orca.dev/plugins/mmusa-alacran.context-watch?catalog=community).
  The first time, Orca asks **Add catalog …?** for the community catalog; then press Install.
- **In Orca:** Settings → Plugins → ⋯ → **Catalog sources…**, add
  `https://github.com/stablyai/orca-community-plugins.git` with ref `main`, then find
  **Context Watch** under Settings → Plugins and press Install.
- **From a terminal**, straight from the repository (no catalog needed):

  ```sh
  orca plugin install mmusa-alacran/orca-context-watch
  ```

  It stops with `approval_required` and prints the same command with `--approve <fingerprint>`;
  run that once you have read what it asks for. On Linux outside Orca's own terminals the command
  is `orca-ide`: a bare `orca` there is usually the GNOME screen reader.

It runs as a `trusted-worker` plugin, because it reads a file of Orca's: Orca asks you to
approve that. Its access is listed when you approve it: its own settings, desktop
notifications, and agent status events (only to read again soon after a change).

Then open the **Context Watch** panel from the right sidebar.

## Settings

Settings → Plugins → Context Watch:

| Setting | Default | What it does |
| --- | --- | --- |
| Soft limit (% of the window) | 70 | A chat past this share of its model's window is marked amber and notified once. |
| Hard limit (% of the window) | 85 | A chat past this share is marked red. |
| Soft limit cap (tokens) | 0 (off) | The soft limit is never above this many tokens. |
| Hard limit cap (tokens) | 0 (off) | The same for the hard limit. |
| Notify at the soft limit | on | One notification per crossing; again only after the chat drops below soft. |

Each chat's limit is the lower of its window share and the cap, so a chat on a small window gets
lower limits. A chat past a limit says so in words ("past soft", "past hard") as well as in colour.

## Limits

- **It reads an internal file of Orca's.** The chat numbers live in Orca's
  `agent-session-domain.db`, whose layout Orca can change in any release. The plugin checks the
  layout on every read; when it does not know it, the panel says so ("Orca's database changed")
  instead of guessing, until the plugin is updated.
- Only chats with an open tab are shown, chats in terminal panes are not (Orca keeps
  no context numbers for them). A tab left open in a workspace you removed can show as `no reading yet`.
- The worker runs where Orca's desktop app runs and reads that computer's database. Tried only
  with chats on the same Linux computer; SSH hosts, WSL, paired machines, macOS and Windows have
  not been tested.
- Needs Orca 1.4.280 or later, the only version tried: its plugin worker runs Node 24, which has
  `node:sqlite` built in. Older Orca may lack it; the panel then shows one error line.

## What it does not do

It changes nothing: nothing is written (except that SQLite may create its own empty `-wal` and
`-shm` side files next to the database if Orca has not already), nothing is sent to any agent, no network request is made,
and it does not hand over, compact or stop chats. It keeps no history; the newest reading is held in memory.

## Development

```sh
orca plugin test .     # unit tests: reader, limits, worker, panel
orca plugin check .    # renders the panel per scenario in src/panel.check.ts
orca plugin shot . --scenario demo --theme dark   # a picture from made-up data
```

`src/reader.ts` follows the rules of Orca's own context reading (named at the top of the file),
written anew for this plugin. Parts follow Orca (MIT, Copyright (c) 2026 Lovecast Inc.); its
turn query mirrors Orca's `journal-sql-item-reads.ts`.

## Licence

MIT, see [LICENSE](LICENSE).
