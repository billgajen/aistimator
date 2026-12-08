import { NextResponse } from 'next/server'
import { checkRateLimit, emailKey, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { verifyTurnstileToken, HUMAN_CHECK_FAILED_MESSAGE } from '@/lib/turnstile'
import { BUSINESS_NAME_MAX_LENGTH, EMAIL_NOT_SENT_MESSAGE, passwordProblem, siteOrigin, startSignup, validEmail } from '@/lib/auth-flow'
import { authError, readJson } from '@/lib/auth-route'
import { cleanSignupSource } from '@/lib/signup-source'
import { cleanHeardFrom } from '@/lib/signup-heard'
import { cleanTemplateId } from '@/lib/signup-template'
import { signupPlace } from '@/lib/signup-country'
import { VISITOR_COUNTRY_HEADER } from '@/lib/visitor-country'
import { cleanMarketingConsent } from '@/lib/cookie-consent'
import { jsonRoute } from '@/lib/api-route'
import { newRegistrationEventId } from '@/lib/meta-registration'

export const dynamic = 'force-dynamic'

/**
 * POST /api/auth/signup  (T-173)
 * Start a sign-up. In order: honeypot, rate limit (by address and by email),
 * human check, then the account and its confirmation email. The answer is the
 * same whether or not the address already has an account.
 *
 * T-237: the form no longer asks for a country, a currency or how they heard of us. The country is decided here
 * (`signupPlace`: the request's country, the `q_cc` cookie, the browser's time zone, the United States) and given
 * back as `country`, which the page sends with Meta's sign-up event for its consent check. A country or currency
 * in the body is not read.
 *
 * T-239: the answer is `{ ok: true }` alone, the same for a new address and one that already has an account (no
 * country, no event id). Meta's CompleteRegistration is sent at the first confirmation instead, never from here.
 */
async function POST(request: Request) {
  const body = await readJson(request)
  if (!body) return authError(400, 'VALIDATION_ERROR', 'Something was missing. Please try again.')

  // Honeypot: a field people never see. A filled one gets the ordinary answer and nothing happens.
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    console.warn('[Auth] Honeypot tripped on sign-up')
    return NextResponse.json({ ok: true })
  }

  const email = body.email
  if (!validEmail(email)) return authError(400, 'VALIDATION_ERROR', 'Enter a valid email address.')

  const ip = getClientIp(request)
  const rate = await checkRateLimit('signup', { ip, key: emailKey(email) })
  if (!rate.allowed) return rateLimitedResponse(rate)

  const turnstile = await verifyTurnstileToken(typeof body.turnstileToken === 'string' ? body.turnstileToken : undefined, ip)
  if (!turnstile.ok) return authError(403, 'VERIFICATION_FAILED', HUMAN_CHECK_FAILED_MESSAGE)

  const problem = passwordProblem(body.password)
  if (problem) return authError(400, 'VALIDATION_ERROR', problem)
  const businessName = typeof body.businessName === 'string' ? body.businessName.trim() : ''
  if (!businessName) return authError(400, 'VALIDATION_ERROR', 'Enter your business name.')
  if (businessName.length > BUSINESS_NAME_MAX_LENGTH) {
    return authError(400, 'VALIDATION_ERROR', `Keep the business name under ${BUSINESS_NAME_MAX_LENGTH} characters.`)
  }
  // T-150: the plan picked on the pricing page rides along; it never starts a checkout
  const selectedPlan = typeof body.plan === 'string' && /^[a-z0-9_]{1,40}$/.test(body.plan) ? body.plan : null

  const place = signupPlace({ countryHeader: request.headers.get(VISITOR_COUNTRY_HEADER), cookieText: request.headers.get('cookie'), timeZone: body.timeZone })
  const result = await startSignup({
    email,
    password: body.password as string,
    businessName,
    selectedPlan,
    // T-226: the country and currency (T-237: decided here, not chosen on the form); the database reads them when it creates the business
    place,
    // T-226 (G): 'accepted' | 'rejected' from a UK/EU visitor's cookie choice, or nothing
    marketingConsent: cleanMarketingConsent(body.marketingConsent),
    // T-239: the id of Meta's CompleteRegistration, sent at the first confirmation; none under Global Privacy Control
    metaEventId: request.headers.get('sec-gpc') === '1' ? null : newRegistrationEventId(),
    // T-225: the template picked on the site, as an id of the right shape; setup checks that it is one
    selectedTemplate: cleanTemplateId(body.template),
    // T-189: how they found us (campaign tags, the site they came from, the first page), cleaned here
    signupSource: cleanSignupSource(body.source),
    // T-223: the optional answer to "How did you hear about us?": one of the six choices, or nothing (T-237: the form no longer asks)
    heardFrom: cleanHeardFrom(body.heardFrom),
    origin: siteOrigin(request),
  })
  if (!result.ok) {
    return result.reason === 'email-not-sent'
      ? authError(503, 'EMAIL_NOT_SENT', EMAIL_NOT_SENT_MESSAGE)
      : authError(500, 'SIGNUP_FAILED', 'We could not create the account just now. Please try again.')
  }
  // T-239: the same answer for a new address and one that has an account (and for the honeypot): nothing more
  return NextResponse.json({ ok: true })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
