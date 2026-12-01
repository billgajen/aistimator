import { NextResponse } from 'next/server'
import { unstable_noStore as noStore } from 'next/cache'
import { askAddress, sendQuoteLinks } from '@/lib/ask-quote'
import { ASK_ANSWER } from '@/lib/start-screen'
import { checkPublicRateLimit, checkRateLimit, emailKey, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/server'
import { HUMAN_CHECK_FAILED_MESSAGE, verifyTurnstileToken } from '@/lib/turnstile'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/** Every answer takes at least this long, found or not, so how long it took says nothing */
const ANSWER_AFTER_MS = 1500
const same = () => NextResponse.json({ ok: true, message: ASK_ANSWER })
const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })

/**
 * POST /api/public/ask-quote   { tenantKey, email, turnstileToken?, website? }
 * T-217: "Ask about my quote". If this business has sent quotes to that address, their links are
 * emailed to it. THE ANSWER IS THE SAME WHATEVER WAS FOUND: the same words, the same status, and
 * no sooner than a fixed moment. Nothing about any quote or any customer is ever in it.
 *
 * Counted three ways before anything is sent: by the visitor's address, by the business, and by
 * the email address asked for (hashed), so nobody can be sent email after email.
 */
async function POST(request: Request) {
  const started = Date.now()
  const ip = getClientIp(request)
  const body = (await request.json().catch(() => null)) as { tenantKey?: unknown; email?: unknown; turnstileToken?: unknown; website?: unknown } | null
  const tenantKey = typeof body?.tenantKey === 'string' && /^[A-Za-z0-9_-]{6,120}$/.test(body.tenantKey) ? body.tenantKey : ''
  const email = askAddress(body?.email)
  // what a visitor can see for themselves is said plainly: an address that is not one, a form that is not a business's
  if (!tenantKey) return fail(400, 'INVALID_REQUEST', 'Something is missing. Reload the page and try again.')
  if (!email) return fail(400, 'VALIDATION_ERROR', 'Please enter the email address your quote was sent to.')
  const rate = await checkPublicRateLimit('ask_quote', { ip, tenantKey })
  if (!rate.allowed) return rateLimitedResponse(rate)
  const turnstile = await verifyTurnstileToken(typeof body?.turnstileToken === 'string' ? body.turnstileToken : undefined, ip)
  if (!turnstile.ok) return fail(403, 'HUMAN_CHECK_FAILED', HUMAN_CHECK_FAILED_MESSAGE)

  const work = (async () => {
    // the form's hidden field no person fills in: answered like everyone, and nothing is done
    if (typeof body?.website === 'string' && body.website.trim() !== '') return
    // one address is asked for only a few times an hour, whoever asks: past that, nothing more is sent to it
    const perAddress = await checkRateLimit('ask_quote_address', { key: `${tenantKey}:${emailKey(email)}` })
    if (!perAddress.allowed) return
    noStore()
    const db = createAdminClient()
    const { data: site } = await db.from('tenant_sites').select('tenant_id, is_active').eq('tenant_key', tenantKey).maybeSingle()
    const row = site as { tenant_id: string; is_active: boolean } | null
    if (!row || !row.is_active) return
    await sendQuoteLinks(db, row.tenant_id, email)
  })().catch((error) => console.error('[Ask] failed:', error instanceof Error ? error.name : 'unknown error'))

  await work
  const left = ANSWER_AFTER_MS - (Date.now() - started)
  if (left > 0) await new Promise((resolve) => setTimeout(resolve, left))
  return same()
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
