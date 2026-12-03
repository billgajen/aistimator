import { cleanCountryCode, countryOfMarket } from '@qolumns/shared/src/countries'
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { OnboardingFlow } from '@/components/onboarding/OnboardingFlow'
import { getRegion } from '@qolumns/shared'
import { getOrCreateTenantKey, appOriginFrom } from '@/lib/tenant-site'
import { quoteLinkUrl } from '@/lib/quote-link-url'
import { syncSelectedPlan } from '@/lib/signup-choices'
import { pickedTemplate } from '@/lib/signup-template'
import { getPack } from '@/lib/vertical-packs'

export const dynamic = 'force-dynamic'

/**
 * Onboarding interview (T-106) — conversational setup for new tenants.
 * Fetches tenant basics and the embed tenant key, then hands off to the
 * client-side interview flow.
 */
export default async function OnboardingPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const { data: profile } = await supabase
    .from('user_profiles')
    .select('tenant_id')
    .eq('id', user.id)
    .single()

  if (!profile?.tenant_id) {
    redirect('/signup?error=account_incomplete')
  }

  const { data: tenant } = await supabase
    .from('tenants')
    .select('name, region, country, currency, tax_enabled, tax_rate, slug, selected_plan, trade, trade_other')
    .eq('id', profile.tenant_id)
    .single()

  await syncSelectedPlan(supabase, profile.tenant_id, tenant?.selected_plan, user.user_metadata)
  const tenantKey = await getOrCreateTenantKey(supabase, profile.tenant_id)
  const appOrigin = appOriginFrom(headers().get('host'))

  return (
    <div className="py-4">
      <OnboardingFlow
        businessName={tenant?.name || 'your business'}
        tenantKey={tenantKey}
        appOrigin={appOrigin}
        quoteLink={tenant?.slug ? quoteLinkUrl(appOrigin, tenant.slug) : null}
        initialRegion={getRegion(tenant?.region).code}
        // T-226: the business's country, and whether it chose it on the sign-up form (then the time zone never overrides it)
        initialCountry={cleanCountryCode((tenant as { country?: string | null } | null)?.country) ?? countryOfMarket(tenant?.region)}
        countryChosen={typeof user.user_metadata?.country === 'string'}
        initialCurrency={tenant?.currency || 'USD'}
        initialTaxEnabled={tenant?.tax_enabled ?? false}
        initialTaxRate={tenant?.tax_rate ?? null}
        initialTrade={tenant?.trade ?? null}
        initialTradeOther={tenant?.trade_other ?? ''}
        // T-225: a template picked on the site (a card or a footer link) starts ticked, until the business has answered
        pickedTemplate={tenant?.trade ? null : pickedTemplate(user.user_metadata, (id) => Boolean(getPack(id)))}
      />
    </div>
  )
}
