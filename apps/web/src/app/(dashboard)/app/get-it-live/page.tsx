import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { hasRandomLink } from '@/lib/clean-slug-server'
import { getOrCreateTenantKey, appOriginFrom } from '@/lib/tenant-site'
import { SharePageClient } from '@/components/share/SharePageClient'
import { addressView } from '@/lib/own-address'
import { whatsappSoonCopy } from '@/lib/whatsapp-open'
import { assistantOpen } from '@/lib/assistant-open'
import { loadLine } from '@/lib/phone/lines'

export const dynamic = 'force-dynamic'

/**
 * T-149: the quote link and QR code first, the embed code second, the
 * form-field builder under Advanced. T-160: the page is "Quote link" at
 * /app/get-it-live (it was "Share" at /app/share, and before that /app/widget;
 * both redirect here). T-227: "Get it live" at /app/get-it-live (/app/quote-link redirects here).
 */
export default async function SharePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase.from('user_profiles').select('tenant_id').eq('id', user.id).single()
  if (!profile?.tenant_id) redirect('/signup?error=account_incomplete')

  const { data: tenant } = await supabase
    .from('tenants')
    .select('id, name, region, slug, slug_changed_at')
    .eq('id', profile.tenant_id)
    .single()
  if (!tenant) redirect('/signup?error=account_incomplete')

  const tenantKey = await getOrCreateTenantKey(supabase, profile.tenant_id)

  return (
    <SharePageClient
      appOrigin={appOriginFrom(headers().get('host'))}
      tenantKey={tenantKey}
      businessName={tenant.name}
      region={tenant.region}
      initialSlug={tenant.slug}
      changeable={!tenant.slug_changed_at}
      random={await hasRandomLink(createAdminClient(), tenant)}
      address={await addressView(createAdminClient(), profile.tenant_id)}
      whatsappMark={whatsappSoonCopy().mark}
      murphNumber={await murphNumberOf(profile.tenant_id)}
    />
  )
}

/** T-229: the Murph number of a business that has one (and the assistant is open for), else null */
async function murphNumberOf(tenantId: string): Promise<string | null> {
  if (!assistantOpen(tenantId)) return null
  const line = await loadLine(createAdminClient(), tenantId).catch(() => null)
  return line?.status === 'active' ? line.number : null
}
