import { NextResponse } from 'next/server'
import { bookingsBetween, calendarFor } from '@/lib/calendar/portal'
import { loadGoogle } from '@/lib/calendar/google/cache'
import { zoneLabel } from '@/lib/calendar/words'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

const DAY = 86_400_000

/**
 * GET /api/calendar/view?from=<ms>&to=<ms>
 * T-228: the calendar view (month / week / day): the business's bookings and blocked time touching
 * the span, and its Google busy times from the cache ("Busy", or the event's title when the business
 * chose to see titles). At most 62 days at once.
 */
async function GET(request: Request) {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  const url = new URL(request.url)
  const from = Number(url.searchParams.get('from'))
  const to = Number(url.searchParams.get('to'))
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 62 * DAY) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Choose a span.' } }, { status: 400 })
  }
  const [bookings, google] = await Promise.all([bookingsBetween(cal.db, cal.state, from, to), loadGoogle(cal.db, cal.tenantId)])
  const cached = google?.status === 'ok' && Array.isArray(google.busy_json) ? (google.busy_json as Array<{ s: number; e: number; t?: string }>) : []
  return NextResponse.json({
    zone: zoneLabel(cal.state.timeZone, cal.state.locale),
    timeZone: cal.state.timeZone,
    locale: cal.state.locale,
    saved: cal.state.saved,
    google: google ? { status: google.status, showTitles: google.show_titles } : null,
    bookings,
    busy: cached.filter((b) => b.s < to && b.e > from).map((b) => ({ start: new Date(b.s).toISOString(), end: new Date(b.e).toISOString(), title: google?.show_titles && b.t ? b.t : null })),
  })
}

const routeGET = jsonRoute(GET)
export { routeGET as GET }
