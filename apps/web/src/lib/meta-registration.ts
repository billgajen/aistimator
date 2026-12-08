/**
 * T-239: Meta's CompleteRegistration means one thing: a NEW account's email was confirmed.
 *
 * - At sign-up (`startSignup`), only when the account is new, the server stores an event id in the account's
 *   metadata (`signup_meta_event_id`), beside the cookie choice it already stores. An address that already has an
 *   account stores nothing; the route answers the same either way.
 * - At the FIRST confirmation (`POST /api/auth/confirm`), after the answer (so the person never waits for it), the
 *   account is claimed in its app metadata (which the user cannot change), whatever the outcome, so no later
 *   confirmation or reload can send again. Then, only when the claim was written and the rules allow it (Global Privacy Control off; a visitor or a business in the UK, the EU/EEA or Switzerland only
 *   with marketing consent, as T-226 G), ONE server event goes to Meta with that id, the email hashed, the `_fbp` /
 *   `_fbc` cookies, the address and the browser of the request.
 * - The browser half: lib/meta-registered.ts.
 *
 * Nothing is logged but an error's code.
 */
import { randomBytes } from 'node:crypto'
import { MARKETING_CONSENT_METADATA_KEY, cleanMarketingConsent } from '@/lib/cookie-consent'
import { VISITOR_COUNTRY_HEADER, cleanVisitorCountry } from '@/lib/visitor-country'
import { metaConsentAllows, metaCookies, sendMetaEvent } from '@/lib/meta-capi'
import { getClientIp } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/server'
import { afterResponse } from '@/lib/assistant/after-response'
import { REGISTRATION_EVENT_ID } from '@/lib/meta-registered'

/** In the account's user metadata: the event id made at sign-up */
export const REGISTRATION_EVENT_KEY = 'signup_meta_event_id'
/** In the account's app metadata: `{ at, allowed }`, written once, at the first confirmation */
export const REGISTRATION_CLAIM_KEY = 'meta_registration'

export function newRegistrationEventId(): string {
  return randomBytes(16).toString('hex')
}

export function cleanRegistrationEventId(value: unknown): string | null {
  return typeof value === 'string' && REGISTRATION_EVENT_ID.test(value) ? value : null
}

/** The consent rules of T-226 G, for the confirmation */
export function registrationAllowed(input: { gpc: boolean; consent: unknown; visitorCountry: string | null; businessCountry: string | null }): boolean {
  return !input.gpc && metaConsentAllows(input.visitorCountry, input.consent) && metaConsentAllows(input.businessCountry, input.consent)
}

export interface ConfirmedUser {
  id: string
  email?: string | null
  user_metadata?: Record<string, unknown> | null
  app_metadata?: Record<string, unknown> | null
}

/**
 * The first confirmation of a new account: decides now (no wait), then AFTER the answer claims the account and, only
 * if the claim was written and the rules allow it, sends the one CompleteRegistration. Nothing here delays the person:
 * the confirmation link is single-use (`verifyOtp`), so only one request reaches this for an account, and the claim
 * stops any later one. Returns the event id when the event is to go (for the browser half), else null. Never throws.
 */
export function reportRegistration(
  request: Request,
  user: ConfirmedUser,
  later: (work: Promise<unknown>) => void = afterResponse
): string | null {
  const eventId = cleanRegistrationEventId(user.user_metadata?.[REGISTRATION_EVENT_KEY])
  if (!eventId || user.app_metadata?.[REGISTRATION_CLAIM_KEY]) return null
  const allowed = registrationAllowed({
    gpc: request.headers.get('sec-gpc') === '1',
    consent: cleanMarketingConsent(user.user_metadata?.[MARKETING_CONSENT_METADATA_KEY]),
    visitorCountry: cleanVisitorCountry(request.headers.get(VISITOR_COUNTRY_HEADER)),
    businessCountry: cleanVisitorCountry(typeof user.user_metadata?.country === 'string' ? user.user_metadata.country : null),
  })
  const { fbp, fbc } = metaCookies(request.headers.get('cookie'))
  const event = {
    eventName: 'CompleteRegistration',
    eventId,
    email: user.email ?? null,
    clientIp: getClientIp(request),
    userAgent: request.headers.get('user-agent'),
    fbp,
    fbc,
    eventSourceUrl: `${new URL(request.url).origin}/auth/confirm`,
  } as const
  later(
    (async () => {
      // claimed before anything is sent: a claim that fails sends nothing (never twice)
      try {
        const { error } = await createAdminClient().auth.admin.updateUserById(user.id, { app_metadata: { [REGISTRATION_CLAIM_KEY]: { at: new Date().toISOString(), allowed } } })
        if (error) {
          console.error(`[Meta] Sign-up not claimed (${error.code ?? error.status ?? 'unknown'})`)
          return
        }
      } catch {
        console.error('[Meta] Sign-up not claimed (error)')
        return
      }
      if (allowed) await sendMetaEvent(event)
    })()
  )
  return allowed ? eventId : null
}
