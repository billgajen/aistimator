/**
 * T-220: "What she did" on a call, for the platform's own admin page.
 *
 * On a real call (29 Nov 2026) the free times came up on the caller's screen in the middle of a
 * question, and nothing kept said when she had asked for them. Now each call keeps, in order:
 *   - every tool she called: how far into the call, whether it worked (and its code when not),
 *     how long it took, and the card it made, if any. Written by the server as the tool answers;
 *   - every card: when its tool answered, and when it came up on the screen (later, when she was
 *     speaking as it arrived: card-hold.ts). Sent by the call's page as the call ends.
 * No argument of a tool and nothing the caller said is kept here: names, times and outcomes only.
 * It is in a column a business cannot read (migration 58), like what a call cost us.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface TimelineTool {
  /** Seconds into the call, by our own clock */
  at: number
  name: string
  ok: boolean
  /** Why not, when it did not work */
  code?: string
  /** The kind of card it made for the caller's screen */
  card?: string
  /** What it answered, in a word ("not_now", "booked", "moved") */
  status?: string
  ms: number
}
export interface TimelineCard {
  type: string
  title?: string
  /** Seconds into the call (the page's clock): when its tool answered, and when it was shown */
  at: number
  shownAt: number
}
export interface CallTimeline {
  tools: TimelineTool[]
  cards: TimelineCard[]
}

const seconds = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 36_000 ? Math.round(value * 10) / 10 : null)
const word = (value: unknown, max = 40): string | undefined => (typeof value === 'string' && /^[\w -]{1,60}$/.test(value.trim()) ? value.trim().slice(0, max) : undefined)

/** A stored timeline, read back whatever is in the column. Pure. */
export function timelineOf(raw: unknown): CallTimeline {
  const given = (typeof raw === 'object' && raw !== null ? raw : {}) as { tools?: unknown; cards?: unknown }
  const tools: TimelineTool[] = []
  for (const item of Array.isArray(given.tools) ? given.tools.slice(0, 200) : []) {
    const t = item as Partial<TimelineTool> | null
    const at = seconds(t?.at)
    const name = word(t?.name)
    if (at === null || !name) continue
    tools.push({ at, name, ok: t?.ok === true, ms: typeof t?.ms === 'number' && t.ms >= 0 ? Math.round(t.ms) : 0, ...(word(t?.code) && { code: word(t?.code) }), ...(word(t?.card) && { card: word(t?.card) }), ...(word(t?.status) && { status: word(t?.status) }) })
  }
  return { tools, cards: cardTimes(given.cards) }
}

/** What a call's page says of its cards, held to its shape. Pure. */
export function cardTimes(raw: unknown): TimelineCard[] {
  const out: TimelineCard[] = []
  for (const item of Array.isArray(raw) ? raw.slice(0, 60) : []) {
    const c = item as Partial<TimelineCard> | null
    const at = seconds(c?.at)
    const type = word(c?.type, 20)
    if (at === null || !type) continue
    out.push({ type, at, shownAt: Math.max(at, seconds(c?.shownAt) ?? at), ...(word(c?.title) && { title: word(c?.title) }) })
  }
  return out
}

export interface TimelineRow {
  at: number
  what: 'tool' | 'card'
  label: string
  ok: boolean
  note: string
}

const CARD_NAMES: Record<string, string> = { estimate: 'The estimate', times: 'The free times', done: 'A confirmation' }

/** The timeline as one list in the order things happened: what the admin page draws. Pure. */
export function timelineRows(timeline: CallTimeline): TimelineRow[] {
  const rows: TimelineRow[] = [
    ...timeline.tools.map((t) => ({
      at: t.at,
      what: 'tool' as const,
      label: t.name,
      ok: t.ok,
      note: [t.ok ? (t.status ?? 'ok') : `not ok${t.code ? `: ${t.code}` : ''}`, `${t.ms} ms`, t.card ? `made a card (${t.card})` : null].filter(Boolean).join(' · '),
    })),
    ...timeline.cards.map((c) => ({
      at: c.shownAt,
      what: 'card' as const,
      label: `${CARD_NAMES[c.type] ?? c.type}${c.title ? `: ${c.title}` : ''} came up on the screen`,
      ok: true,
      note: c.shownAt - c.at >= 0.3 ? `held ${(c.shownAt - c.at).toFixed(1)} s until she stopped speaking` : 'shown at once',
    })),
  ]
  return rows.sort((a, b) => a.at - b.at || (a.what === b.what ? 0 : a.what === 'tool' ? -1 : 1))
}

/** A tool has answered: it is added to the call's timeline. Never throws. */
export async function addTimelineTool(db: Db, tenantId: string, callId: string, tool: Omit<TimelineTool, 'at'>, now: Date = new Date()): Promise<void> {
  try {
    const { data } = await db.from('assistant_calls').select('started_at, timeline_json').eq('id', callId).eq('tenant_id', tenantId).maybeSingle()
    const row = data as { started_at?: string | null; timeline_json?: unknown } | null
    if (!row) return
    const kept = timelineOf(row.timeline_json)
    const at = Math.max(0, Math.round(((now.getTime() - Date.parse(row.started_at ?? now.toISOString())) / 1000) * 10) / 10)
    await db.from('assistant_calls').update({ timeline_json: { ...kept, tools: [...kept.tools, { ...tool, at }].slice(-200) } }).eq('id', callId).eq('tenant_id', tenantId)
  } catch {
    // a call never fails for its record
  }
}

/** The call has ended: when each card came up, as its page saw it. Never throws. */
export async function saveCardTimes(db: Db, tenantId: string, callId: string, raw: unknown): Promise<void> {
  const cards = cardTimes(raw)
  if (cards.length === 0) return
  try {
    const { data } = await db.from('assistant_calls').select('timeline_json').eq('id', callId).eq('tenant_id', tenantId).maybeSingle()
    if (!data) return
    await db.from('assistant_calls').update({ timeline_json: { ...timelineOf((data as { timeline_json?: unknown }).timeline_json), cards } }).eq('id', callId).eq('tenant_id', tenantId)
  } catch {
    // as above
  }
}
