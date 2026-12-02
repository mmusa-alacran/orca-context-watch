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
| Limits set by | Percent of the window | How each chat's soft and hard limit is worked out; see below. |
| Soft limit (%) | 70 | Share of a chat's window. Used by Percent. |
| Hard limit (%) | 85 | The same for the hard limit. |
| Soft limit (tokens) | 0 | Under Token count, the soft limit itself (0 there means 140,000). Under Percent, 0 is no cap and a value above 0 caps the percent limit. |
| Hard limit (tokens) | 0 | The same for the hard limit (0 means 170,000 under Token count). |
| Notify at the soft limit | on | One notification per crossing; again only after the chat drops below soft. |

**Limits set by** has two choices:

- **Percent of the window** (default): each chat's limits are its share of its own model's window,
  so a chat on a small window gets lower limits. A chat whose window is unknown shows no marks.
  With a token limit set as well (above 0), the lower of the two applies.
- **Token count**: the same soft and hard token numbers for every chat, whatever its window. A
  limit above a chat's window sits at the end of its bar, and the row says the limit is above that window.

![Token count at 450k / 550k: three chats past hard; a 272k chat whose limits sit above its window](docs/panel-tokens-light.png)

The panel's first line names the rule in force, for example "soft 70% · hard 85% of each window",
"soft 140k · hard 170k tokens" or "the lower of 70% / 85% and 450k / 550k". A chat past a limit
says so in words ("past soft", "past hard") as well as in colour. A setting that cannot be used as
it is (out of range, or a soft limit above the hard limit) is named in one warning, which says what
is used instead: its default, or the hard limit for both.

### Which should I pick

- **Percent** follows each model's window: a 200k model and a 1M model are both marked at the same
  share of what they can hold.
- **Token count** is one fixed budget across models, for example when you hand a chat over to a
  fresh one at a fixed size, whatever model it runs on.
- **Percent with a token limit** keeps a share of each window but never above a fixed budget.

### Changes since 0.2.0

- New setting **Limits set by**: percent of the window, or a token count.
- The token settings are no longer only caps: under Token count they are the limits themselves.
- Settings from 0.2.0 keep their limits: the default choice applies 0.2.0's rule (percent, capped by
  a token setting above 0).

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
