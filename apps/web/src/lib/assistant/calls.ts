/**
 * T-214: the record of a call. Server only.
 *
 * One row a call (assistant_calls): who, when, how long by OUR clock, what her tools did, the
 * transcript the page sends as it goes, the notes written afterwards, and what it cost us. No
 * audio is ever sent to us, so none can be stored.
 *
 * How long a call lasted is ours to say, not the page's: it is the time from the row being made to
 * the moment it ended, and the page's own count is believed only within a few seconds of that (the
 * ring before she answers). A call that stops sending anything is taken as over after 90 seconds
 * (the caller closed the page) and is ended at its last sign of life.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ASSISTANT, billedSeconds, type AssistantCallKind } from '@qolumns/shared'
import { CALL_LIMIT_SECONDS } from './config'
import type { CallContact } from './session'
import { hasWords, heardText, spokenText } from './turn-rules'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export type PlacedOn = 'estimate' | 'quote_link' | 'widget' | 'portal' | 'site' | 'phone'

/** What one of her tools did, kept on the call for the notes and for the business */
export type CallEventKind =
  | 'estimate' // a price was given
  | 'estimate_sent' // a real request was made and goes out by the business's own approval setting
  | 'visit_booked'
  // T-220: she moved or cancelled the caller's own visit
  | 'visit_moved'
  | 'visit_cancelled'
  | 'call_back_booked'
  | 'call_back' // a person is to call back
  | 'message' // T-219: a message she took for the business
  | 'urgent'
  | 'question' // something she could not answer
  | 'complaint'
  | 'change_request' // a change to an estimate, asked for on its page
  | 'preferred_time'
  | 'contact_corrected'
  | 'looked_up' // T-216: an answer she found in the business's own material, with its source
  | 'email_needed' // T-234: the estimate was asked for by email, and there was no address yet

export interface CallEvent {
  at: string
  kind: CallEventKind
  text: string
  data?: Record<string, unknown>
}

export interface TranscriptLine {
  who: 'caller' | 'her'
  /** Seconds into the call */
  at: number
  text: string
}

export interface CallRow {
  id: string
  tenant_id: string
  kind: AssistantCallKind | 'call_back_form' | 'demo'
  placed_on: PlacedOn
  quote_id: string | null
  made_quote_id: string | null
  booking_id: string | null
  status: 'live' | 'ended'
  engine: string | null
  model: string | null
  voice: string | null
  started_at: string
  last_seen_at: string
  ended_at: string | null
  seconds: number
  billed_seconds: number
  end_reason: string | null
  outcome: string | null
  needs_action: boolean
  contact_json: CallContact | null
  transcript_json: TranscriptLine[] | null
  events_json: CallEvent[]
  notes_json: unknown
  notes_sent_at: string | null
  cost_json: unknown
  created_at: string
  /** T-216 (migration 55): the status the business gave the call; null until it gives one */
  business_status?: string | null
  /** T-219 (migration 57): what she passed to the business from this call; null when nothing was */
  handover_json?: unknown
  handover_nudge_at?: string | null
  handover_nudged_at?: string | null
}

/** What a signed-in business may read of a call: everything but what it cost us */
export const CALL_COLUMNS_FOR_BUSINESS =
  'id, tenant_id, kind, placed_on, quote_id, made_quote_id, booking_id, status, voice, started_at, ended_at, seconds, billed_seconds, end_reason, outcome, needs_action, contact_json, transcript_json, events_json, notes_json, created_at, business_status, handover_json'

/**
 * T-215: how the business had her set when a call started. Kept on the call (beside what it cost
 * us, which a business cannot read) and shown on the call's page in words, so that "why did she
 * not give a price?" is answered by the call itself.
 */
export interface CallSetupRecord {
  prices: string
  /** Bookings are switched on, and there is a calendar with saved availability to book into */
  bookings: boolean
  canBook: boolean
  questions: boolean
  advice: boolean
  pace: string
}

/**
 * The page sends its transcript as it goes: kept to a size, and to the two speakers. T-215: what is
 * kept is speech. A line of hers that is only a marker of silence or bare dots (the engine's way
 * of declining to answer a noise) is not a line of the call, whatever a page sends.
 */
export function cleanTranscript(raw: unknown): TranscriptLine[] {
  if (!Array.isArray(raw)) return []
  const out: TranscriptLine[] = []
  for (const item of raw.slice(0, 600)) {
    const line = item as Partial<TranscriptLine> | null
    if (!line || (line.who !== 'caller' && line.who !== 'her') || typeof line.text !== 'string') continue
    const text = (line.who === 'her' ? spokenText(line.text) : heardText(line.text)).replace(/\s+/g, ' ').trim().slice(0, 2000)
    if (text && hasWords(text)) out.push({ who: line.who, at: typeof line.at === 'number' && Number.isFinite(line.at) ? Math.max(0, Math.round(line.at * 10) / 10) : 0, text })
  }
  return out
}

/**
 * How long a call lasted. `elapsed` is our own clock (row made to now); `claimed` is the page's
 * count from her first sound. The page is believed only inside the ring's allowance, and never
 * past the call limit. Pure.
 */
export function callSeconds(elapsed: number, claimed: unknown, allowance = 15): number {
  const ours = Math.max(0, Math.min(Math.round(elapsed), CALL_LIMIT_SECONDS))
  const theirs = typeof claimed === 'number' && Number.isFinite(claimed) && claimed >= 0 ? Math.round(claimed) : ours
  return Math.max(Math.max(0, ours - allowance), Math.min(ours, theirs))
}

export async function createCall(
  db: Db,
  call: { tenantId: string; kind: AssistantCallKind | 'call_back_form' | 'demo'; placedOn: PlacedOn; quoteId?: string | null; engine?: string | null; model?: string | null; voice?: string | null; contact?: CallContact | null; setup?: CallSetupRecord | null }
): Promise<string> {
  const { data, error } = await db
    .from('assistant_calls')
    .insert({ tenant_id: call.tenantId, kind: call.kind, placed_on: call.placedOn, quote_id: call.quoteId ?? null, engine: call.engine ?? null, model: call.model ?? null, voice: call.voice ?? null, contact_json: call.contact ?? null, ...(call.setup && { cost_json: { setup: call.setup } }) })
    .select('id')
    .single()
  if (error || !data) throw new Error(`assistant call: ${error?.message ?? 'not made'}`)
  return (data as { id: string }).id
}

/**
 * T-221: one real call's start, decided and recorded in ONE step in the database
 * (`assistant_call_start`, migration 59). A business's starts happen one at a time there, so
 * calls started at the same instant cannot each see "there is room": it counts the calls live
 * now, the minutes used INCLUDING the calls that are live, and the calls this estimate page has
 * started today, and only then makes the row.
 *   busy         the business already has as many calls live as it may have at once
 *   no_minutes   its minutes are used, counting the calls in progress
 *   quote_limit  this estimate page has started its share of calls today
 */
export type StartRefusal = 'busy' | 'no_minutes' | 'quote_limit'

export interface CallStart {
  tenantId: string
  kind: AssistantCallKind | 'demo'
  placedOn: PlacedOn
  quoteId?: string | null
  engine: string
  voice: string
  contact: CallContact | null
  setup: CallSetupRecord
  /** The state the call starts with (call-state.ts) */
  state: unknown
  /** Minutes are counted from here; null = for the life of the account */
  sinceIso: string | null
  limitSeconds: number
}

/**
 * The two limits of a start. In production they are the configuration's and nothing can change
 * them. Outside a production build (like every stand-in address) a local check can raise them:
 * the scripts of earlier tickets make dozens of calls from one estimate page and leave pages
 * open, which is exactly what the limits stop. T-221's own script runs with the real ones.
 */
export function startLimits(env: Record<string, string | undefined> = process.env): { atOnce: number; perQuotePerDay: number } {
  const raised = (name: string, usual: number): number => {
    const value = env.NODE_ENV !== 'production' ? Number(env[name]) : NaN
    return Number.isInteger(value) && value > 0 ? value : usual
  }
  return { atOnce: raised('ASSISTANT_CHECKS_CALLS_AT_ONCE', ASSISTANT.callsAtOnce), perQuotePerDay: raised('ASSISTANT_CHECKS_CALLS_PER_QUOTE', ASSISTANT.callsPerQuotePerDay) }
}

export async function startCallRow(db: Db, call: CallStart): Promise<{ ok: true; id: string } | { ok: false; why: StartRefusal }> {
  const limits = startLimits()
  const { data, error } = await db.rpc('assistant_call_start', {
    p_tenant_id: call.tenantId,
    p_kind: call.kind,
    p_placed_on: call.placedOn,
    p_quote_id: call.quoteId ?? null,
    p_engine: call.engine,
    p_voice: call.voice,
    p_contact: call.contact,
    p_cost: { setup: call.setup },
    p_state: call.state,
    p_since: call.sinceIso,
    p_limit_seconds: call.limitSeconds,
    p_call_seconds: CALL_LIMIT_SECONDS,
    p_stale_seconds: ASSISTANT.abandonedAfterSeconds,
    p_max_live: limits.atOnce,
    // the cap is the customer's estimate page's: the owner's own test has no quote
    p_per_quote_day: call.kind === 'customer' && call.quoteId ? limits.perQuotePerDay : null,
  })
  if (error) throw new Error(`assistant call: ${error.message}`)
  const answer = data as { ok?: boolean; id?: string; why?: string } | null
  if (answer?.ok && typeof answer.id === 'string') return { ok: true, id: answer.id }
  const why = answer?.why
  if (why === 'busy' || why === 'no_minutes' || why === 'quote_limit') return { ok: false, why }
  throw new Error('assistant call: not made')
}

export async function loadCall(db: Db, tenantId: string, callId: string): Promise<CallRow | null> {
  const { data } = await db.from('assistant_calls').select('*').eq('id', callId).eq('tenant_id', tenantId).maybeSingle()
  return (data as CallRow | null) ?? null
}

/** Something one of her tools did, kept on the call (and a sign of life). The call must be this business's own. */
export async function addEvent(db: Db, tenantId: string, callId: string, event: Omit<CallEvent, 'at'>, more: Partial<Pick<CallRow, 'made_quote_id' | 'booking_id' | 'needs_action' | 'contact_json'>> = {}): Promise<void> {
  const row = await loadCall(db, tenantId, callId)
  if (!row) return
  const events = [...(row.events_json ?? []), { at: new Date().toISOString(), ...event }].slice(-80)
  const written = (await db.from('assistant_calls').update({ events_json: events, last_seen_at: new Date().toISOString(), ...more }).eq('id', callId).eq('tenant_id', tenantId)) as { error?: { code?: string } | null } | null | undefined
  // T-225: the database client answers with an error instead of throwing, so a write that failed was silent. By its code only.
  if (written?.error) console.error(`[Assistant] what happened on a call could not be kept (${event.kind}):`, written.error.code ?? 'unknown')
}

/**
 * T-216: what one look-up took: how long, and its tokens and cost at the registry's prices. Kept
 * beside what the call cost us (a column a business cannot read), never among the call's events.
 */
export async function addLookupUse(db: Db, tenantId: string, callId: string, use: { ms: number; tokensIn: number; cachedIn: number; tokensOut: number; usd: number | null; found: boolean }): Promise<void> {
  const { data } = await db.from('assistant_calls').select('cost_json').eq('id', callId).eq('tenant_id', tenantId).maybeSingle()
  const kept = ((data as { cost_json?: Record<string, unknown> | null } | null)?.cost_json ?? {}) as Record<string, unknown>
  const lookups = [...(Array.isArray(kept.lookups) ? kept.lookups : []), use].slice(-40)
  await db.from('assistant_calls').update({ cost_json: { ...kept, lookups } }).eq('id', callId).eq('tenant_id', tenantId)
}

/** The page's sign of life, with the transcript so far */
export async function saveProgress(db: Db, tenantId: string, callId: string, transcript: TranscriptLine[]): Promise<void> {
  await db
    .from('assistant_calls')
    .update({ last_seen_at: new Date().toISOString(), ...(transcript.length > 0 && { transcript_json: transcript }) })
    .eq('id', callId)
    .eq('tenant_id', tenantId)
    .eq('status', 'live')
}

export interface CallEnd {
  transcript?: TranscriptLine[]
  reason?: string | null
  /** The page's own count of the call's seconds, from her first sound */
  claimedSeconds?: unknown
  cost?: unknown
  /** End it as of this instant (an abandoned call ends at its last sign of life) */
  at?: Date
}

/**
 * End a call. Only a live call can be ended, and only once: the row that comes back is the call as
 * it ended, and null means it had already ended (a page that says goodbye twice counts once).
 */
export async function endCall(db: Db, tenantId: string, callId: string, end: CallEnd = {}): Promise<CallRow | null> {
  const row = await loadCall(db, tenantId, callId)
  if (!row || row.status !== 'live') return null
  const at = end.at ?? new Date()
  const seconds = callSeconds((at.getTime() - Date.parse(row.started_at)) / 1000, end.claimedSeconds)
  // the form that only asks for a call-back used no minutes
  const counted = row.kind === 'call_back_form' ? 0 : billedSeconds(seconds)
  const { data } = await db
    .from('assistant_calls')
    .update({
      status: 'ended',
      ended_at: at.toISOString(),
      seconds,
      billed_seconds: counted,
      end_reason: typeof end.reason === 'string' ? end.reason.slice(0, 60) : row.end_reason,
      ...(end.transcript && end.transcript.length > 0 && { transcript_json: end.transcript }),
      ...(end.cost !== undefined && { cost_json: end.cost }),
    })
    .eq('id', callId)
    .eq('tenant_id', tenantId)
    .eq('status', 'live')
    .select('*')
  return ((data ?? []) as CallRow[])[0] ?? null
}

/** Calls that stopped sending anything: each is ended at its last sign of life. The daily job and each new call's start ask this. */
export async function abandonedCalls(db: Db, now: Date = new Date(), tenantId?: string): Promise<CallRow[]> {
  let query = db.from('assistant_calls').select('*').eq('status', 'live').lt('last_seen_at', new Date(now.getTime() - ASSISTANT.abandonedAfterSeconds * 1000).toISOString()).limit(50)
  if (tenantId) query = query.eq('tenant_id', tenantId)
  const { data } = await query
  return (data ?? []) as CallRow[]
}

/**
 * T-221: a business's calls that stopped sending anything are ended as a new call of its starts,
 * each at its last sign of life, so its minutes and its "calls at once" are right. Only the row is
 * ended here (a moment's work): the notes and the business's email are written by the daily job or
 * when the business next opens its calls (`leftUnfinished`), never while a customer waits.
 */
export async function sweepStaleCalls(db: Db, tenantId: string, now: Date = new Date()): Promise<number> {
  let ended = 0
  for (const stale of await abandonedCalls(db, now, tenantId)) {
    if (await endCall(db, tenantId, stale.id, { reason: 'left', at: new Date(stale.last_seen_at) })) ended++
  }
  return ended
}

/** T-221: calls ended by `sweepStaleCalls` whose notes are still to be written */
export async function leftUnfinished(db: Db, now: Date = new Date(), tenantId?: string): Promise<CallRow[]> {
  let query = db
    .from('assistant_calls')
    .select('*')
    .eq('status', 'ended')
    .eq('end_reason', 'left')
    .is('notes_sent_at', null)
    .in('kind', ['customer', 'owner_test'])
    .gt('started_at', new Date(now.getTime() - 7 * 86_400_000).toISOString())
    .limit(50)
  if (tenantId) query = query.eq('tenant_id', tenantId)
  const { data } = await query
  return (data ?? []) as CallRow[]
}

/** What came of a call, in one word, from what her tools did. Pure. */
export function outcomeOf(events: readonly CallEvent[], transcript: readonly TranscriptLine[] | null): { outcome: string; needsAction: boolean } {
  const has = (kind: CallEventKind) => events.some((e) => e.kind === kind)
  if (has('urgent')) return { outcome: 'urgent', needsAction: true }
  if (has('complaint')) return { outcome: 'complaint', needsAction: true }
  if (has('call_back') || has('call_back_booked')) return { outcome: 'call_back', needsAction: true }
  if (has('message')) return { outcome: 'message', needsAction: true }
  if (has('visit_booked')) return { outcome: 'visit_booked', needsAction: true }
  // T-220: a visit she moved or cancelled: the business has its usual notice, and nothing is left to do
  if (has('visit_moved') || has('visit_cancelled')) return { outcome: 'visit_changed', needsAction: false }
  if (has('estimate_sent')) return { outcome: 'estimate_sent', needsAction: events.some((e) => e.kind === 'estimate_sent' && e.data?.waitsForApproval === true) }
  if (has('change_request')) return { outcome: 'change_request', needsAction: true }
  // T-234: details taken for a service she could not price: the team prices it
  if (events.some((e) => e.kind === 'estimate' && e.data?.needsPrice === true)) return { outcome: 'needs_price', needsAction: true }
  if (has('question')) return { outcome: 'question', needsAction: false }
  if (has('estimate')) return { outcome: 'estimate_given', needsAction: false }
  return { outcome: (transcript ?? []).some((line) => line.who === 'caller') ? 'talked' : 'no_answer', needsAction: false }
}

export const OUTCOME_WORDS: Record<string, string> = {
  urgent: 'Urgent',
  complaint: 'Complaint',
  call_back: 'Call-back wanted',
  message: 'Message taken',
  visit_booked: 'Visit booked',
  visit_changed: 'Visit changed',
  estimate_sent: 'Estimate sent',
  change_request: 'Change asked for',
  needs_price: 'Price needed',
  question: 'Asked a question',
  estimate_given: 'Price given',
  talked: 'Talked',
  no_answer: 'Nobody spoke',
}

/**
 * The 90 days: transcripts, notes and the caller's details are emptied from calls older than that.
 * The row stays (a free account's minutes are counted for the life of the account), with nothing
 * in it that says who called or what was said. Returns how many calls were emptied.
 */
export async function emptyOldCalls(db: Db, now: Date = new Date(), keepDays: number = ASSISTANT.keepDays): Promise<number> {
  const before = new Date(now.getTime() - keepDays * 86_400_000).toISOString()
  // Found first, then emptied by id: an `or` on a write is also applied to the rows it returns, and
  // an emptied row no longer matches it (the count would always be nought).
  const { data: old, error: readError } = await db
    .from('assistant_calls')
    .select('id')
    .lt('started_at', before)
    .or('transcript_json.not.is.null,notes_json.not.is.null,contact_json.not.is.null,handover_json.not.is.null')
    .limit(1000)
  if (readError) throw new Error(`assistant retention: ${readError.message}`)
  const ids = ((old ?? []) as Array<{ id: string }>).map((row) => row.id)
  if (ids.length === 0) return 0
  const { error } = await db.from('assistant_calls').update({ transcript_json: null, notes_json: null, contact_json: null, events_json: [], handover_json: null }).in('id', ids).lt('started_at', before)
  if (error) throw new Error(`assistant retention: ${error.message}`)
  return ids.length
}
