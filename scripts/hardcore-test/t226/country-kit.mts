// T-226: what the "country", "billing" and "uk" sections of verify-t226 share. Local stack only; no model is
// asked, no email is sent, Stripe is never called.
import { h, type Row } from '../t201/harness.mts'
import { http, sessionCookieHeader } from '../lib.mjs'

const admin = { apikey: h.cfg.serviceKey, Authorization: `Bearer ${h.cfg.serviceKey}` }

/**
 * A business made exactly as the sign-up form makes one: the user carries the country and currency the form
 * sent in its metadata, and the database's sign-up trigger makes the business from them (the same trigger the
 * confirmation link runs). `place` left out: a sign-up that sent neither.
 */
export async function signedUp(label: string, place?: Record<string, string>) {
  const id = h.shortId()
  const email = `owner+t226-${label}-${id}@hardcore.test`
  const password = `Hardcore-${id}-Aa1!`
  const name = `Harlow ${label} ${id}`
  const made = await http('POST', `${h.cfg.supabaseUrl}/auth/v1/admin/users`, {
    headers: admin,
    body: { email, password, email_confirm: true, user_metadata: { business_name: name, ...(place ?? {}) } },
  })
  const user = h.expectOk(`sign-up ${label}`, made) as { id: string }
  const session = (await h.sb.signIn(email, password)) as { access_token: string }
  const cookie = { Cookie: sessionCookieHeader(h.cfg, session) as string }
  const tenantId = String((await h.rows('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0]?.tenant_id ?? '')
  return { email, password, name, userId: user.id, tenantId, cookie, accessToken: session.access_token }
}
export type SignedUp = Awaited<ReturnType<typeof signedUp>>

/** The business's row as the database holds it */
export async function tenantRow(tenantId: string): Promise<Row> {
  return (await h.rows('tenants', `id=eq.${tenantId}&select=country,region,currency,billing_currency,tax_enabled,tax_rate,tax_label`))[0] ?? {}
}

/** The four facts sign-up decides, in one line for a check's evidence */
export const placeOf = (row: Row) => `${String(row.country)} ${String(row.region)} ${String(row.currency)} ${String(row.billing_currency)}`

/** A browser for one part (reduced motion, as every browser part of the checks) */
export async function openBrowser() {
  const { browserDeps } = await import('../browser.mjs')
  return browserDeps().chromium.launch()
}

/** Text of the page's body, spaces collapsed */
export const bodyText = async (page: { locator: (s: string) => { innerText: () => Promise<string> } }) => (await page.locator('body').innerText()).replace(/\s+/g, ' ')

/** The key a request form sends for this business (its site on localhost) */
export async function siteKeyOf(tenantId: string): Promise<string> {
  const site = (await h.sb.insert('tenant_sites', { tenant_id: tenantId, domain: 'localhost', tenant_key: `tkey_${h.shortId()}${h.shortId()}${h.shortId()}`, is_active: true })) as { tenant_key: string }
  return site.tenant_key
}

/** Create a service through the app; answers its id and whether it is live */
export async function serviceOf(biz: { cookie: { Cookie: string } }, body: Record<string, unknown>) {
  const made = await http('POST', `${h.app}/api/services`, { headers: biz.cookie, body })
  const id = String((made.json as { service?: { id?: string } } | null)?.service?.id ?? '')
  const row: Row = id ? ((await h.rows('services', `id=eq.${id}&select=active`))[0] ?? {}) : {}
  return { id, made, live: made.ok && row.active === true }
}
