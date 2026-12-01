import { NextResponse } from 'next/server'
import { CALENDAR } from '@/lib/calendar/availability'
import { calendarFor, upcomingBookings } from '@/lib/calendar/portal'
import { blockTime } from '@/lib/calendar/store'
import { zoneLabel } from '@/lib/calendar/words'
import { addDays, isCivilDate, parseClock, zonedToUtc } from '@/lib/calendar/zone'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/calendar/bookings
 * T-213: what is coming up for the business: booked and blocked time, soonest first.
 */
async function GET() {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  try {
    return NextResponse.json({
      saved: cal.state.saved,
      zone: zoneLabel(cal.state.timeZone, cal.state.locale),
      bookings: await upcomingBookings(cal.db, cal.state),
    })
  } catch (error) {
    console.error('[Calendar] bookings failed:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Failed to load' } }, { status: 500 })
  }
}

/**
 * POST /api/calendar/bookings   { date, toDate?, wholeDay, start?, end?, note? }
 * "Block time": a date and hours, or whole days, with a note. Customers are offered nothing in it.
 * Refused when a booking is already in that time (move or cancel it first).
 */
async function POST(request: Request) {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  const body = (await request.json().catch(() => null)) as { date?: unknown; toDate?: unknown; wholeDay?: unknown; start?: unknown; end?: unknown; note?: unknown } | null
  const tz = cal.state.timeZone
  const invalid = (message: string) => NextResponse.json({ error: { code: 'VALIDATION_ERROR', message } }, { status: 400 })
  if (!isCivilDate(body?.date)) return invalid('Choose a date.')
  let start: number
  let end: number
  if (body.wholeDay === true) {
    const last = body.toDate === undefined || body.toDate === null || body.toDate === '' ? body.date : body.toDate
    if (!isCivilDate(last) || last < body.date) return invalid('The last day is on or after the first.')
    start = zonedToUtc(body.date, 0, tz)
    end = zonedToUtc(addDays(last, 1), 0, tz)
  } else {
    const from = parseClock(body.start)
    const to = parseClock(body.end)
    if (from === null || to === null || to <= from) return invalid('Choose a start and a later finish.')
    start = zonedToUtc(body.date, from, tz)
    end = zonedToUtc(body.date, to, tz)
  }
  if (end <= Date.now()) return invalid('That time has already passed.')
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, CALENDAR.noteLimit) : ''
  try {
    const made = await blockTime(cal.db, cal.state, { start: new Date(start).toISOString(), end: new Date(end).toISOString(), note: note || null })
    if (!made.ok) {
      if (made.code === 'taken') return NextResponse.json({ error: { code: 'TIME_TAKEN', message: 'Something is already booked or blocked in that time. Move or cancel it first.' } }, { status: 409 })
      return NextResponse.json({ error: { code: 'CALENDAR_ERROR', message: 'Could not block that time. Please try again.' } }, { status: 500 })
    }
    return NextResponse.json({ ok: true, id: made.bookingId })
  } catch (error) {
    console.error('[Calendar] block failed:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json({ error: { code: 'CALENDAR_ERROR', message: 'Could not block that time. Please try again.' } }, { status: 500 })
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePOST = jsonRoute(POST)
export { routeGET as GET, routePOST as POST }
