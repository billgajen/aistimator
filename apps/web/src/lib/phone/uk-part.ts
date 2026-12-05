/**
 * T-231: the Phone tab's UK part, for a UK business with no number yet: its registration, or
 * (not sent yet) the confirm screen's start, from what we already hold: the business's name,
 * website, phone and address from Settings, and the signed-in person's name and email. Server only.
 * While a registration waits, the provider is asked where it stands at most once a minute.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { prefillUkDetails, websiteOrQuotePage, type UkDetails } from '@qolumns/shared'
import { quoteLinkUrl } from '@/lib/quote-link-url'
import { companiesHouseKey } from './companies-house'
import { dueForCheck, giveUkNumber, loadRegistration, refreshRegistration, type RegistrationRow } from './uk-register'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>
type Env = Record<string, string | undefined>

export async function ukPrefill(db: Db, tenantId: string, userId: string): Promise<UkDetails> {
  const [{ data: tenant }, { data: profile }, { data: user }] = await Promise.all([
    db.from('tenants').select('name, website_url, business_phone, service_area_base, based_in, slug').eq('id', tenantId).maybeSingle(),
    db.from('user_profiles').select('display_name').eq('id', userId).maybeSingle(),
    db.auth.admin.getUserById(userId),
  ])
  const t = (tenant ?? {}) as { name?: string | null; website_url?: string | null; business_phone?: string | null; service_area_base?: string | null; based_in?: string | null; slug?: string | null }
  // T-232: no website: its quote page on our site is shown (and sent) instead, and can be changed
  const quotePage = t.slug ? quoteLinkUrl(process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000', t.slug) : null
  return prefillUkDetails({
    businessName: t.name,
    website: websiteOrQuotePage(t.website_url, quotePage),
    businessPhone: t.business_phone,
    address: t.service_area_base,
    basedIn: t.based_in,
    displayName: (profile as { display_name?: string | null } | null)?.display_name,
    email: user?.user?.email ?? null,
  })
}

export async function ukPart(db: Db, tenantId: string, userId: string, env: Env = process.env, now: Date = new Date()): Promise<{ registration: RegistrationRow | null; prefill: UkDetails; search: boolean }> {
  let registration = await loadRegistration(db, tenantId)
  if (registration && dueForCheck(registration, now)) {
    // waiting: ask where it stands; approved without a number (a failed or held-back hand-out): try again
    registration = registration.status === 'pending' ? await refreshRegistration(db, registration, env) : registration
    if (registration.status === 'approved') {
      await db.from('phone_registrations').update({ checked_at: now.toISOString() }).eq('tenant_id', tenantId)
      await giveUkNumber(db, tenantId, env)
    }
  }
  const prefill = registration ? registration.details_json : await ukPrefill(db, tenantId, userId)
  return { registration, prefill, search: Boolean(companiesHouseKey(env)) }
}
