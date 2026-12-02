// Context Watch panel: one row per open agent chat, nearest to its limit first. Orca's own
// components only, so colours, type and spacing follow Orca's theme in light and dark.
import {
  atom,
  Box,
  Callout,
  EmptyState,
  plugin,
  Progress,
  read,
  Row,
  Separator,
  set,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import { aboveWindow, displayName, fmtAge, fmtTokens, levelWord, markSegments, ruleText, usedPercent, type Segment } from './logic'
import type { Watch, WatchRow } from './protocol'

const watch = atom<Watch | null>(null)
const failure = atom<string | null>(null)

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('watch.changed', (w) => set(watch, w)))
  plugin.request('watch.get').then(
    (w) => set(watch, w),
    (err: Error) => set(failure, err.message)
  )
}

/** Orca's own Progress for the fill; under it a hairline row with the soft and hard marks. */
function Bar({ row }: { row: WatchRow }) {
  const piece = (s: Segment, i: number) =>
    s.kind === 'track' ? (
      <Box key={i} width={`${s.width}%`} height={5} />
    ) : (
      <Box key={i} width={2} height={5} shrink={false} border={s.kind === 'hard' ? 'danger' : 'warning'} />
    )
  return (
    <Stack gap="none">
      <Progress label={barLabel(row)} labelHidden value={usedPercent(row) ?? 0} />
      <Box direction="row">{markSegments(row).map(piece)}</Box>
    </Stack>
  )
}

/** The bar's text alternative: what a sighted reader gets from the fill and the two marks. */
export function barLabel(row: WatchRow): string {
  const above = aboveWindow(row)
  const marks = row.hard ? `; soft limit ${fmtTokens(row.soft)}, hard limit ${fmtTokens(row.hard)}${above ? ` (${above})` : ''}` : '; no limits'
  return `${displayName(row)}: ${fmtTokens(row.used_tokens)} of ${fmtTokens(row.window_tokens)} tokens, ${usedPercent(row)}% of the window${marks}`
}

function usedText(row: WatchRow): string {
  if (row.used_tokens === null) return 'unknown'
  return `${fmtTokens(row.used_tokens)} / ${fmtTokens(row.window_tokens)}`
}

function detail(row: WatchRow): string {
  const model = row.agent && row.model?.startsWith(`${row.agent}-`) ? row.model.slice(row.agent.length + 1) : row.model
  const who = [levelWord(row), row.agent, model].filter(Boolean).join(' · ')
  if (row.used_tokens === null) return `${who} · unknown: ${row.reason ?? 'no reason given'}`
  const above = aboveWindow(row)
  return `${who} · ${row.status} ${fmtAge(row.age_seconds)}${above ? ` · ${above}` : ''}`
}

function ChatRow({ row }: { row: WatchRow }) {
  const tone = row.level === 'over' ? 'danger' : row.level === 'warn' ? 'warning' : undefined
  return (
    <Stack gap="xs">
      <Row justify="between" gap="sm">
        <Text size="sm" weight="medium" truncate>
          {displayName(row)}
        </Text>
        <Box shrink={false}>
          <Text size="sm" tone={tone} muted={row.used_tokens === null}>
            {usedText(row)}
          </Text>
        </Box>
      </Row>
      {row.used_tokens !== null && row.window_tokens ? <Bar row={row} /> : null}
      <Text size="xs" muted truncate>
        {detail(row)}
      </Text>
    </Stack>
  )
}

function summary(w: Watch): string {
  const l = w.limits
  const chats = w.rows.length === 1 ? '1 chat' : `${w.rows.length} chats`
  return `${chats} · ${ruleText(l)}`
}

export default function Panel() {
  const w = read(watch)
  const err = read(failure)
  if (err) return <Callout tone="danger" title="Context Watch could not ask its worker">{err}</Callout>
  if (!w) return <Text muted size="sm">Reading…</Text>
  return (
    <Stack gap="sm">
      {w.error ? <Callout tone="danger" title="Nothing could be read">{w.error}</Callout> : null}
      {w.settings_error ? <Callout tone="warning" title="Settings not read">{w.settings_error}</Callout> : null}
      {w.limit_problems?.length ? <Callout tone="warning" title="Limit settings not usable">{w.limit_problems.join(' ')}</Callout> : null}
      {w.schema_problem ? <Callout tone="warning" title="Orca's database changed">{`This version of Context Watch cannot read it (${w.schema_problem}). An update of the plugin may be needed.`}</Callout> : null}
      <Text size="xs" muted>{summary(w)}</Text>
      {w.rows.length === 0 && !w.error && !w.schema_problem ? (
        <EmptyState title="No open agent chats" description={w.note ?? 'Open an agent chat in Orca and its context use shows here.'} />
      ) : null}
      {w.rows.map((row, i) => (
        <Stack key={row.session_id} gap="sm">
          {i > 0 ? <Separator /> : null}
          <ChatRow row={row} />
        </Stack>
      ))}
    </Stack>
  )
}
