import { PageHeader } from '@/components/ui/PageHeader'
import { CalendarView } from '@/components/calendar/CalendarView'
import { CalendarTabs } from '@/components/calendar/CalendarTabs'
import { requireOpenCalendar } from '@/lib/calendar/page-guard'
import { loadCalendar } from '@/lib/calendar/store'
import { isCivilDate, wallClock } from '@/lib/calendar/zone'
import { createAdminClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/**
 * T-213: Calendar, Bookings. T-228: as a calendar (month, week, day), with the agenda as "List".
 * Only for a business the calendar is open for; not found for any other.
 */
export default async function CalendarPage({ searchParams }: { searchParams?: { view?: string; date?: string } }) {
  const { tenantId } = await requireOpenCalendar()
  const state = await loadCalendar(createAdminClient(), tenantId)
  const timeZone = state?.timeZone ?? 'UTC'
  // ?view=month|week|day|list&date=YYYY-MM-DD opens the calendar there (a link from an email, a bookmark)
  const view = ['month', 'week', 'day', 'list'].includes(searchParams?.view ?? '') ? (searchParams!.view as 'month' | 'week' | 'day' | 'list') : 'week'
  const today = wallClock(Date.now(), timeZone).date
  return (
    <div>
      <PageHeader title="Calendar" description="The times customers have booked, time you have blocked, and your Google busy times." />
      <CalendarTabs active="bookings" />
      <CalendarView today={today} start={isCivilDate(searchParams?.date) ? searchParams!.date : today} view={view} timeZone={timeZone} locale={state?.locale ?? 'en-US'} />
    </div>
  )
}
