import { NextResponse } from 'next/server'
import { availabilityToRow } from '@/lib/calendar/availability'
import { feedAddress, newFeedSecret } from '@/lib/calendar/feed'
import { calendarFor } from '@/lib/calendar/portal'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * POST /api/calendar/feed
 * T-213: "Show bookings in your calendar" and "Make a new address". Makes a new private address
 * for the business's calendar feed and answers it ONCE (only its hash is kept). An earlier address
 * stops working at once.
 */
async function POST() {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  const made = newFeedSecret()
  const now = new Date().toISOString()
  // a business that has not saved its availability yet has no row: it gets one with the defaults, still unsaved
  const { error } = cal.state.row
    ? await cal.db.from('calendar_settings').update({ feed_secret_hash: made.hash, feed_made_at: now }).eq('tenant_id', cal.tenantId)
    : await cal.db.from('calendar_settings').insert({ tenant_id: cal.tenantId, ...availabilityToRow(cal.state.availability), feed_secret_hash: made.hash, feed_made_at: now })
  if (error) {
    console.error('[Calendar] feed address failed:', error.message)
    return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Could not make the address. Please try again.' } }, { status: 500 })
  }
  return NextResponse.json({ address: feedAddress(process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000', made.secret), madeAt: now })
}

/**
 * DELETE /api/calendar/feed
 * T-228: "Turn off the link": the address stops working at once and no new one is made.
 */
async function DELETE() {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  if (cal.state.row) await cal.db.from('calendar_settings').update({ feed_secret_hash: null, feed_made_at: null }).eq('tenant_id', cal.tenantId)
  return NextResponse.json({ ok: true })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
const routeDELETE = jsonRoute(DELETE)
export { routePOST as POST, routeDELETE as DELETE }
