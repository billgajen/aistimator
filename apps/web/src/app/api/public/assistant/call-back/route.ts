import { NextResponse, type NextRequest } from 'next/server'
import { ASSISTANT } from '@qolumns/shared'
import { assistantOpen } from '@/lib/assistant-open'
import { recordCallBack } from '@/lib/assistant/call-back'
import { resolveContext } from '@/lib/assistant/context'
import { readBody } from '@/lib/assistant/route-session'
import { loadAssistant } from '@/lib/assistant/settings'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/server'
import { HUMAN_CHECK_FAILED_MESSAGE, verifyTurnstileToken } from '@/lib/turnstile'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

const fail = (status: number, code: string, message: string, more: Record<string, unknown> = {}) => NextResponse.json({ error: { code, message }, ...more }, { status })
const short = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/**
 * POST /api/public/assistant/call-back (T-214)
 *
 * "Request a call-back": what a customer is offered when a call cannot start (the business's
 * minutes are used, the visitor is over a limit, the engine is down, the microphone was refused).
 * It is never a dead button. The request is kept with the business's calls (it used no minutes).
 * T-219: it is a handover like any other (handover-store.ts): the business is emailed and its
 * phones told once, the customer gets the same promise in writing, and the answer carries it. Only for a business the assistant is open for
 * and switched on; for any other the route is not there.
 */
async function POST(request: NextRequest) {
  const ip = getClientIp(request)
  const body = await readBody(request, 20_000)
  if (!body) return fail(400, 'INVALID_REQUEST', 'Something is missing. Reload the page and try again.')
  const db = createAdminClient()
  try {
    const found = await resolveContext(db, { ...body, ownerTest: false })
    if (!found.ok) return fail(found.status, found.code, found.message, found.fields ? { fields: found.fields } : {})
    const ctx = found.context
    if (!assistantOpen(ctx.tenantId)) return fail(404, 'NOT_FOUND', 'Not found')
    const limit = await checkRateLimit('assistant_call_back', { ip, key: ctx.tenantId })
    if (!limit.allowed) return rateLimitedResponse(limit)
    const state = await loadAssistant(db, ctx.tenantId)
    if (!state?.enabled) return fail(404, 'NOT_FOUND', 'Not found')
    if (ctx.placedOn !== 'estimate') {
      const human = await verifyTurnstileToken(typeof body.turnstileToken === 'string' ? body.turnstileToken : undefined, ip)
      if (!human.ok) return fail(403, 'VERIFICATION_FAILED', HUMAN_CHECK_FAILED_MESSAGE)
    }
    if (!ctx.contact.phone && !ctx.contact.email) return fail(400, 'INVALID_CONTACT', 'Add a phone number or an email address so they can reach you.', { fields: { phone: 'Add a phone number so they can reach you.' } })
    const phone = short(body.phone, 60) || ctx.contact.phone
    const reason = short(body.reason, ASSISTANT.answerLimit)
    const when = short(body.when, 160) || null
    const contact = { ...ctx.contact, phone: phone || null }
    // T-229: the same request as a phone caller's when no minutes are left (lib/assistant/call-back.ts)
    const { passed } = await recordCallBack(db, { tenantId: ctx.tenantId, placedOn: ctx.placedOn, quoteId: ctx.quoteId, contact, reason, when })
    return NextResponse.json({ ok: true, ...(passed && { promise: passed.promise }) })
  } catch (error) {
    console.error('[Assistant] call-back failed:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'We could not send that just now. Please try again.')
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
