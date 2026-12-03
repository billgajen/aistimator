/**
 * T-214: whose call is being asked for, worked out by the SERVER from what the request proves.
 *
 *   an estimate page   the quote's own link token: the business, the customer and the estimate
 *                      are that quote's (no details form: she already knows them)
 *   a quote link or    the business's public key and the details the visitor typed, held to the
 *   a website form     business's own contact rules (T-215 places the component there)
 *   the portal         the signed-in owner trying her: their own business, their own test minutes
 *
 * Nothing in a request names a business directly: it is always found through one of these three.
 * Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { canCustomerDecide, formatMoney } from '@qolumns/shared'
import { regionFor } from '@qolumns/shared/src/countries'
import { calendarOpen } from '@/lib/calendar-open'
import { bookingOfQuote, customersCanPick, loadCalendar } from '@/lib/calendar/store'
import { quoteByLink } from '@/lib/calendar/public-quote'
import { bookedLine } from '@/lib/calendar/words'
import { checkContact, contactRequirementOf } from '@/lib/contact-rules'
import { currentTenant } from '@/lib/current-tenant'
import type { PlacedOn } from './calls'
import type { CallQuote } from './instructions'
import { moneyWords } from './money-words'
import { quoteFindingsOf } from './quote-findings'
import type { CallContact, SessionKind } from './session'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface CallContext {
  kind: Exclude<SessionKind, 'admin_test'>
  placedOn: PlacedOn
  tenantId: string
  userId: string
  contact: CallContact
  quoteId: string | null
  quoteToken: string | null
  quote: CallQuote | null
}

export type ContextResult = { ok: true; context: CallContext } | { ok: false; status: number; code: string; message: string; fields?: Record<string, string> }

const no = (status: number, code: string, message: string, fields?: Record<string, string>): ContextResult => ({ ok: false, status, code, message, ...(fields && { fields }) })
const short = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '')

/** The states in which the customer's page shows the price: only then is she told the figures */
const PRICE_SHOWN = ['sent', 'viewed', 'revised', 'feedback_received', 'accepted', 'paid']

/** The caller's own estimate, as she is told of it. Figures only when the page itself shows them. */
export async function callQuote(db: Db, quoteId: string, tenantId: string): Promise<CallQuote | null> {
  // T-226 (E3): the same one read, with what the estimate found and was priced from (no read of its own)
  const { data } = await db.from('quotes').select('id, status, approved_at, service_id, pricing_json, content_json, signals_json, clarification_questions_json, clarification_answers_json, tenants!tenant_id ( region, country, currency, template_json ), services!service_id ( name ), quote_requests!quote_request_id ( job_answers )').eq('id', quoteId).eq('tenant_id', tenantId).maybeSingle()
  if (!data) return null
  const row = data as unknown as { status: string; approved_at: string | null; service_id?: string | null; pricing_json: { total?: number; currency?: string; breakdown?: Array<{ label?: string; amount?: number }> } | null; content_json: { assumptions?: string[]; exclusions?: string[]; takeoff?: unknown } | null; signals_json?: unknown; clarification_questions_json?: unknown; clarification_answers_json?: unknown; tenants: unknown; services: unknown; quote_requests?: unknown }
  const tenant = (Array.isArray(row.tenants) ? row.tenants[0] : row.tenants) as { region?: string | null; country?: string | null; currency?: string | null; template_json?: { acceptQuoteEnabled?: boolean } | null } | null
  const service = (Array.isArray(row.services) ? row.services[0] : row.services) as { name?: string } | null
  const region = regionFor(tenant?.region, tenant?.country)
  const currency = row.pricing_json?.currency || tenant?.currency || region.currency
  const say = (amount: number) => moneyWords(amount, currency) ?? formatMoney(amount, currency, region.locale)
  const shown = PRICE_SHOWN.includes(row.status) && typeof row.pricing_json?.total === 'number' && row.pricing_json.total > 0
  const accepted = row.status === 'accepted' || row.status === 'paid'
  const request = (Array.isArray(row.quote_requests) ? row.quote_requests[0] : row.quote_requests) as { job_answers?: unknown } | null | undefined
  // only once the page shows the price: before that the page shows none of it either
  const found = shown ? quoteFindingsOf({ signals: row.signals_json, takeoff: row.content_json?.takeoff, questions: row.clarification_questions_json, answers: row.clarification_answers_json, jobAnswers: request?.job_answers, locale: region.locale }) : { findings: [], answers: [] }
  let picksTime = false
  let booked: string | null = null
  if (calendarOpen(tenantId)) {
    const state = await loadCalendar(db, tenantId).catch(() => null)
    picksTime = customersCanPick(state)
    const booking = state && accepted ? await bookingOfQuote(db, tenantId, quoteId) : null
    if (state && booking) booked = bookedLine({ start: booking.window_start, end: booking.window_end }, state.timeZone, state.locale)
  }
  return {
    service: service?.name || 'the job',
    standing: accepted ? 'accepted' : !shown ? 'still being prepared: no price can be given yet' : row.approved_at ? 'a quote we have confirmed' : 'an estimate we still have to confirm',
    totalSay: shown ? say(row.pricing_json!.total!) : 'not ready yet',
    lines: shown ? (row.pricing_json?.breakdown ?? []).flatMap((l) => (typeof l.label === 'string' && typeof l.amount === 'number' ? [{ label: l.label.slice(0, 160), say: say(l.amount) }] : [])).slice(0, 30) : [],
    notes: shown ? [...(row.content_json?.assumptions ?? []).map((a) => `We assume: ${a}`), ...(row.content_json?.exclusions ?? []).map((e) => `Not included: ${e}`)].slice(0, 12) : [],
    canAccept: shown && !accepted && canCustomerDecide(row.status) && tenant?.template_json?.acceptQuoteEnabled !== false,
    picksTime,
    booked,
    serviceId: typeof row.service_id === 'string' ? row.service_id : null,
    findings: found.findings,
    answers: found.answers,
  }
}

/**
 * Whose call this is. `body` is what the page sent: `{ quoteId, token }`, or `{ tenantKey, contact }`,
 * or `{ ownerTest: true }` with the owner's own sign-in.
 */
export async function resolveContext(db: Db, body: Record<string, unknown>): Promise<ContextResult> {
  if (body.ownerTest === true) {
    const auth = await currentTenant()
    if (!auth.ok) return no(401, 'UNAUTHORIZED', 'Sign in to try your assistant.')
    const { data } = await auth.supabase.auth.getUser()
    const email = data.user?.email ?? null
    const name = short((data.user?.user_metadata as { full_name?: string; name?: string } | undefined)?.full_name ?? (data.user?.user_metadata as { name?: string } | undefined)?.name, 120) || 'The owner'
    return { ok: true, context: { kind: 'owner_test', placedOn: 'portal', tenantId: auth.tenantId, userId: data.user?.id ?? '', contact: { name, email, phone: null }, quoteId: null, quoteToken: null, quote: null } }
  }

  if (typeof body.quoteId === 'string' && body.quoteId) {
    const linked = await quoteByLink(db, body.quoteId, body.token)
    if (!linked.ok) return no(404, 'QUOTE_NOT_FOUND', 'This estimate could not be found.')
    const { data } = await db.from('quotes').select('customer_json, is_demo').eq('id', linked.quote.id).maybeSingle()
    const row = data as { customer_json?: { name?: string; email?: string; phone?: string } | null; is_demo?: boolean | null } | null
    if (row?.is_demo) return no(404, 'NOT_AVAILABLE', 'Calls are not available here.')
    const customer = row?.customer_json ?? {}
    return {
      ok: true,
      context: {
        kind: 'customer',
        placedOn: 'estimate',
        tenantId: linked.quote.tenant_id,
        userId: '',
        contact: { name: short(customer.name, 200) || 'Customer', email: short(customer.email, 300) || null, phone: short(customer.phone, 60) || null },
        quoteId: linked.quote.id,
        quoteToken: String(body.token),
        quote: await callQuote(db, linked.quote.id, linked.quote.tenant_id),
      },
    }
  }

  if (typeof body.tenantKey === 'string' && body.tenantKey) {
    const { data: site } = await db.from('tenant_sites').select('tenant_id, is_active').eq('tenant_key', body.tenantKey).maybeSingle()
    if (!site?.is_active) return no(404, 'NOT_AVAILABLE', 'Calls are not available here.')
    const tenantId = site.tenant_id as string
    const { data: tenant } = await db.from('tenants').select('contact_requirement, is_demo').eq('id', tenantId).maybeSingle()
    if ((tenant as { is_demo?: boolean } | null)?.is_demo) return no(404, 'NOT_AVAILABLE', 'Calls are not available here.')
    const given = (typeof body.contact === 'object' && body.contact !== null ? body.contact : {}) as Record<string, unknown>
    const contact = checkContact({ name: short(given.name, 200), email: short(given.email, 300), phone: short(given.phone, 60) }, contactRequirementOf((tenant as { contact_requirement?: string } | null)?.contact_requirement))
    if (!contact.ok) return no(400, 'INVALID_CONTACT', 'Check your details and try again.', contact.errors as Record<string, string>)
    return { ok: true, context: { kind: 'customer', placedOn: body.placedOn === 'widget' ? 'widget' : 'quote_link', tenantId, userId: '', contact: contact.clean, quoteId: null, quoteToken: null, quote: null } }
  }

  return no(400, 'INVALID_REQUEST', 'Something is missing. Reload the page and try again.')
}
