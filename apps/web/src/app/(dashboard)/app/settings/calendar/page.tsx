import { GoogleCalendarSettings } from '@/components/calendar/GoogleCalendarSettings'
import { CalendarFeed } from '@/components/calendar/CalendarFeed'
import { requireOpenCalendar } from '@/lib/calendar/page-guard'
import { createAdminClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/**
 * T-228: Settings › Calendar. Connect Google Calendar (busy times block slots; bookings are written
 * to it), or, for any other calendar app, a private subscribe link. Only for a business the calendar
 * is open for.
 */
export default async function CalendarSettingsPage() {
  const { tenantId } = await requireOpenCalendar()
  const { data } = await createAdminClient().from('calendar_settings').select('feed_secret_hash, feed_made_at').eq('tenant_id', tenantId).maybeSingle()
  const feed = data as { feed_secret_hash?: string | null; feed_made_at?: string | null } | null
  return (
    <div className="space-y-6">
      <GoogleCalendarSettings />
      <CalendarFeed made={Boolean(feed?.feed_secret_hash)} madeAt={feed?.feed_made_at ?? null} />
    </div>
  )
}
