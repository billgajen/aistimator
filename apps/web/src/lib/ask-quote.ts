/**
 * T-217: "Ask about my quote". A customer who has lost their link types their email address on a
 * business's quote link or website form; if that business has sent quotes to that address, the
 * links are EMAILED to it. Server only.
 *
 * What makes this safe to offer to anyone:
 *   - nothing is ever shown on the screen. The page is told the same words whether anything was
 *     found or not (`ASK_ANSWER`), so it cannot be used to learn who is a customer of whom;
 *   - the links go only to the address that was typed, which is the address the quotes were sent
 *     to in the first place: asking for someone else's quotes sends them to that someone;
 *   - only this business's quotes, only ones that were sent, never a test;
 *   - a link the customer already has keeps working (the database keeps every earlier one).
 *
 * Nothing here logs an address.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { EMAIL_COLOR, brandColourForEmail, businessLogoBlock, emailShell, formatMoney, poweredByRow, textOnColourForEmail, type CustomerEmailBrand, type TenantBranding } from '@qolumns/shared'
import { regionFor } from '@qolumns/shared/src/countries'
import { businessReplyTo } from '@/lib/business-email'
import { customerEmailBrand } from '@/lib/customer-email-brand'
import { isPostmarkConfigured, sendEmail } from '@/lib/postmark'
import { SENT_STATUSES } from '@/lib/start-screen'
import { generateQuoteToken, getTokenExpiry } from '@/lib/tokens'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

/** The most quotes one email lists: the newest */
export const ASK_MOST_QUOTES = 5

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)

/** An address as it is matched: trimmed, lower case. Null when it is not an address at all. */
export function askAddress(value: unknown): string | null {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}

/** The address as a pattern that matches only itself, whatever its case: the characters a pattern reads as "anything" are escaped */
export const exactly = (email: string): string => email.replace(/[\\%_]/g, (ch) => `\\${ch}`)

export interface AskedQuote {
  service: string
  /** "12 November 2026" */
  sent: string
  /** "$1,250.00", when the quote has a total */
  total: string | null
  url: string
}

export function generateQuoteLinksEmailHtml(data: { businessName: string; quotes: readonly AskedQuote[]; primaryColor?: string | null; brand?: CustomerEmailBrand }): string {
  const colour = brandColourForEmail(data.primaryColor ?? undefined)
  const rows = data.quotes
    .map(
      (q) => `<tr><td style="padding: 16px 0; border-top: 1px solid ${EMAIL_COLOR.border};">
                <p style="margin: 0 0 2px; font-size: 16px; font-weight: 600; color: ${EMAIL_COLOR.ink};">${escapeHtml(q.service)}</p>
                <p style="margin: 0 0 12px; font-size: 14px; color: ${EMAIL_COLOR.muted};">Sent ${escapeHtml(q.sent)}${q.total ? ` &middot; ${escapeHtml(q.total)}` : ''}</p>
                <a href="${escapeHtml(q.url)}" style="display: inline-block; padding: 12px 24px; background-color: ${colour}; color: ${textOnColourForEmail(colour)}; text-decoration: none; font-weight: 600; font-size: 15px; border-radius: 8px;">Open this quote</a>
              </td></tr>`
    )
    .join('')
  const content = `${businessLogoBlock(data.brand, data.businessName)}
              <h1 style="margin: 0 0 8px; font-size: 20px; font-weight: 700; color: ${EMAIL_COLOR.ink};">Your ${data.quotes.length === 1 ? 'quote' : 'quotes'} from ${escapeHtml(data.businessName)}</h1>
              <p style="margin: 0 0 20px; color: ${EMAIL_COLOR.textSecondary}; font-size: 16px; line-height: 1.5;">You asked for ${data.quotes.length === 1 ? 'the link to your quote' : 'the links to your quotes'}. ${data.quotes.length === 1 ? 'Here it is.' : 'Here they are, the newest first.'}</p>
              <table role="presentation" data-role="asked-quotes" style="width: 100%;">${rows}</table>
              <p style="margin: 24px 0 0; color: ${EMAIL_COLOR.muted}; font-size: 14px; line-height: 1.5;">If you did not ask for this, you can ignore it: nobody else was sent these links. Reply to this email to reach ${escapeHtml(data.businessName)}.</p>`
  return emailShell({ title: 'Your quotes', content, below: poweredByRow(data.brand?.showPoweredBy) })
}

/**
 * Email a customer the links to their quotes from one business. Answers how many were sent (for
 * the route's own log line and for checks): the route never passes it on. Never throws.
 */
export async function sendQuoteLinks(db: Db, tenantId: string, email: string): Promise<{ found: number; sent: boolean }> {
  try {
    const { data } = await db
      .from('quotes')
      .select('id, created_at, sent_at, pricing_json, services!service_id ( name )')
      .eq('tenant_id', tenantId)
      .eq('is_test', false)
      .in('status', [...SENT_STATUSES])
      .filter('customer_json->>email', 'ilike', exactly(email))
      .order('created_at', { ascending: false })
      .limit(ASK_MOST_QUOTES)
    const quotes = (data ?? []) as unknown as Array<{ id: string; created_at: string; sent_at: string | null; pricing_json: { total?: number; currency?: string } | null; services: { name?: string } | Array<{ name?: string }> | null }>
    if (quotes.length === 0 || !isPostmarkConfigured()) return { found: quotes.length, sent: false }
    const { data: tenantRow } = await db.from('tenants').select('name, region, country, currency, branding_json, is_demo').eq('id', tenantId).maybeSingle()
    const tenant = tenantRow as { name: string; region?: string | null; country?: string | null; currency?: string | null; branding_json?: TenantBranding | null; is_demo?: boolean | null } | null
    // the sender's name is the tenant record's own name
    if (!tenant || tenant.is_demo || !tenant.name) return { found: quotes.length, sent: false }
    const region = regionFor(tenant.region, tenant.country)
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '')
    const listed: AskedQuote[] = []
    for (const quote of quotes) {
      // a new link for each (the ones the customer already has keep working: the database keeps every earlier one)
      const made = generateQuoteToken()
      const { error } = await db.from('quotes').update({ quote_token_hash: made.hash, token_expires_at: getTokenExpiry().toISOString() }).eq('id', quote.id).eq('tenant_id', tenantId)
      if (error) continue
      const service = Array.isArray(quote.services) ? quote.services[0] : quote.services
      const total = quote.pricing_json?.total
      listed.push({
        service: service?.name || 'Your quote',
        sent: new Date(quote.sent_at ?? quote.created_at).toLocaleDateString(region.locale, { day: 'numeric', month: 'long', year: 'numeric' }),
        total: typeof total === 'number' ? formatMoney(total, quote.pricing_json?.currency || tenant.currency || region.currency, region.locale) : null,
        url: `${appUrl}/q/${quote.id}?token=${made.token}`,
      })
    }
    if (listed.length === 0) return { found: quotes.length, sent: false }
    const businessName = tenant.name
    const result = await sendEmail({
      from: { kind: 'customer', businessName: tenant.name },
      to: email,
      subject: listed.length === 1 ? `Your quote from ${businessName}` : `Your quotes from ${businessName}`,
      htmlBody: generateQuoteLinksEmailHtml({ businessName, quotes: listed, primaryColor: tenant.branding_json?.primaryColor, brand: await customerEmailBrand(db, tenantId, tenant.branding_json) }),
      tag: 'quote-links',
      replyTo: await businessReplyTo(tenantId),
    })
    return { found: quotes.length, sent: result.success }
  } catch (error) {
    console.error('[Ask] quote links failed:', error instanceof Error ? error.name : 'unknown error')
    return { found: 0, sent: false }
  }
}
