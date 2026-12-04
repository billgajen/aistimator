import { NextResponse } from 'next/server'
import { calendarFor } from '@/lib/calendar/portal'
import { googleConfigured } from '@/lib/calendar/google/api'
import { loadGoogle } from '@/lib/calendar/google/cache'
import { calendarChoices, cleanPicks } from '@/lib/calendar/google/pure'
import { disconnectGoogle, refreshCalendarList, refreshGoogle, saveGoogleChoices } from '@/lib/calendar/google/sync'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * /api/calendar/google
 * T-228: Settings › Calendar, the Google part.
 *   GET     the connection as the page shows it (never a token)
 *   PATCH   { busy: string[], write: string, showTitles: boolean }: the calendars that count as busy,
 *           the one bookings are written to, and whether Google titles show in the calendar view
 *   DELETE  disconnect: the token is revoked at Google and deleted here
 */
async function GET() {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  const row = await loadGoogle(cal.db, cal.tenantId)
  if (row && row.status === 'ok') await refreshCalendarList(cal.db, row)
  return NextResponse.json({
    available: googleConfigured(),
    connected: Boolean(row),
    ...(row && {
      account: row.account,
      status: row.status,
      calendars: calendarChoices(row.calendars_json).length > 0 ? row.calendars_json : [],
      busy: row.busy_calendar_ids,
      write: row.write_calendar_id,
      showTitles: row.show_titles,
      refreshedAt: row.refreshed_at,
    }),
  })
}

async function PATCH(request: Request) {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  const row = await loadGoogle(cal.db, cal.tenantId)
  if (!row) return NextResponse.json({ error: { code: 'NOT_CONNECTED', message: 'Connect Google first.' } }, { status: 409 })
  const body = (await request.json().catch(() => null)) as { busy?: unknown; write?: unknown; showTitles?: unknown } | null
  const picks = cleanPicks(calendarChoices(row.calendars_json), body?.busy, body?.write)
  await saveGoogleChoices(cal.db, cal.tenantId, { ...picks, showTitles: body?.showTitles === true })
  const refreshed = await refreshGoogle(cal.db, cal.tenantId)
  return NextResponse.json({ ok: true, busy: picks.busy, write: picks.write, refreshed: refreshed.ok })
}

async function DELETE() {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  await disconnectGoogle(cal.db, cal.tenantId)
  return NextResponse.json({ ok: true })
}

const routeGET = jsonRoute(GET)
const routePATCH = jsonRoute(PATCH)
const routeDELETE = jsonRoute(DELETE)
export { routeGET as GET, routePATCH as PATCH, routeDELETE as DELETE }
