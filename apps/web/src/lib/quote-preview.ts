/**
 * T-235: what a link preview shows for a customer's estimate link (WhatsApp, iMessage, email apps).
 *
 * The quote page had no metadata of its own, so a preview showed the site's: the product's logo and its
 * sales line. A customer should only ever see the business that sent the estimate:
 *   title        "Your estimate from <business name>"
 *   description  one neutral sentence: no price, nothing about the customer, no sales copy
 *   image        the business's own logo when it has one (its lasting address, lib/logo-address.ts),
 *                otherwise a plain card with the business's name (the image route beside the page)
 * A link with no token, a wrong one or one that has run out gets the same answer with no business in it.
 *
 * The page's metadata is built from the read the page makes anyway (React `cache`, page.tsx): no extra
 * lookup. Only the name card makes one of its own, and only when a preview robot asks for it.
 */
import type { Metadata } from 'next'
import { createHash } from 'node:crypto'
import type { createAdminClient } from '@/lib/supabase/server'
import { quoteTokenFilter } from '@/lib/tokens'

/** What a preview may say about the business: its name and its logo's address, nothing else */
export interface QuotePreview {
  name: string
  logoUrl?: string | null
}

export const GENERIC_TITLE = 'Your estimate'
export const GENERIC_DESCRIPTION = 'Open the link to see your estimate.'
export const previewTitle = (name: string) => `Your estimate from ${name}`
export const previewDescription = (name: string) => `${name} has sent you an estimate. Open the link to see it.`

/** The name card's address: beside the page, with the link's own token (the card checks it) */
export function previewImagePath(quoteId: string, token: string | null): string {
  const base = `/q/${encodeURIComponent(quoteId)}/preview-image`
  return token ? `${base}?token=${encodeURIComponent(token)}` : base
}

/** The page's metadata. Every image is set here, so the site's own social image is never inherited. Pure. */
export function quotePreviewMetadata(preview: QuotePreview | null, quoteId: string, token: string | null): Metadata {
  const title = preview ? previewTitle(preview.name) : GENERIC_TITLE
  const description = preview ? previewDescription(preview.name) : GENERIC_DESCRIPTION
  const logo = preview?.logoUrl || null
  const image = logo ? { url: logo, alt: preview!.name } : { url: previewImagePath(quoteId, preview ? token : null), width: 1200, height: 630, alt: title }
  return {
    title,
    description,
    openGraph: { title, description, type: 'website', images: [image] },
    twitter: { card: logo ? 'summary' : 'summary_large_image', title, description, images: [image] },
  }
}

type Db = ReturnType<typeof createAdminClient>

/**
 * The business's name for the name card: one small read, by the quote's id AND its token (the same rule as the
 * page: lib/tokens.ts), and only while the link has not run out. Null for anything else.
 */
export async function previewNameFor(db: Db, quoteId: string, token: string | null): Promise<string | null> {
  if (!token || !/^[A-Za-z0-9_-]{6,80}$/.test(quoteId)) return null
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const { data } = await db.from('quotes').select('token_expires_at, tenants!tenant_id (name)').eq('id', quoteId).or(quoteTokenFilter(tokenHash)).maybeSingle()
  const row = data as { token_expires_at: string | null; tenants: { name?: string | null } | null } | null
  if (!row || (row.token_expires_at && new Date(row.token_expires_at) < new Date())) return null
  const name = row.tenants?.name?.trim()
  return name ? name.slice(0, 80) : null
}
