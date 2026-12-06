import { NextResponse, type NextRequest } from 'next/server'
import { callActions } from '@/lib/assistant/actions'
import { businessForTool } from '@/lib/assistant/business-cache'
import { addEvent } from '@/lib/assistant/calls'
import { CAP_WORDS, TOOL_COUNTER, claim, keep, liveCall, release } from '@/lib/assistant/call-state'
import { addTimelineTool } from '@/lib/assistant/timeline'
import { demoActions, demoCard } from '@/lib/assistant/demo'
import { isStrike, strikeOnce } from '@/lib/assistant/guard'
import { CALL_GUARD } from '@/lib/assistant/guard-config'
import { guardStore } from '@/lib/assistant/guard-store'
import { readBody, sessionOf } from '@/lib/assistant/route-session'
import { kindOf, sessionSecret, type CallSession } from '@/lib/assistant/session'
import { EMAIL_NEEDED_STATUS, NO_PRICE_STATUS, TOOL_NAMES, runTool, toolResponse, type ToolName, type ToolOutcome } from '@/lib/assistant/tools'
import { previewPriceNow } from '@/lib/pricing-preview'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })

/**
 * POST /api/public/assistant/tool (T-214)
 *
 * One of her tool calls, passed through by the call's page (a tap on a free time comes the same
 * way). The business and the call are the SIGNED session's and nothing else's: no argument can
 * name another business, and a page cannot change the session without breaking its signature.
 * Each tool is real here (lib/assistant/actions.ts) and is held to what the business has switched
 * on. Nothing of a call is logged: not the arguments, not the answer.
 *
 * T-221: the session says only WHICH call this is. What has happened on the call (her notes, the
 * caller's corrected details, how many of each thing it has done) is read from the call's own row
 * and written back to it (lib/assistant/call-state.ts), so an older session sent again changes
 * nothing: no second estimate, no visit past the cap, nothing more passed on. And a session works
 * only while its call is live.
 */
async function POST(request: NextRequest) {
  const body = await readBody(request, 30_000)
  if (!body) return fail(400, 'INVALID_REQUEST', 'A tool call needs a session and a name.')
  const secret = sessionSecret()
  if (!secret) return fail(503, 'NOT_CONFIGURED', 'Calls are not set up on this server.')
  const nowSeconds = Math.floor(Date.now() / 1000)
  const session = await sessionOf(body.session, secret, nowSeconds)
  if (!session) return fail(401, 'INVALID_SESSION', 'This call has ended.')
  const limit = await checkRateLimit('assistant_call', { ip: getClientIp(request), key: session.callId })
  if (!limit.allowed) return rateLimitedResponse(limit)

  try {
    const started = Date.now()
    const db = createAdminClient()
    // T-221: the call must be this business's own and still live, and its state is the ROW'S: what the session
    // carries of the caller's details and of the call so far is not read.
    const call = await liveCall(db, session.tenantId, session.callId)
    if (!call) return fail(401, 'INVALID_SESSION', 'This call has ended.')
    // (the contact is the row's once the call has one there; before that, the one the server SIGNED as the call started:
    // sessions are never handed out again, so that is always the starting one. A demo call keeps no contact on its row.)
    const now: Pick<CallSession, 'contact' | 'notes'> = { contact: call.state.contact ?? session.contact, notes: call.state.notes }
    const kind = kindOf(session) === 'owner_test' ? 'owner_test' : 'customer'
    // T-219: the website's demo call: her tools answer as on a real call and do nothing (lib/assistant/demo.ts)
    const demo = kindOf(session) === 'demo'
    const name: ToolName | null = (TOOL_NAMES as readonly unknown[]).includes(body.name) ? (body.name as ToolName) : null
    const answer = (outcome: ToolOutcome) => NextResponse.json({ ok: false, response: toolResponse(outcome, now.notes), code: outcome.ok ? undefined : outcome.code, ms: Date.now() - started })

    // T-221: the call's caps, counted on its row before anything is done. A count that the tool then did not use is given back.
    if (!(await claim(db, session.tenantId, session.callId, 'tools'))) return answer({ ok: false, code: 'CALL_LIMIT', message: CAP_WORDS.tools })
    let counter = name ? TOOL_COUNTER[name] : undefined
    if (counter && !(await claim(db, session.tenantId, session.callId, counter))) {
      if (counter === 'estimatesSent') {
        // the call's one estimate has gone (or is going): the tool is run with that known, and answers "it's already
        // on its way" without making anything. Nothing was counted here, so there is nothing to give back.
        now.notes = { ...now.notes, estimateSent: true }
        counter = undefined
      } else {
        const capped: ToolOutcome = { ok: false, code: 'CALL_LIMIT', message: CAP_WORDS[counter] }
        await addTimelineTool(db, session.tenantId, session.callId, { name: String(body.name).slice(0, 40), ok: false, ms: Date.now() - started, code: capped.code })
        return answer(capped)
      }
    }

    // The business is the session's. Nothing in `body.args` is read to find it.
    // T-224 (B5): a tool that prices nothing is given the business without its services, rules and questions; and
    // where Upstash is set up, what was read is kept for a few minutes (business-cache.ts: the business's own
    // configuration only, never anything of a caller, and never past a save of a service or of her settings).
    const mine = await businessForTool(db, session.tenantId, name)
    if (!mine) return fail(404, 'NO_BUSINESS', 'There is no such business.')
    const { business, switches } = mine
    // the quote is the ROW'S: a call from the customer's own estimate page, and only that, may touch a booked visit
    const quoteId = kind === 'customer' && !demo ? call.quoteId : null
    let outcome: ToolOutcome
    try {
      outcome = await runTool({ business, session: { ...now, quoteId } }, body.name, body.args, {
        price: previewPriceNow,
        actions: demo ? demoActions(business) : callActions({ db, business, session: { ...session, quoteId }, kind }),
        allow: demo ? { estimates: true, bookings: true, lookUp: false, visits: false } : { estimates: switches.prices === 'full', bookings: switches.bookings, lookUp: switches.questions, visits: Boolean(quoteId) },
      })
    } catch (error) {
      if (counter) await release(db, session.tenantId, session.callId, counter)
      throw error
    }
    // what was counted and then refused (a missing answer, a time just taken) is given back; and so is an estimate
    // that could NOT be sent (T-215: asked again once it can be made, it goes: nothing was made the first time)
    // T-234: and one that waits for the caller's email address (nothing was made yet)
    const notSent = counter === 'estimatesSent' && outcome.ok && (outcome.result.status === 'NOT SENT' || outcome.result.status === EMAIL_NEEDED_STATUS)
    if (counter && (!outcome.ok || notSent)) await release(db, session.tenantId, session.callId, counter)
    // T-220: what she did, kept for the platform's own page: the tool, when, whether it worked, the card it made
    await addTimelineTool(db, session.tenantId, session.callId, { name: String(body.name).slice(0, 40), ok: outcome.ok, ms: Date.now() - started, ...(outcome.ok ? { ...(outcome.card && { card: outcome.card.type }), ...(typeof outcome.result.status === 'string' && { status: outcome.result.status }) } : { code: outcome.code }) })
    if (!outcome.ok) return answer(outcome)

    const next: Pick<CallSession, 'contact' | 'notes'> = outcome.change ? { contact: outcome.change.contact ?? now.contact, notes: outcome.change.notes ?? now.notes } : now
    // T-221: what changed is kept on the call's row, each part on its own (requests of one call can overlap)
    if (outcome.change?.notes) await keep(db, session.tenantId, session.callId, 'notes', next.notes)
    if (outcome.change?.contact) await keep(db, session.tenantId, session.callId, 'contact', next.contact)
    // a price given is kept on the call: the notes say what the engine said, not what was heard
    // T-234: and so are the details of one she could give no price for: the team is to price it ("To be confirmed by the team")
    const needsPrice = body.name === 'get_estimate' && outcome.result.status === NO_PRICE_STATUS
    if (body.name === 'get_estimate' && (outcome.engine || needsPrice)) {
      await addEvent(db, session.tenantId, session.callId, { kind: 'estimate', text: String(outcome.result.service ?? ''), data: { total: outcome.engine ? outcome.engine.total : null, ...(needsPrice && { needsPrice: true }), serviceId: next.notes.last?.serviceId, answers: next.notes.last?.answers } }).catch((error: unknown) => {
        // T-225: said, by its name only: the after-call notes then lack this price (the call itself is not stopped)
        console.error("[Assistant] a call's estimate could not be kept on the call:", error instanceof Error ? error.name : 'unknown error')
      })
    }
    // T-234: the estimate was asked for by email and there is no address yet: the notes say so if none is captured
    if (body.name === 'send_estimate' && outcome.result.status === EMAIL_NEEDED_STATUS && !now.notes.sendPending) {
      await addEvent(db, session.tenantId, session.callId, { kind: 'email_needed', text: now.notes.estimates.at(-1)?.service ?? now.notes.needsPrice?.at(-1) ?? 'the estimate' }).catch((error: unknown) => {
        // T-225: said, by its name only: the notes then lack "Email address needed" (the call itself is not stopped)
        console.error('[Assistant] an email-needed mark could not be kept on the call:', error instanceof Error ? error.name : 'unknown error')
      })
    }
    // An off-topic or abusive ending is a strike for the device and the address the call started from: one a call
    if (outcome.end && isStrike(outcome.end)) await strikeOnce(guardStore(), session.callId, { deviceId: session.deviceId, ipHash: session.ipHash }, nowSeconds, CALL_GUARD)
    return NextResponse.json({ ok: true, response: toolResponse(outcome, next.notes), card: demo ? demoCard(outcome.card) : outcome.card, contact: demo ? undefined : outcome.contact, end: outcome.end, ms: Date.now() - started })
  } catch (error) {
    console.error('[Assistant] A tool call failed:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'That could not be done.')
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
