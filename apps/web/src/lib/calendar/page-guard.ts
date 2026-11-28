/**
 * T-213: the Calendar pages exist only for a business the calendar is open for. For any other, the
 * page is not found, exactly as an address that was never built. Server only.
 */
import { notFound, redirect } from 'next/navigation'
import { calendarOpen } from '@/lib/calendar-open'
import { createClient } from '@/lib/supabase/server'

export async function requireOpenCalendar(): Promise<{ tenantId: string }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('user_profiles').select('tenant_id').eq('id', user.id).single()
  if (!profile?.tenant_id) redirect('/signup?error=account_incomplete')
  if (!calendarOpen(profile.tenant_id as string)) notFound()
  return { tenantId: profile.tenant_id as string }
}
