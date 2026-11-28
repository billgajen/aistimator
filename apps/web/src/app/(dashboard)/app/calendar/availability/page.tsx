import { PageHeader } from '@/components/ui/PageHeader'
import { AvailabilityForm } from '@/components/calendar/AvailabilityForm'
import { CalendarTabs } from '@/components/calendar/CalendarTabs'
import { requireOpenCalendar } from '@/lib/calendar/page-guard'

export const dynamic = 'force-dynamic'

/**
 * T-213: Calendar, Availability: when the business works and how customers book, on one screen,
 * and the address that shows its bookings in its own calendar app.
 */
export default async function AvailabilityPage() {
  await requireOpenCalendar()
  return (
    <div>
      <PageHeader title="Calendar" description="When you work, and how customers book a time." />
      <CalendarTabs active="availability" />
      <AvailabilityForm />
    </div>
  )
}
