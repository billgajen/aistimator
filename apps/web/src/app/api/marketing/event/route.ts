import { NextResponse } from 'next/server'
import { checkPublicRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { metaConsentAllows, metaCookies, sendMetaEvent, type MetaEventName } from '@/lib/meta-capi'
import { readConsent } from '@/lib/cookie-consent'
import { VISITOR_COUNTRY_HEADER, cleanVisitorCountry } from '@/lib/visitor-country'
import { jsonRoute } from '@/lib/api-route'

/**
 * POST /api/marketing/event (T-144) — the server half of a browser Pixel
 * event (Conversions API), for events that happen client-side (signup).
 * Only whitelisted events; rate limited; the email is hashed before it
 * leaves the server and is never logged.
 *
 * T-236: and StartSignup (a main sign-up button pressed, or the sign-up page opened), under the same checks.
 * It carries no email: one given with it is ignored. Neither event's body is logged.
 */
const ALLOWED: ReadonlySet<string> = new Set<MetaEventName>(['CompleteRegistration', 'StartSignup'])
/** The events that may carry the sign-up email (hashed before it leaves) */
const WITH_EMAIL: ReadonlySet<string> = new Set<MetaEventName>(['CompleteRegistration'])
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const EVENT_ID = /^[A-Za-z0-9_-]{8,64}$/

async function POST(request: Request) {
  const ip = getClientIp(request)
  const rate = await checkPublicRateLimit('marketing', { ip, tenantKey: 'marketing' })
  if (!rate.allowed) return rateLimitedResponse(rate)

  let body: { eventName?: string; eventId?: string; email?: string; pageUrl?: string; country?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid JSON' } }, { status: 400 })
  }
  if (!body.eventName || !ALLOWED.has(body.eventName) || !body.eventId || !EVENT_ID.test(body.eventId)) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Unknown event' } }, { status: 400 })
  }
  // T-226 (G): a visitor from the UK, the EU/EEA or Switzerland, or a business signing up in one of those
  // countries (`country`, from the sign-up form), is sent only after accepting marketing cookies
  const cookieHeader = request.headers.get('cookie')
  const consent = readConsent(cookieHeader ?? '')
  const visitorCountry = cleanVisitorCountry(request.headers.get(VISITOR_COUNTRY_HEADER))
  const businessCountry = typeof body.country === 'string' ? cleanVisitorCountry(body.country) : null
  // T-226: Global Privacy Control (the browser's Sec-GPC header) is an opt-out wherever the visitor is: no event either
  const gpc = request.headers.get('sec-gpc') === '1'
  if (gpc || !metaConsentAllows(visitorCountry, consent) || !metaConsentAllows(businessCountry, consent)) {
    return NextResponse.json({ ok: true, sent: false })
  }
  const { fbp, fbc } = metaCookies(cookieHeader)
  const result = await sendMetaEvent({
    eventName: body.eventName as MetaEventName,
    eventId: body.eventId,
    email: WITH_EMAIL.has(body.eventName) && typeof body.email === 'string' && EMAIL.test(body.email) ? body.email : null,
    clientIp: ip,
    userAgent: request.headers.get('user-agent'),
    fbp,
    fbc,
    eventSourceUrl: typeof body.pageUrl === 'string' ? body.pageUrl.slice(0, 300) : undefined,
  })
  return NextResponse.json({ ok: true, sent: result.sent })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
