/**
 * T-214: the Assistant page exists only for a business the assistant is open for. For any other it
 * is not found, exactly as an address that was never built. Server only.
 */
import { notFound, redirect } from 'next/navigation'
import { assistantOpen } from '@/lib/assistant-open'
import { createClient } from '@/lib/supabase/server'

export async function requireOpenAssistant(): Promise<{ tenantId: string; businessName: string }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('user_profiles').select('tenant_id').eq('id', user.id).single()
  if (!profile?.tenant_id) redirect('/signup?error=account_incomplete')
  if (!assistantOpen(profile.tenant_id as string)) notFound()
  const { data: tenant } = await supabase.from('tenants').select('name').eq('id', profile.tenant_id).single()
  return { tenantId: profile.tenant_id as string, businessName: (tenant as { name?: string } | null)?.name ?? '' }
}
