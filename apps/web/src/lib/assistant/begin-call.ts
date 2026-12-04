/**
 * T-229: ONE way a customer's or owner's call is opened, whatever it was placed on: the web (the
 * public start route) or the phone (the worker's start route). Moved here from the start route
 * unchanged, so that a phone call is the same Murph: the same checks in the same order (open for
 * the business, the start limit, stale calls ended, switched on, minutes, the bot check where it
 * applies, strikes and blocks, the business's switches, her knowledge, the one-step start in the
 * database), then the call opened by `openCall` with the same instructions and tools.
 *
 * Server only. What differs by channel is passed in: who is counted (`visitor`), the bot check
 * (`humanCheck`, the web form's), the engine's offer (`sdp`, the web's WebRTC engine) and, on the
 * phone, the caller's number (`phone`).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { comparisonVoices, resolveComparisonModel, resolveVoiceEngine } from '@qolumns/shared'
import { assistantOpen } from '@/lib/assistant-open'
import { calendarOpen } from '@/lib/calendar-open'
import { loadCalendar } from '@/lib/calendar/store'
import { checkRateLimit, rateLimitedResponse } from '@/lib/rate-limit'
import { loadVoiceBusiness } from './business'
import { startCallRow, sweepStaleCalls } from './calls'
import { startingState } from './call-state'
import type { CallContext } from './context'
import { startCall, guardStatus, type Visitor } from './guard'
import { CALL_GUARD } from './guard-config'
import { guardStore } from './guard-store'
import { loadKnowledge } from './knowledge-store'
import { openAiEnabled } from './openai-live'
import { sessionSecret } from './session'
import { billingMonth, customerAvailability, loadAssistant } from './settings'
import { openCall, type PhoneSetup } from './start'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

/** `why` is for the server only (the phone line tells a caller apart from these); never sent to a page */
export type BeginFailure = { ok: false; status: number; code: string; message: string; more?: Record<string, unknown>; response?: Response; why?: 'no_minutes' | 'blocked' | 'busy' }
export type BeginResult = { ok: true; callId: string; payload: Record<string, unknown>; model: string; engine: 'gemini' | 'openai' } | BeginFailure

export interface BeginInput {
  ctx: CallContext
  /** What the start limit counts by: the address of the request (web), the caller's number (phone) */
  limitKey: { ip: string; key: string }
  /** Who is counted for strikes, blocks and the day's limits */
  visitor: Visitor
  /** The bot check, run after the minutes and before the strikes (the web form's). Answers the check's word, or a refusal. */
  humanCheck?: () => Promise<{ ok: true; word: string } | BeginFailure>
  /** The WebRTC engine's offer (web only) */
  sdp?: string
  /** T-229: a phone call: the caller's number as it arrived, and whether it was hidden */
  phone?: PhoneSetup
}

const fail = (status: number, code: string, message: string, more?: Record<string, unknown>): BeginFailure => ({ ok: false, status, code, message, ...(more && { more }) })
const notThere = () => fail(404, 'NOT_FOUND', 'Not found')

export async function beginCall(db: Db, input: BeginInput): Promise<BeginResult> {
  const { ctx } = input
  if (!assistantOpen(ctx.tenantId)) return notThere()
  const limit = await checkRateLimit('assistant_start', { ip: input.limitKey.ip, key: input.limitKey.key })
  if (!limit.allowed) return { ...fail(429, 'RATE_LIMITED', 'Too many requests'), response: rateLimitedResponse(limit) }

  // T-221: this business's calls that went silent are ended first, so its minutes and its calls at once are right
  await sweepStaleCalls(db, ctx.tenantId).catch((error) => console.error('[Assistant] the stale calls could not be ended:', error instanceof Error ? error.name : 'unknown error'))
  const state = await loadAssistant(db, ctx.tenantId)
  if (!state) return notThere()
  if (ctx.kind === 'owner_test') {
    if (!state.testMinutes.left) return fail(409, 'NO_TEST_MINUTES', 'You have used this month’s test minutes. They start again next month.')
  } else {
    const why = customerAvailability(state, ctx.placedOn)
    if (why === 'off') return notThere()
    if (why) return { ...fail(409, 'UNAVAILABLE', "Calls aren't available right now", { callBack: true }), ...(why === 'no_minutes' && { why: 'no_minutes' as const }) }
  }

  let humanCheck = 'not_needed'
  if (input.humanCheck) {
    const human = await input.humanCheck()
    if (!human.ok) return human
    humanCheck = human.word
  }

  const secret = sessionSecret()
  if (!secret) return fail(503, 'NOT_CONFIGURED', 'Calls are not set up on this server.')
  const visitor = input.visitor
  const now = new Date()
  const nowSeconds = Math.floor(now.getTime() / 1000)
  // Strikes, blocks and the day's limits. The owner's own test is not a visitor: it is only read, never counted.
  const start = ctx.kind === 'owner_test' ? { allowed: true as const, status: await guardStatus(guardStore(), visitor, null, nowSeconds, CALL_GUARD) } : await startCall(guardStore(), visitor, ctx.tenantId, nowSeconds, CALL_GUARD)
  if (!start.allowed) return { ...fail(403, 'UNAVAILABLE', start.message, { callBack: true }), ...(start.why === 'blocked' && { why: 'blocked' as const }) }

  const business = await loadVoiceBusiness(db, ctx.tenantId)
  if (!business) return notThere()

  // The engine is the deployment's, never the business's or the page's.
  // T-229: a phone call runs on Gemini Live whatever the deployment's engine (the WebRTC engine needs a browser).
  const engine = !input.phone && resolveVoiceEngine(process.env) === 'openai' && openAiEnabled() ? 'openai' : 'gemini'
  if (engine === 'openai' && !input.sdp) return fail(409, 'ENGINE', 'Reload the page and try again.', { engine })
  const voice = engine === 'gemini' ? state.voice : (comparisonVoices(resolveComparisonModel('voice_call_openai', process.env).model)?.default ?? '')

  const calendar = state.switches.bookings && calendarOpen(ctx.tenantId) ? await loadCalendar(db, ctx.tenantId).catch(() => null) : null
  // T-215: the call keeps how the business had her set as it started (shown on the call's own page)
  const setup = { prices: state.switches.prices, bookings: state.switches.bookings, canBook: Boolean(calendar?.saved), questions: state.switches.questions, advice: state.switches.advice, pace: state.pace }
  // T-216: what the business has taught her: its confirmed facts and its notes, and whether there is text to look things up in
  const knowledge = await loadKnowledge(db, ctx.tenantId, state.notes)
  // T-221: the call's start is ONE step in the database: calls live now, minutes used counting the live ones,
  // and this estimate page's calls today. Parallel starts wait for each other, so none slips through.
  const minutes = ctx.kind === 'owner_test' ? state.testMinutes : state.minutes
  const started = await startCallRow(db, {
    tenantId: ctx.tenantId,
    kind: ctx.kind,
    placedOn: ctx.placedOn,
    quoteId: ctx.quoteId,
    engine,
    voice,
    contact: ctx.contact,
    setup,
    state: startingState(ctx.contact),
    sinceIso: minutes.per === 'month' ? billingMonth(now).startIso : null,
    limitSeconds: minutes.limitSeconds,
  })
  if (!started.ok) {
    if (ctx.kind === 'owner_test') return started.why === 'busy' ? fail(409, 'BUSY', 'A call is already in progress. Try again when it has ended.') : fail(409, 'NO_TEST_MINUTES', 'You have used this month’s test minutes. They start again next month.')
    // a visitor is never told about the business's plan or its limits: only that a call cannot start now
    return { ...fail(409, 'UNAVAILABLE', "Calls aren't available right now", { callBack: true }), why: started.why === 'no_minutes' ? 'no_minutes' : 'busy' }
  }
  const callId = started.id
  const opened = await openCall({
    kind: ctx.kind,
    business,
    engine,
    voice,
    contact: ctx.contact,
    userId: ctx.userId,
    visitor,
    callId,
    secret,
    setup: {
      basedIn: business.basedIn,
      generalAdvice: state.switches.advice,
      prices: state.switches.prices,
      canBook: Boolean(calendar?.saved),
      questions: state.switches.questions,
      greeting: state.greeting,
      urgent: state.urgent,
      answers: state.answers,
      quote: ctx.quote,
      real: true,
      pace: state.pace,
      facts: knowledge.facts,
      notes: knowledge.notes,
      canLookUp: knowledge.canLookUp,
      // T-221: a booked visit is found, moved or cancelled only on a call from the customer's own estimate page
      canChangeVisits: ctx.kind === 'customer' && ctx.placedOn === 'estimate' && Boolean(ctx.quoteId),
      ...(input.phone && { phone: input.phone }),
    },
    quoteId: ctx.quoteId,
    quoteToken: ctx.quoteToken,
    sdp: input.sdp,
    guard: start.status,
    humanCheck,
    now,
    // T-224 (B1): a typical price that had to be worked out now is kept on its service for the next call
    db,
  })
  if (!opened.ok) {
    // a call that never opened used nothing and is not kept
    await db.from('assistant_calls').delete().eq('id', callId).eq('tenant_id', ctx.tenantId)
    return fail(opened.status, opened.code, opened.message, { callBack: ctx.kind === 'customer' })
  }
  await db.from('assistant_calls').update({ model: opened.model }).eq('id', callId).eq('tenant_id', ctx.tenantId)
  return { ok: true, callId, payload: opened.payload, model: opened.model, engine }
}
