import { PageHeader } from '@/components/ui/PageHeader'
import { BookingsAgenda } from '@/components/calendar/BookingsAgenda'
import { CalendarTabs } from '@/components/calendar/CalendarTabs'
import { requireOpenCalendar } from '@/lib/calendar/page-guard'

export const dynamic = 'force-dynamic'

/**
 * T-213: Calendar, Bookings: what is coming up, grouped by day, soonest first. Only for a business
 * the calendar is open for (CALENDAR_OPEN); not found for any other.
 */
export default async function CalendarPage() {
  await requireOpenCalendar()
  return (
    <div>
      <PageHeader title="Calendar" description="The times customers have booked, and time you have blocked." />
      <CalendarTabs active="bookings" />
      <BookingsAgenda />
    </div>
  )
}
