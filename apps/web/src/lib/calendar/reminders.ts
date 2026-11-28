/**
 * T-213: the reminder the day before. The daily job (/api/cron/lifecycle) calls this once a day.
 *
 * One email to the customer for a booking that starts within the next 36 hours, when the business
 * has "Remind customers the day before" on. NEVER twice: the booking is marked as reminded before
 * the email is sent, in a write that only one run can win, so a second run (or a job that runs
 * twice) finds nothing to do. Server only; never throws.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { calendarOpen } from '@/lib/calendar-open'
import { CALENDAR } from './availability'
import { reminderDue, tellCustomer } from './notify'
import { BOOKING_COLUMNS, loadCalendar, type BookingRow, type CalendarState } from './store'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export const BOOKING_REMINDER_BATCH = 100

export async function sendBookingReminders(db: Db, now: Date = new Date(), options: { tenantIds?: string[] } = {}): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 }
  try {
    let query = db
      .from('bookings')
      .select(BOOKING_COLUMNS)
      .eq('status', 'booked')
      .in('kind', ['job', 'visit'])
      .is('reminder_sent_at', null)
      .not('quote_id', 'is', null)
      .gt('window_start', now.toISOString())
      .lte('window_start', new Date(now.getTime() + CALENDAR.reminderWithinHours * 3_600_000).toISOString())
      .order('window_start', { ascending: true })
      .limit(BOOKING_REMINDER_BATCH)
    if (options.tenantIds) query = query.in('tenant_id', options.tenantIds)
    const { data, error } = await query
    if (error) {
      console.error('[Calendar] reminder question failed:', error.message)
      return result
    }
    const states = new Map<string, CalendarState | null>()
    for (const booking of (data ?? []) as BookingRow[]) {
      try {
        if (!calendarOpen(booking.tenant_id) || !reminderDue(booking, now)) continue
        if (!states.has(booking.tenant_id)) states.set(booking.tenant_id, await loadCalendar(db, booking.tenant_id))
        const state = states.get(booking.tenant_id)
        if (!state || !state.availability.remindCustomers) continue
        // mark first, and only one run can: a reminder is never sent twice
        const { data: marked, error: markError } = await db
          .from('bookings')
          .update({ reminder_sent_at: now.toISOString() })
          .eq('id', booking.id)
          .eq('status', 'booked')
          .is('reminder_sent_at', null)
          .select('id')
        if (markError || !marked || marked.length === 0) continue
        const sent = await tellCustomer(db, { kind: 'reminder', booking, timeZone: state.timeZone, cutoffHours: state.availability.cutoffHours })
        if (sent) result.sent++
        else result.failed++
      } catch (rowError) {
        result.failed++
        console.error('[Calendar] reminder failed for a booking:', rowError instanceof Error ? rowError.name : 'unknown error')
      }
    }
  } catch (error) {
    console.error('[Calendar] reminders failed:', error instanceof Error ? error.name : 'unknown error')
  }
  return result
}
