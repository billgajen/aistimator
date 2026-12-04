import { randomBytes } from 'crypto'
import { NextResponse } from 'next/server'
import { calendarFor } from '@/lib/calendar/portal'
import { consentUrl, googleConfigured } from '@/lib/calendar/google/api'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

const STATE_COOKIE = 'qolumns_google_state'

/**
 * GET /api/calendar/google/connect
 * T-228: "Connect Google". Sends the business to Google's consent screen. A random state goes with
 * it and into a short-lived cookie; the callback refuses anything that does not bring it back.
 */
async function GET() {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  if (!googleConfigured()) return NextResponse.redirect(new URL('/app/settings/calendar?google=unavailable', process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'))
  const state = randomBytes(24).toString('base64url')
  const res = NextResponse.redirect(consentUrl(state))
  res.cookies.set(STATE_COOKIE, state, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api/calendar/google', maxAge: 600 })
  return res
}

const routeGET = jsonRoute(GET)
export { routeGET as GET }
