/**
 * T-150: carry what the business chose before signing up onto its tenant.
 * The pricing page links to /signup?plan=<id>; signup keeps the id in the
 * user's metadata (the tenant doesn't exist until the email is verified), and
 * the first dashboard or setup page load copies a valid, offered plan id here
 * for the billing page to pre-select. Checkout is never started from it.
 */
import { getPlan } from '@qolumns/shared'
import { createAdminClient, type createClient } from '@/lib/supabase/server'
import { cleanSignupSource } from '@/lib/signup-source'
import { HEARD_FROM_METADATA_KEY, cleanHeardFrom } from '@/lib/signup-heard'
import { MARKETING_CONSENT_METADATA_KEY, cleanMarketingConsent } from '@/lib/cookie-consent'

type UserClient = Awaited<ReturnType<typeof createClient>>

/** A plan id from the pricing page, if it is one we offer */
export function offeredPlanId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const plan = getPlan(value)
  return plan?.offered ? plan.id : null
}

export async function syncSelectedPlan(
  supabase: UserClient,
  tenantId: string,
  current: string | null | undefined,
  userMetadata: Record<string, unknown> | undefined
): Promise<void> {
  if (current) return
  const planId = offeredPlanId(userMetadata?.selected_plan)
  if (!planId) return
  await supabase.from('tenants').update({ selected_plan: planId }).eq('id', tenantId).is('selected_plan', null)
}

/**
 * T-189: keep where a new business came from. The sign-up form sent the
 * first-visit source and it waited in the user's metadata (the business does
 * not exist until the address is confirmed). This runs once, when the address
 * is confirmed: it writes the source onto the business the database has just
 * created, if that business has none yet. Server-only (the column refuses any
 * other writer).
 *
 * T-223: the answer to "How did you hear about us?" rides the same way and is
 * kept here too, cleaned again (one of the six choices, or nothing). The two
 * are written apart, so that one failing never loses the other.
 *
 * Never throws and never delays the person: a sign-up with neither, or a
 * write that fails, changes nothing about the sign-in.
 */
export async function saveSignupSource(userId: string, userMetadata: Record<string, unknown> | undefined): Promise<'saved' | 'none' | 'failed'> {
  const source = cleanSignupSource(userMetadata?.signup_source)
  const heardFrom = cleanHeardFrom(userMetadata?.[HEARD_FROM_METADATA_KEY])
  // T-226 (G): a UK/EU visitor's cookie choice at sign-up, recorded on the business with when
  const consent = cleanMarketingConsent(userMetadata?.[MARKETING_CONSENT_METADATA_KEY])
  if (!source && !heardFrom && !consent) return 'none'
  try {
    const admin = createAdminClient()
    const { data: profile } = await admin.from('user_profiles').select('tenant_id').eq('id', userId).maybeSingle()
    const tenantId = (profile as { tenant_id?: string } | null)?.tenant_id
    if (!tenantId) return 'failed'
    let failed = false
    if (source) {
      const { error } = await admin.from('tenants').update({ signup_source: source }).eq('id', tenantId).is('signup_source', null)
      if (error) {
        console.error(`[Auth] Sign-up source not saved (${error.code ?? 'unknown'})`)
        failed = true
      }
    }
    if (heardFrom) {
      const { error } = await admin.from('tenants').update({ signup_heard_from: heardFrom }).eq('id', tenantId).is('signup_heard_from', null)
      if (error) {
        console.error(`[Auth] Sign-up answer not saved (${error.code ?? 'unknown'})`)
        failed = true
      }
    }
    if (consent) {
      const { error } = await admin.from('tenants').update({ marketing_consent: consent, marketing_consent_at: new Date().toISOString() }).eq('id', tenantId).is('marketing_consent', null)
      if (error) {
        console.error(`[Auth] Cookie choice not saved (${error.code ?? 'unknown'})`)
        failed = true
      }
    }
    return failed ? 'failed' : 'saved'
  } catch {
    console.error('[Auth] Sign-up source not saved (error)')
    return 'failed'
  }
}
