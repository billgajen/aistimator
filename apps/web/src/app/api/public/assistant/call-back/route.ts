import { NextResponse, type NextRequest } from 'next/server'
import { ASSISTANT } from '@qolumns/shared'
import { assistantOpen } from '@/lib/assistant-open'
import { createCall, endCall } from '@/lib/assistant/calls'
import { resolveContext } from '@/lib/assistant/context'
import { generateCallBackEmailHtml } from '@/lib/assistant/email-templates'
import { callUrl } from '@/lib/assistant/notify'
import { readBody } from '@/lib/assistant/route-session'
import { loadAssistant } from '@/lib/assistant/settings'
import { resolveBusinessEmail } from '@/lib/business-email'
import { isPostmarkConfigured, sendEmail } from '@/lib/postmark'
import { notifyPhonesOfCall } from '@/lib/push'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/server'
import { HUMAN_CHECK_FAILED_MESSAGE, verifyTurnstileToken } from '@/lib/turnstile'

export const dynamic = 'force-dynamic'

const fail = (status: number, code: string, message: string, more: Record<string, unknown> = {}) => NextResponse.json({ error: { code, message }, ...more }, { status })
const short = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/**
 * POST /api/public/assistant/call-back (T-214)
 *
 * "Request a call-back": what a customer is offered when a call cannot start (the business's
 * minutes are used, the visitor is over a limit, the engine is down, the microphone was refused).
 * It is never a dead button. The request is kept with the business's calls (it used no minutes),
 * and the business is emailed and its phones told. Only for a business the assistant is open for
 * and switched on; for any other the route is not there.
 */
export async function POST(request: NextRequest) {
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
    const callId = await createCall(db, { tenantId: ctx.tenantId, kind: 'call_back_form', placedOn: ctx.placedOn, quoteId: ctx.quoteId, contact })
    await db
      .from('assistant_calls')
      .update({ events_json: [{ at: new Date().toISOString(), kind: 'call_back', text: reason || 'Asked for a call back.' }, ...(when ? [{ at: new Date().toISOString(), kind: 'preferred_time', text: when }] : [])], outcome: 'call_back', needs_action: true, notes_sent_at: new Date().toISOString() })
      .eq('id', callId)
      .eq('tenant_id', ctx.tenantId)
    await endCall(db, ctx.tenantId, callId, { reason: 'form' })
    const who = contact.name || 'A customer'
    const to = isPostmarkConfigured() ? await resolveBusinessEmail(db, ctx.tenantId) : null
    if (to) await sendEmail({ from: { kind: 'business' }, to, subject: `Call-back wanted: ${who}`, htmlBody: generateCallBackEmailHtml({ who, phone: contact.phone, email: contact.email, reason, when, callUrl: callUrl(callId) }), tag: 'assistant-call-back' })
    await notifyPhonesOfCall(ctx.tenantId, `Call-back wanted: ${who}`, { callId, quoteId: ctx.quoteId }, db)
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[Assistant] call-back failed:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'We could not send that just now. Please try again.')
  }
}
