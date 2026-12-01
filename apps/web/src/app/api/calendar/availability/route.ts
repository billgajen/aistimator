import { NextResponse } from 'next/server'
import { isTimeZone } from '@qolumns/shared'
import { availabilityToRow, checkAvailability } from '@/lib/calendar/availability'
import { calendarFor } from '@/lib/calendar/portal'
import { zoneLabel } from '@/lib/calendar/words'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/calendar/availability
 * T-213: the business's availability (the defaults until it saves once), its time zone, and
 * whether its calendar feed has an address. Own business only; 404 when the calendar is not open.
 */
async function GET() {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  const { state } = cal
  return NextResponse.json({
    saved: state.saved,
    availability: state.availability,
    timeZone: state.timeZone,
    zone: zoneLabel(state.timeZone, state.locale),
    /** The zone is the business's own (false: it is its region's until it saves one) */
    timeZoneSet: Boolean(state.storedTimeZone),
    locale: state.locale,
    feed: { made: Boolean(state.row?.feed_secret_hash), madeAt: (state.row as { feed_made_at?: string | null } | null)?.feed_made_at ?? null },
  })
}

/**
 * PUT /api/calendar/availability   { availability, timeZone? }
 * Saves the availability. From the first save, customers can pick a time when they accept (unless
 * the business switches that off). The time zone is kept only when the business has none yet.
 */
async function PUT(request: Request) {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  const body = (await request.json().catch(() => null)) as { availability?: unknown; timeZone?: unknown } | null
  const check = checkAvailability(body?.availability)
  if (!check.ok) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: Object.values(check.errors)[0] ?? 'Check your availability', fields: check.errors } }, { status: 400 })
  }
  if (!cal.state.storedTimeZone) {
    if (!isTimeZone(body?.timeZone)) return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Choose your time zone.', fields: { timeZone: 'Choose your time zone.' } } }, { status: 400 })
    const { error } = await cal.db.from('tenants').update({ time_zone: body.timeZone }).eq('id', cal.tenantId).is('time_zone', null)
    if (error) return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Could not save. Please try again.' } }, { status: 500 })
  }
  const now = new Date().toISOString()
  const { error } = await cal.db
    .from('calendar_settings')
    .upsert({ tenant_id: cal.tenantId, ...availabilityToRow(check.value), saved_at: cal.state.row?.saved_at ?? now }, { onConflict: 'tenant_id' })
  if (error) {
    console.error('[Calendar] availability save failed:', error.message)
    return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Could not save. Please try again.' } }, { status: 500 })
  }
  return NextResponse.json({ ok: true, saved: true, availability: check.value })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePUT = jsonRoute(PUT)
export { routeGET as GET, routePUT as PUT }
