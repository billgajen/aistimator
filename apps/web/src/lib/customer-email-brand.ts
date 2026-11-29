/**
 * T-201: what an email to a customer carries of the business and of us: the
 * business's logo (when it has one) and whether "Powered by" shows.
 *
 * "Powered by" is decided by `hasCustomBranding` (lib/plan-features.ts), the
 * very function the estimate page and the request form ask, which asks the
 * one access rule (`canUse(access, 'no_badge')`, @qolumns/shared). So an
 * email and the page it links to always agree, a payment being retried
 * included. A read that fails shows the line, as on the page.
 *
 * The HTML itself is in @qolumns/shared (customer-email.ts), shared with the
 * worker's emails.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { businessLogoUrl, imageSize, logoSizeOf, type CustomerEmailBrand } from '@qolumns/shared'
import { hasCustomBranding } from '@/lib/plan-features'
import { isR2Configured, readObjectStart } from '@/lib/r2'

/** How much of a logo is read to find its size (a JPEG's is after its first segments) */
const LOGO_HEAD_BYTES = 262_144

/**
 * T-217: the logo's own size. It is kept with the branding when a logo is uploaded
 * (`logoSize`). A logo set before sizes were kept has none: its size is read once from the
 * picture's own first bytes and kept, so the next email (the worker's too) knows it. Never throws;
 * a size that cannot be read is simply not known, and the logo is drawn at the fixed height.
 */
export async function logoSizeFor(db: SupabaseClient, tenantId: string | null | undefined, branding: unknown): Promise<{ width: number; height: number } | null> {
  const kept = logoSizeOf(branding)
  if (kept) return kept
  const logoAssetId = (branding as { logoAssetId?: unknown } | null | undefined)?.logoAssetId
  if (!tenantId || typeof logoAssetId !== 'string' || !isR2Configured()) return null
  try {
    const { data: asset } = await db.from('assets').select('r2_key').eq('id', logoAssetId).eq('tenant_id', tenantId).maybeSingle()
    const key = (asset as { r2_key?: string | null } | null)?.r2_key
    const start = key ? await readObjectStart(key, LOGO_HEAD_BYTES) : null
    const size = start ? imageSize(start.head) : null
    if (!size) return null
    // kept beside the logo it is the size of: only if that is still the business's logo
    const { data: tenant } = await db.from('tenants').select('branding_json').eq('id', tenantId).maybeSingle()
    const now = ((tenant as { branding_json?: Record<string, unknown> | null } | null)?.branding_json ?? {}) as Record<string, unknown>
    if (now.logoAssetId === logoAssetId) await db.from('tenants').update({ branding_json: { ...now, logoSize: size } }).eq('id', tenantId)
    return size
  } catch {
    return null
  }
}

export async function customerEmailBrand(db: SupabaseClient, tenantId: string | null | undefined, branding: unknown): Promise<CustomerEmailBrand> {
  const logoAssetId = (branding as { logoAssetId?: unknown } | null | undefined)?.logoAssetId
  const logoUrl = businessLogoUrl(process.env.NEXT_PUBLIC_APP_URL, logoAssetId)
  if (!tenantId) return { logoUrl, showPoweredBy: true }
  const logoSize = logoUrl ? await logoSizeFor(db, tenantId, branding) : null
  try {
    return { logoUrl, ...(logoSize && { logoSize }), showPoweredBy: !(await hasCustomBranding(db, tenantId)) }
  } catch {
    return { logoUrl, ...(logoSize && { logoSize }), showPoweredBy: true }
  }
}
