/**
 * T-239: the browser half of Meta's CompleteRegistration. Client-safe (no server module).
 *
 * `POST /api/auth/confirm` sends the server half the first time a new account's email is confirmed, and, when this
 * browser may run the pixel, sets `q_registered` (10 minutes) holding the event id. The dashboard's first page reads
 * it, deletes it first (so a failure never fires twice), and fires the pixel's CompleteRegistration with the same id,
 * so Meta counts one sign-up.
 */
export const REGISTERED_COOKIE = 'q_registered'
export const REGISTERED_MAX_AGE_SECONDS = 600
/** A server-made event id: 32 lower-case hex characters */
export const REGISTRATION_EVENT_ID = /^[a-f0-9]{32}$/

/** The event id waiting in the cookie, or null */
export function registeredEventId(cookieText: string): string | null {
  const value = cookieText.match(new RegExp(`(?:^|;\\s*)${REGISTERED_COOKIE}=([^;]*)`))?.[1]?.trim() ?? ''
  return REGISTRATION_EVENT_ID.test(value) ? value : null
}
