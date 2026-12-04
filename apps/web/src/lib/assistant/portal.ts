/**
 * T-214: the assistant as the business sees it in the portal. Server only.
 *
 * Every read is the business's own rows (`tenant_id` is in every question), and every route asks
 * `assistantFor` first: for a business the assistant is not open for, the routes are not there.
 * What a call cost us is never read here.
 */
import { unstable_noStore as noStore } from 'next/cache'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ASSISTANT, ASSISTANT_CALL_STATUS_WORDS, ASSISTANT_KNOWLEDGE, HANDOVER_KIND_WORDS, HANDOVER_URGENCY_WORDS, type HandoverKind, type HandoverUrgency, ASSISTANT_PACES, ASSISTANT_PACE_WORDS, ASSISTANT_PRICE_MODES, ASSISTANT_PRICE_WORDS, resolveVoiceEngine, type AssistantCallStatus, type AssistantPace, type AssistantPriceMode, phoneDisplay } from '@qolumns/shared'
import { calendarOpen } from '@/lib/calendar-open'
import { loadCalendar } from '@/lib/calendar/store'
import { requireTenant } from '@/lib/auth-tenant'
import { emailProblem } from '@/lib/postmark'
import { createAdminClient } from '@/lib/supabase/server'
import { CALL_COLUMNS_FOR_BUSINESS, OUTCOME_WORDS, abandonedCalls, endCall, leftUnfinished, type CallRow, type CallSetupRecord } from './calls'
import { countNew, newFirst, statusOf } from './call-status'
import { handoverOf } from './handover'
import { knowledgeView } from './knowledge-portal'
import { afterCall } from './notify'
import { checkSetup } from './setup-rules'
import { loadAssistant, voicesOffered, type AssistantState } from './settings'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export const assistantNotFound = () => NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 })

/** The signed-in business and its assistant; a 404 when the assistant is not open for it */
export async function assistantFor(): Promise<{ ok: true; db: Db; tenantId: string; userId: string; state: AssistantState } | { ok: false; response: NextResponse }> {
  const auth = await requireTenant()
  if (!auth.ok) return auth
  const db = createAdminClient()
  const state = await loadAssistant(db, auth.tenantId)
  if (!state) return { ok: false, response: assistantNotFound() }
  return { ok: true, db, tenantId: auth.tenantId, userId: auth.userId, state }
}

/** One line of the calls list */
export interface PortalCall {
  id: string
  kind: CallRow['kind']
  startedAt: string
  seconds: number
  caller: string
  outcome: string
  outcomeWord: string
  needsAction: boolean
  quoteId: string | null
  live: boolean
  /** T-216: what the business has made of the call (its own record's status until the business sets one) */
  status: AssistantCallStatus
  statusWord: string
  /** T-219: what she passed to the business from this call; null when nothing was */
  handover: PortalHandover | null
  /** T-229: the call came in on the business's Murph number */
  phone: boolean
  /** T-229: the number it came from, as written for reading ("(415) 555-0100"); null when hidden or not a phone call */
  callerNumber: string | null
}

/** T-219: a handover as the business reads it */
export interface PortalHandover {
  kind: HandoverKind
  kindWord: string
  urgency: HandoverUrgency
  urgencyWord: string
  /** "Call Megan back about the boiler, today" */
  action: string
  wants: string
  /** Anything else passed on in the same call */
  also: string[]
  did: string[]
  nextStep: string
  /** What she told the caller happens next */
  promise: string
  /** What became of the caller's confirmation email, in words */
  confirmation: string
  test: boolean
}

const CONFIRMATION_WORDS = {
  sent: 'They were emailed a confirmation saying the same.',
  no_address: 'They gave no email address, so they have no confirmation in writing.',
  test: 'Your own test call: nobody was emailed.',
  not_sent: 'Their confirmation email could not be sent.',
} as const

export function portalHandover(value: unknown): PortalHandover | null {
  const h = handoverOf(value)
  if (!h) return null
  const mail = h.customerEmail as { state?: string; why?: string } | null | undefined
  const confirmation = h.test ? CONFIRMATION_WORDS.test : mail?.state === 'sent' ? CONFIRMATION_WORDS.sent : mail?.state === 'none' && mail.why === 'no_address' ? CONFIRMATION_WORDS.no_address : CONFIRMATION_WORDS.not_sent
  return {
    kind: h.kind,
    kindWord: HANDOVER_KIND_WORDS[h.kind],
    urgency: h.urgency,
    urgencyWord: HANDOVER_URGENCY_WORDS[h.urgency],
    action: h.action,
    wants: h.wants,
    also: (h.items ?? []).filter((item) => item.text !== h.wants).map((item) => `${HANDOVER_KIND_WORDS[item.kind]}: ${item.text}`),
    did: h.did ?? [],
    nextStep: h.nextStep,
    promise: h.promise,
    confirmation,
    test: h.test === true,
  }
}

export function portalCall(row: Pick<CallRow, 'id' | 'kind' | 'started_at' | 'seconds' | 'contact_json' | 'outcome' | 'needs_action' | 'made_quote_id' | 'quote_id' | 'status'> & Partial<Pick<CallRow, 'booking_id' | 'events_json' | 'business_status' | 'handover_json' | 'placed_on'>>): PortalCall {
  const status = statusOf(row)
  const phone = row.placed_on === 'phone'
  const callerNumber = phone && row.contact_json?.phone ? phoneDisplay(row.contact_json.phone) : null
  const outcome = row.kind === 'call_back_form' ? 'call_back' : (row.outcome ?? (row.status === 'live' ? 'live' : 'talked'))
  return {
    id: row.id,
    kind: row.kind,
    startedAt: row.started_at,
    seconds: row.seconds,
    caller: row.kind === 'owner_test' ? 'You (a test call)' : row.contact_json?.name?.trim() || callerNumber || 'A caller',
    outcome,
    outcomeWord: row.status === 'live' ? 'On the call now' : row.kind === 'call_back_form' ? (phone ? 'Call-back wanted (no minutes left)' : 'Call-back wanted (the form)') : (OUTCOME_WORDS[outcome] ?? 'Call'),
    needsAction: row.needs_action === true,
    quoteId: row.made_quote_id ?? row.quote_id,
    live: row.status === 'live',
    status,
    statusWord: ASSISTANT_CALL_STATUS_WORDS[status],
    handover: portalHandover(row.handover_json),
    phone,
    callerNumber,
  }
}

/**
 * A business's calls, newest first. Calls that stopped sending anything (a page that was closed)
 * are ended here first, at their last sign of life, so the list and the minutes are right.
 */
export async function recentCalls(db: Db, tenantId: string, limit = 60): Promise<PortalCall[]> {
  for (const stale of await abandonedCalls(db, new Date(), tenantId)) {
    const ended = await endCall(db, tenantId, stale.id, { reason: 'left', at: new Date(stale.last_seen_at) })
    if (ended) await afterCall(db, ended)
  }
  // T-221: and the ones a new call's start ended a moment's work ago: their notes are written now
  for (const left of await leftUnfinished(db, new Date(), tenantId)) await afterCall(db, left)
  const { data, error } = await db.from('assistant_calls').select(CALL_COLUMNS_FOR_BUSINESS).eq('tenant_id', tenantId).order('started_at', { ascending: false }).limit(limit)
  if (error) throw new Error(`assistant calls: ${error.message}`)
  // T-216: New first, then the rest, newest first within each
  return newFirst(((data ?? []) as unknown as CallRow[]).map(portalCall))
}

/** T-216: how many of a business's calls are New: the number on the menu item. Read only; ends nothing. */
export async function newCallsCount(db: Db, tenantId: string): Promise<number> {
  // read fresh, always: asked from a GET route, which would otherwise be handed an earlier answer
  noStore()
  const { data } = await db.from('assistant_calls').select('status, business_status, booking_id, events_json, handover_json').eq('tenant_id', tenantId).order('started_at', { ascending: false }).limit(200)
  return countNew((data ?? []) as Array<{ status: string; business_status: string | null; booking_id: string | null; events_json: CallRow['events_json']; handover_json: unknown }>)
}

export interface SettingsInput {
  enabled?: unknown
  prices?: unknown
  bookings?: unknown
  questions?: unknown
  advice?: unknown
  /** T-226: customers may call her from their estimate */
  estimateCalls?: unknown
  voice?: unknown
  greeting?: unknown
  urgent?: unknown
  /** T-215 */
  pace?: unknown
  /** T-216: the business's own notes for her; where the guided setup has got to; and its last step, which switches her on */
  notes?: unknown
  setupStep?: unknown
  setupNone?: unknown
  setupDone?: unknown
}

/**
 * T-215: how she was set for one call, in the words the Assistant page uses. Shown on the call, so
 * that a call in which she gave no price says "Prices: No prices" itself. Pure.
 */
export function setupWords(setup: Partial<CallSetupRecord> | null | undefined): string[] {
  if (!setup || typeof setup !== 'object') return []
  const out: string[] = []
  if (typeof setup.prices === 'string' && setup.prices in ASSISTANT_PRICE_WORDS) out.push(`Prices: ${ASSISTANT_PRICE_WORDS[setup.prices as AssistantPriceMode]}`)
  if (typeof setup.bookings === 'boolean') out.push(!setup.bookings ? 'Bookings: off' : setup.canBook ? 'Bookings: on' : 'Bookings: on, with no saved availability to book into (she takes the time that suits)')
  if (setup.questions === false) out.push('Answering questions: off')
  if (setup.advice === false) out.push('General advice: off')
  if (typeof setup.pace === 'string' && setup.pace in ASSISTANT_PACE_WORDS) out.push(`Speaking pace: ${ASSISTANT_PACE_WORDS[setup.pace as AssistantPace]}`)
  return out
}

/** Check what the Assistant page sends. Only what was sent is changed. Pure. */
export function checkSettings(input: SettingsInput): { ok: true; row: Record<string, unknown> } | { ok: false; message: string } {
  const row: Record<string, unknown> = {}
  const flag = (key: keyof SettingsInput, column: string): string | null => {
    if (input[key] === undefined) return null
    if (typeof input[key] !== 'boolean') return `${String(key)} must be on or off.`
    row[column] = input[key]
    return null
  }
  for (const [key, column] of [['enabled', 'enabled'], ['bookings', 'bookings'], ['questions', 'questions'], ['advice', 'advice'], ['estimateCalls', 'estimate_calls']] as const) {
    const problem = flag(key, column)
    if (problem) return { ok: false, message: problem }
  }
  if (input.prices !== undefined) {
    if (!(ASSISTANT_PRICE_MODES as readonly unknown[]).includes(input.prices)) return { ok: false, message: 'Choose what she does with prices.' }
    row.prices_mode = input.prices
  }
  if (input.pace !== undefined) {
    if (!(ASSISTANT_PACES as readonly unknown[]).includes(input.pace)) return { ok: false, message: 'Choose a speaking pace.' }
    row.speaking_pace = input.pace
  }
  if (input.voice !== undefined) {
    if (typeof input.voice !== 'string' || !voicesOffered().includes(input.voice)) return { ok: false, message: 'Choose one of the listed voices.' }
    row.voice = input.voice
  }
  const text = (key: 'greeting' | 'urgent', column: string, max: number, what: string): string | null => {
    if (input[key] === undefined) return null
    if (input[key] !== null && typeof input[key] !== 'string') return `${what} must be text.`
    const value = typeof input[key] === 'string' ? (input[key] as string).replace(/\s+/g, ' ').trim() : ''
    if (value.length > max) return `${what} can be at most ${max} characters.`
    row[column] = value || null
    return null
  }
  const greeting = text('greeting', 'greeting', ASSISTANT.greetingLimit, 'The greeting')
  if (greeting) return { ok: false, message: greeting }
  const urgent = text('urgent', 'urgent_text', ASSISTANT.urgentLimit, 'What counts as urgent')
  if (urgent) return { ok: false, message: urgent }
  // T-216: her notes keep their lines (they are read as lines), so they are not folded into one
  if (input.notes !== undefined) {
    if (input.notes !== null && typeof input.notes !== 'string') return { ok: false, message: 'Your notes must be text.' }
    const notes = typeof input.notes === 'string' ? input.notes.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : ''
    if (notes.length > ASSISTANT_KNOWLEDGE.notesLimit) return { ok: false, message: `Your notes can be at most ${ASSISTANT_KNOWLEDGE.notesLimit} characters. They are ${notes.length}.` }
    row.notes_text = notes || null
  }
  return { ok: true, row }
}

/**
 * T-216: what a save does to the setup, and whether she may be switched on by it. She is switched
 * on only by the setup's last step, or by a business that has already finished it; a business
 * that had her on before the setup existed is marked as set up the first time it changes anything
 * here, so that switching her off never sends it back through the setup. Pure.
 */
export function settleSetup(input: SettingsInput, row: Record<string, unknown>, state: Pick<AssistantState, 'setup' | 'enabled' | 'row'>, now: Date = new Date()): { ok: true; row: Record<string, unknown> } | { ok: false; message: string } {
  const place = checkSetup(input, state.setup)
  if (!place.ok) return place
  const out = { ...row }
  if (place.setup) out.setup_json = place.setup
  if (input.setupDone !== undefined && input.setupDone !== true) return { ok: false, message: 'That could not be saved.' }
  const finishing = input.setupDone === true
  if (out.enabled === true && !state.setup.done && !finishing) return { ok: false, message: 'Finish setting her up first: the last step switches her on.' }
  if (finishing) {
    out.enabled = true
    if (!state.row?.setup_done_at) out.setup_done_at = now.toISOString()
  } else if (state.setup.done && !state.row?.setup_done_at && Object.keys(out).length > 0) out.setup_done_at = now.toISOString()
  return { ok: true, row: out }
}

/** Everything the Assistant page shows, in one answer */
export async function assistantPage(db: Db, state: AssistantState) {
  const [{ data: answers }, calls, knowledge, { data: tenant }, calendar] = await Promise.all([
    db.from('assistant_answers').select('id, question, answer, asked_count, created_at, answered_at').eq('tenant_id', state.tenantId).order('created_at', { ascending: false }).limit(100),
    recentCalls(db, state.tenantId),
    knowledgeView(db, state.tenantId, state.notes),
    db.from('tenants').select('website_url').eq('id', state.tenantId).maybeSingle(),
    calendarOpen(state.tenantId) ? loadCalendar(db, state.tenantId).catch(() => null) : Promise.resolve(null),
  ])
  return {
    // T-216: the guided setup's place, what she knows, the business's notes, its website (to fill in), and
    // whether it has a calendar with saved hours for her to book into
    setup: state.setup,
    knowledge,
    notes: state.notes,
    website: ((tenant as { website_url?: string | null } | null)?.website_url ?? '').trim() || null,
    calendar: { open: Boolean(calendar), saved: Boolean(calendar?.saved) },
    // T-217: when the "something to confirm" email did not go, the page says so beside what she knows
    knowledgeEmail: emailProblem(state.row?.knowledge_email_json, 'That there is something new to confirm'),
    newCalls: calls.filter((c) => !c.live && c.status === 'new').length,
    enabled: state.enabled,
    switches: state.switches,
    voice: state.voice,
    voices: voicesOffered(),
    pace: state.pace,
    greeting: state.greeting,
    urgent: state.urgent,
    tried: state.tried,
    minutes: state.minutes,
    testMinutes: state.testMinutes,
    engine: resolveVoiceEngine(process.env) === 'openai' && Boolean(process.env.OPENAI_API_KEY) ? ('openai' as const) : ('gemini' as const),
    questions: (answers ?? []) as Array<{ id: string; question: string; answer: string | null; asked_count: number; created_at: string; answered_at: string | null }>,
    calls,
    limits: { greeting: ASSISTANT.greetingLimit, urgent: ASSISTANT.urgentLimit, answer: ASSISTANT.answerLimit, keepDays: ASSISTANT.keepDays },
  }
}
