// T-226: what the area, murph and reliable sections of verify-t226 share: a business of a given country
// (signed up as the form signs one up, with its country and currency), its form, and one customer
// request with a postcode. Local stack only. Nothing here asks a model.
import { h, type Row } from '../t201/harness.mts'
import { expectOk, http, sessionCookieHeader, shortId } from '../lib.mjs'
import { FORM_ANSWERS, createService, formService } from '../t224/kit.mts'

export type CountryBiz = {
  name: string
  email: string
  tenantId: string
  userId: string
  cookie: { Cookie: string }
  /** The owner's own sign-in, as a signed-in browser holds it */
  accessToken: string
  tenantKey: string
  serviceId: string
}

/**
 * A business from `country` that has finished sign-up: made as the sign-up form makes it (country and
 * currency in the user's details, the database's own trigger), its business settings saved, a site key
 * on localhost and one live service priced from the form alone.
 */
export async function countryBusiness(label: string, country: string, currency: string): Promise<CountryBiz> {
  const { cfg, sb } = h
  const id = shortId()
  const name = `Harlow ${label} ${id}`
  const email = `owner+t226-${label}-${id}@hardcore.test`
  const password = `Hardcore-${id}-Aa1!`
  const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
  const user = expectOk(`${label} user`, await http('POST', `${cfg.supabaseUrl}/auth/v1/admin/users`, {
    headers: admin,
    body: { email, password, email_confirm: true, user_metadata: { business_name: name, country, currency } },
  })) as { id: string }
  const session = await sb.signIn(email, password)
  const cookie = { Cookie: sessionCookieHeader(cfg, session) }
  const setup = await http('POST', `${cfg.appUrl}/api/auth/setup-tenant`, { headers: cookie, body: { businessName: name } })
  const tenantId = String(setup.ok && setup.json?.tenantId ? setup.json.tenantId : (await h.rows('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0]?.tenant_id ?? '')
  expectOk(`${label} business settings`, await http('PUT', `${cfg.appUrl}/api/tenant`, { headers: cookie, body: { country, currency, taxEnabled: false, taxRate: 0, serviceAreaMode: 'none', serviceAreaValues: [] } }))
  const site = await sb.insert('tenant_sites', { tenant_id: tenantId, domain: 'localhost', tenant_key: `tkey_${shortId()}${shortId()}${shortId()}`, is_active: true })
  const biz = { name, email, tenantId, userId: user.id, cookie, accessToken: String(session.access_token), tenantKey: String(site.tenant_key), serviceId: '' }
  const service = await createService(biz as unknown as Parameters<typeof createService>[0], formService())
  if (!service.live) throw new Error(`${label}: the fixture service is not live: ${JSON.stringify(service.made.json).slice(0, 300)}`)
  biz.serviceId = service.id
  return biz
}

/** A plan row, for a business that sends more than the free start's ten requests */
export async function onPro(biz: CountryBiz): Promise<void> {
  await h.sb.insert('subscriptions', { tenant_id: biz.tenantId, plan_id: 'plan_us_pro', status: 'active', stripe_customer_id: null, stripe_subscription_id: null })
}

export type Asked = { status: number; code: string; message: string; id: string; token: string; quote: Row }

let customers = 0
/** A customer's request through the real form route, with this postcode; it waits for its price when accepted */
export async function ask(biz: CountryBiz, postcode: string, customer?: { name: string; email: string }): Promise<Asked> {
  const n = ++customers
  const who = customer ?? { name: `Morgan Fielding ${n}`, email: `morgan.fielding+t226-${shortId()}@example.com` }
  const sent = await http('POST', `${h.app}/api/public/quotes`, {
    body: {
      tenantKey: biz.tenantKey,
      serviceId: biz.serviceId,
      customer: { name: who.name, email: who.email, phone: '(555) 226-0100' },
      job: { postcodeOrZip: postcode, answers: FORM_ANSWERS() },
      source: { type: 'widget' },
    },
    timeoutMs: 150_000,
  })
  const json = (sent.json ?? {}) as { quoteId?: string; token?: string; quoteViewUrl?: string; error?: { code?: string; message?: string } }
  const id = String(json.quoteId ?? '')
  const token = String(json.token ?? (json.quoteViewUrl ? new URL(json.quoteViewUrl, h.app).searchParams.get('token') ?? '' : ''))
  const quote = id ? await h.waitForQuote(id, (row) => ['sent', 'viewed', 'pending_review', 'failed', 'awaiting_clarification'].includes(String(row.status)), 90) : ({} as Row)
  return { status: sent.status, code: String(json.error?.code ?? ''), message: String(json.error?.message ?? ''), id, token, quote }
}

/** Accepted: a quote was made */
export const accepted = (a: Asked) => a.status >= 200 && a.status < 300 && a.id.length > 0
/** Turned away with today's "outside the service area" answer */
export const refused = (a: Asked) => a.status === 400 && a.code === 'OUTSIDE_SERVICE_AREA' && a.message === 'Location is outside service area' && !a.id
/** What a check prints when it fails */
export const said = (a: Asked) => ({ status: a.status, code: a.code, message: a.message, quote: a.id || null })
