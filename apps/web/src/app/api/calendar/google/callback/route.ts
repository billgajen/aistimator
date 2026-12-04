import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { calendarFor } from '@/lib/calendar/portal'
import { GoogleError } from '@/lib/calendar/google/api'
import { connectGoogle, refreshGoogle } from '@/lib/calendar/google/sync'
import { sameSecret } from '@/lib/secret-compare'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const STATE_COOKIE = 'qolumns_google_state'

/**
 * GET /api/calendar/google/callback?code&state
 * T-228: Google sends the business back here. The state must match the cookie set when it left (and
 * the signed-in business is the one connecting). The code becomes an encrypted stored connection,
 * then the first refresh reads the busy times and writes the upcoming bookings.
 */
async function GET(request: Request) {
  const back = (result: string) => {
    const res = NextResponse.redirect(new URL(`/app/settings/calendar?google=${result}`, process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'))
    res.cookies.set(STATE_COOKIE, '', { path: '/api/calendar/google', maxAge: 0 })
    return res
  }
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  const url = new URL(request.url)
  const state = url.searchParams.get('state')
  const code = url.searchParams.get('code')
  if (!sameSecret(state, cookies().get(STATE_COOKIE)?.value)) return back('failed')
  // the business pressed "Cancel" at Google, or did not tick the calendar boxes
  if (!code || url.searchParams.get('error')) return back('cancelled')
  try {
    await connectGoogle(cal.db, cal.tenantId, code)
  } catch (error) {
    console.warn('[Calendar] Google connect failed:', error instanceof GoogleError ? error.message : error instanceof Error ? error.name : 'unknown error')
    return back(error instanceof GoogleError && error.status === 403 ? 'denied' : 'failed')
  }
  await refreshGoogle(cal.db, cal.tenantId)
  return back('connected')
}

const routeGET = jsonRoute(GET)
export { routeGET as GET }
