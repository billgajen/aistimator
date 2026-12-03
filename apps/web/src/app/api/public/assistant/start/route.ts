import { NextResponse, type NextRequest } from 'next/server'
import { comparisonVoices, resolveComparisonModel, resolveVoiceEngine } from '@qolumns/shared'
import { assistantOpen } from '@/lib/assistant-open'
import { loadVoiceBusiness } from '@/lib/assistant/business'
import { startCallRow, sweepStaleCalls } from '@/lib/assistant/calls'
import { startingState } from '@/lib/assistant/call-state'
import { resolveContext } from '@/lib/assistant/context'
import { deviceIdOf, ipHashOf, startCall, guardStatus } from '@/lib/assistant/guard'
import { CALL_GUARD } from '@/lib/assistant/guard-config'
import { guardStore } from '@/lib/assistant/guard-store'
import { CHECK_NOT_RUN_MESSAGE, HUMAN_CHECK_MESSAGE, HUMAN_CHECK_TIMEOUT_MS, humanCheckOf, mayStartCall, refusalCodeOf, refusalLogLine } from '@/lib/assistant/human-check'
import { openAiEnabled } from '@/lib/assistant/openai-live'
import { readBody } from '@/lib/assistant/route-session'
import { sessionSecret } from '@/lib/assistant/session'
import { loadKnowledge } from '@/lib/assistant/knowledge-store'
import { billingMonth, customerAvailability, loadAssistant } from '@/lib/assistant/settings'
import { openCall } from '@/lib/assistant/start'
import { calendarOpen } from '@/lib/calendar-open'
import { loadCalendar } from '@/lib/calendar/store'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/server'
import { verifyTurnstileToken } from '@/lib/turnstile'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const fail = (status: number, code: string, message: string, more: Record<string, unknown> = {}) => NextResponse.json({ error: { code, message }, ...more }, { status })
const notThere = () => fail(404, 'NOT_FOUND', 'Not found')
/** What the platform's test page is sent and a customer's page is not: what a call costs us, how the engine is tuned, and counts of other visitors */
const NOT_FOR_A_CUSTOMER = ['prices', 'minutePrice', 'backendPrice', 'tuning', 'guard']

/**
 * POST /api/public/assistant/start (T-214)
 *
 * Starts one call with a business's assistant: a customer's from an estimate page
 * (`{ quoteId, token }`), a visitor's from a quote link or website form (`{ tenantKey, contact }`),
 * or the owner's own test (`{ ownerTest: true }`, signed in). In order: whose call it is
 * (lib/assistant/context.ts); the assistant is open for that business and switched on, and it has
 * minutes left; the bot check where a visitor typed their own details; blocks and the day's
 * limits; then the call is opened the one way every call is, and recorded.
 *
 * When she cannot start, the answer says why in a way the page can act on (`callBack: true`: show
 * the "Request a call-back" form), never a reason that tells a visitor about the business's plan.
 * For a business the assistant is not open for, the route is not there (404).
 */
async function POST(request: NextRequest) {
  const ip = getClientIp(request)
  const body = await readBody(request, 40_000)
  if (!body) return fail(400, 'INVALID_REQUEST', 'Something is missing. Reload the page and try again.')
  const db = createAdminClient()
  try {
    const found = await resolveContext(db, body)
    if (!found.ok) return fail(found.status, found.code, found.message, found.fields ? { fields: found.fields } : {})
    const ctx = found.context
    if (!assistantOpen(ctx.tenantId)) return notThere()
    const limit = await checkRateLimit('assistant_start', { ip, key: ctx.tenantId })
    if (!limit.allowed) return rateLimitedResponse(limit)

    // T-221: this business's calls that went silent are ended first, so its minutes and its calls at once are right
    await sweepStaleCalls(db, ctx.tenantId).catch((error) => console.error('[Assistant] the stale calls could not be ended:', error instanceof Error ? error.name : 'unknown error'))
    const state = await loadAssistant(db, ctx.tenantId)
    if (!state) return notThere()
    if (ctx.kind === 'owner_test') {
      if (!state.testMinutes.left) return fail(409, 'NO_TEST_MINUTES', 'You have used this month’s test minutes. They start again next month.')
    } else {
      const why = customerAvailability(state, ctx.placedOn)
      if (why === 'off') return notThere()
      if (why) return fail(409, 'UNAVAILABLE', "Calls aren't available right now", { callBack: true })
    }

    // A visitor who typed their own details passes the bot check first: a call costs money from its first second
    let humanCheck = 'not_needed'
    if (ctx.kind === 'customer' && ctx.placedOn !== 'estimate') {
      const verification = await verifyTurnstileToken(typeof body.turnstileToken === 'string' ? body.turnstileToken : undefined, ip, HUMAN_CHECK_TIMEOUT_MS)
      const human = humanCheckOf(verification)
      if (!mayStartCall(human)) {
        // T-218b: which of the three it was is in the log (names only), and the page is told the two refusals apart
        console.warn(refusalLogLine(verification, ctx.placedOn, body.checkNote))
        return human === 'failed' ? fail(403, refusalCodeOf(human), HUMAN_CHECK_MESSAGE) : fail(403, refusalCodeOf(human), CHECK_NOT_RUN_MESSAGE, { callBack: true })
      }
      humanCheck = human
    }

    const secret = sessionSecret()
    if (!secret) return fail(503, 'NOT_CONFIGURED', 'Calls are not set up on this server.')
    const visitor = { deviceId: deviceIdOf(body.deviceId), ipHash: ipHashOf(ip, secret) }
    const now = new Date()
    const nowSeconds = Math.floor(now.getTime() / 1000)
    // Strikes, blocks and the day's limits. The owner's own test is not a visitor: it is only read, never counted.
    const start = ctx.kind === 'owner_test' ? { allowed: true as const, status: await guardStatus(guardStore(), visitor, null, nowSeconds, CALL_GUARD) } : await startCall(guardStore(), visitor, ctx.tenantId, nowSeconds, CALL_GUARD)
    if (!start.allowed) return fail(403, 'UNAVAILABLE', start.message, { callBack: true })

    const business = await loadVoiceBusiness(db, ctx.tenantId)
    if (!business) return notThere()

    // The engine is the deployment's, never the business's or the page's
    const engine = resolveVoiceEngine(process.env) === 'openai' && openAiEnabled() ? 'openai' : 'gemini'
    const sdp = typeof body.sdp === 'string' && body.sdp.length > 0 && body.sdp.length < 20_000 ? body.sdp : undefined
    if (engine === 'openai' && !sdp) return fail(409, 'ENGINE', 'Reload the page and try again.', { engine })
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
      return fail(409, 'UNAVAILABLE', "Calls aren't available right now", { callBack: true })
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
      },
      quoteId: ctx.quoteId,
      quoteToken: ctx.quoteToken,
      sdp,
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
    // What a customer's page is sent: enough to connect and to draw the screen. Never her instructions, never a price of ours.
    const payload = Object.fromEntries(Object.entries(opened.payload).filter(([key]) => !NOT_FOR_A_CUSTOMER.includes(key)))
    return NextResponse.json({ ...payload, guard: { blocked: false, blockedUntil: null, strikes: 0, deviceCallsToday: null, businessCallsToday: null, unavailable: false } })
  } catch (error) {
    console.error('[Assistant] Could not start a call:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'The call could not be started.', { callBack: true })
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
