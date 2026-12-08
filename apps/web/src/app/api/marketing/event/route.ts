import { NextResponse } from 'next/server'
import { APP_DOMAIN } from '@qolumns/shared'
import { checkPublicRateLimit, checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { metaConsentAllows, metaCookies, sendMetaEvent } from '@/lib/meta-capi'
import { readConsent } from '@/lib/cookie-consent'
import { VISITOR_COUNTRY_HEADER, cleanVisitorCountry } from '@/lib/visitor-country'
import { looksLikeRobot } from '@/lib/robots'
import { START_SIGNUP_COOKIE, START_SIGNUP_EVENT_NAME as START_SIGNUP_EVENT, START_SIGNUP_WINDOW_SECONDS, startSignupPending } from '@/lib/start-signup-window'
import { jsonRoute } from '@/lib/api-route'

/**
 * POST /api/marketing/event (T-144) — the server half of a browser Pixel event (Conversions API).
 *
 * T-239: StartSignup ONLY (T-236: a main sign-up button pressed, or the sign-up page opened). CompleteRegistration is
 * refused (400): it is sent by the server alone, at a new account's first email confirmation (lib/meta-registration.ts),
 * so no script can make one. A StartSignup is answered `{ ok: true, sent: false }` and nothing goes to Meta when:
 *   - the request has no user agent, or a robot's (lib/robots.ts);
 *   - it is not from our own pages (Origin, or Referer when there is no Origin);
 *   - this visitor started one in the last 30 minutes (the `q_started` cookie this route sets), or this network
 *     address did (the `start_signup` limit: the address and the event);
 *   - Global Privacy Control, or a visitor from the UK, the EU/EEA or Switzerland without consent (T-226 G).
 * It carries no email (one given is ignored). Nothing of the body is logged.
 */
const EVENT_ID = /^[A-Za-z0-9_-]{8,64}$/
const notSent = () => NextResponse.json({ ok: true, sent: false })

/** Our own origins: the configured address, the main address (APP_DOMAIN), and the address this request came to */
function fromOurPages(request: Request): boolean {
  const said = request.headers.get('origin') ?? request.headers.get('referer')
  if (!said) return false
  let origin: string
  try {
    origin = new URL(said).origin
  } catch {
    return false
  }
  const ours = new Set<string>([`https://${APP_DOMAIN}`, new URL(request.url).origin])
  try {
    if (process.env.NEXT_PUBLIC_APP_URL) ours.add(new URL(process.env.NEXT_PUBLIC_APP_URL).origin)
  } catch {
    /* a malformed setting adds nothing */
  }
  return ours.has(origin)
}

async function POST(request: Request) {
  const ip = getClientIp(request)
  const rate = await checkPublicRateLimit('marketing', { ip, tenantKey: 'marketing' })
  if (!rate.allowed) return rateLimitedResponse(rate)

  let body: { eventName?: string; eventId?: string; pageUrl?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid JSON' } }, { status: 400 })
  }
  if (body?.eventName !== START_SIGNUP_EVENT || typeof body.eventId !== 'string' || !EVENT_ID.test(body.eventId)) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Unknown event' } }, { status: 400 })
  }

  if (looksLikeRobot(request.headers.get('user-agent')) || !fromOurPages(request)) return notSent()
  const cookieHeader = request.headers.get('cookie')
  if (startSignupPending(cookieHeader ?? '')) return notSent()

  // T-226 (G): Global Privacy Control anywhere; the UK, the EU/EEA or Switzerland only after accepting marketing cookies
  const gpc = request.headers.get('sec-gpc') === '1'
  const visitorCountry = cleanVisitorCountry(request.headers.get(VISITOR_COUNTRY_HEADER))
  const consent = readConsent(cookieHeader ?? '')
  if (gpc || !metaConsentAllows(visitorCountry, consent)) return notSent()

  // one per network address and 30 minutes (silent: the page never acts on the answer)
  const limit = await checkRateLimit('start_signup', { ip })
  if (!limit.allowed) return notSent()

  const { fbp, fbc } = metaCookies(cookieHeader)
  const result = await sendMetaEvent({
    eventName: START_SIGNUP_EVENT,
    eventId: body.eventId,
    email: null,
    clientIp: ip,
    userAgent: request.headers.get('user-agent'),
    fbp,
    fbc,
    eventSourceUrl: typeof body.pageUrl === 'string' ? body.pageUrl.slice(0, 300) : undefined,
  })
  const response = NextResponse.json({ ok: true, sent: result.sent })
  // this visitor's next 30 minutes start no other (the browser half reads the same cookie)
  response.cookies.set(START_SIGNUP_COOKIE, '1', { path: '/', maxAge: START_SIGNUP_WINDOW_SECONDS, sameSite: 'lax', secure: new URL(request.url).protocol === 'https:' })
  return response
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
