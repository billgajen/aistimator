/**
 * T-219: passing something on, for real. Server only.
 *
 * `passOn` is the ONE way a handover is made, whatever she could not finish: a call back, a
 * message, an urgent problem, a complaint, a question the caller needs answered, an estimate that
 * could not be sent, and the "Request a call-back" form. It
 *   - builds the handover from the call's own record (who is from the form, what she did is from
 *     what her tools did), or adds one more thing to the handover the call already has;
 *   - works out what the caller is promised from the business's own hours, and gives it back so
 *     she says exactly that;
 *   - the first time, tells the BUSINESS once (one email, its phones once) and sends the CALLER a
 *     short confirmation with the same promise; a second thing on the same call tells nobody
 *     again, except when it turns the handover urgent;
 *   - sets the one reminder for four working hours on (`remindIfStillNew`).
 *
 * Nothing is sent for the example business, and for the owner's own test call the handover is
 * kept and shown but nobody is emailed. Nothing here throws: a call goes on whatever happens to an
 * email. Nothing of what was said is logged.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { HANDOVER } from '@qolumns/shared'
import { regionFor } from '@qolumns/shared/src/countries'
import { businessReplyTo, resolveBusinessEmail } from '@/lib/business-email'
import { businessPhoneOf } from '@/lib/business-phone'
import { loadCalendar } from '@/lib/calendar/store'
import { customerEmailBrand } from '@/lib/customer-email-brand'
import { emailOutcome, isPostmarkConfigured, sendEmail } from '@/lib/postmark'
import { notifyPhonesOfCall } from '@/lib/push'
import { askWorker, isSyncProcessing } from '@/lib/queue'
import { businessTimeZone } from '@/lib/won'
import type { CallEvent } from './calls'
import { generateHandoverCustomerEmailHtml, generateHandoverEmailHtml, handoverCustomerSubject, handoverSubject } from './email-templates'
import { afterLaterSend, changeAsksOf, didFromEvents, firstNameOf, handoverOf, promiseOf, promiseWithNoHours, withAddition, withItems, type Handover, type HandoverAddition, type HandoverEmail } from './handover'
import { addWorkingMinutes, workingHoursOf, type WorkingHours } from './working-hours'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
const callUrl = (callId: string) => `${appUrl()}/app/assistant?call=${encodeURIComponent(callId)}`

interface TenantFacts {
  name: string
  region: string | null
  /** T-226: where the business is (money and dates follow it) */
  country?: string | null
  currency: string | null
  time_zone: string | null
  is_demo: boolean | null
  branding_json: unknown
  /** T-220: the business's own phone number, when it has given one */
  business_phone?: string | null
}

/** T-225: a failure that must not stop a call is still said, by its name only (never anything of the caller's) */
const logFailed = (what: string) => (error: unknown) => {
  console.error(`[Assistant] ${what}:`, error instanceof Error ? error.name : 'unknown error')
}

/**
 * The business's working hours: its saved availability where it has a calendar, otherwise nine to five on weekdays.
 * T-225: the weekday default is used ONLY to time the business's own reminder. What a caller is promised
 * comes from saved availability alone (`promisedHours`).
 */
export async function businessHours(db: Db, tenantId: string, tenant: Pick<TenantFacts, 'time_zone' | 'region'> | null): Promise<WorkingHours> {
  const zone = businessTimeZone(tenant)
  const calendar = await loadCalendar(db, tenantId).catch((error: unknown) => {
    logFailed('the calendar could not be read for a handover')(error)
    return null
  })
  return workingHoursOf(calendar, zone)
}

/** T-225: the hours a promise to a caller may be made from: the business's own saved availability, or none */
export const promisedHours = (hours: WorkingHours): WorkingHours | null => (hours.from === 'availability' ? hours : null)

export interface PassOnInput {
  tenantId: string
  callId: string
  /** The owner's own test: kept and shown, nobody emailed */
  test?: boolean
  add: HandoverAddition
  now?: Date
}

export interface PassedOn {
  /** What she tells the caller happens next */
  promise: string
  /** The first thing passed on in this call (the business and the caller were told now) */
  first: boolean
  handover: Handover
}

/** The worker is asked to come back for the reminder; with no worker the daily job sends it (never silent, only later) */
async function scheduleReminder(tenantId: string, callId: string, due: Date, now: Date): Promise<void> {
  // local development has no queue to wait on: there the daily job sends it (and a check asks the web app itself)
  if (isSyncProcessing()) return
  const asked = await askWorker('/assistant/nudge', { tenantId, callId, delaySeconds: Math.max(0, Math.ceil((due.getTime() - now.getTime()) / 1000)), mode: 'queue' }, 8_000)
  // T-225: `askWorker` answers null for any failure and never throws, so this was silent. The daily job still sends it, later.
  if (asked === null) console.error("[Assistant] a handover's reminder could not be scheduled: the worker did not take it")
}

export async function passOn(db: Db, input: PassOnInput): Promise<PassedOn | null> {
  const now = input.now ?? new Date()
  try {
    const [{ data: callRow }, { data: tenantRow }] = await Promise.all([
      db.from('assistant_calls').select('contact_json, events_json, handover_json').eq('id', input.callId).eq('tenant_id', input.tenantId).maybeSingle(),
      db.from('tenants').select('name, region, country, currency, time_zone, is_demo, branding_json, business_phone').eq('id', input.tenantId).maybeSingle(),
    ])
    const call = callRow as { contact_json?: { name?: string; email?: string | null; phone?: string | null } | null; events_json?: CallEvent[] | null; handover_json?: unknown } | null
    const tenant = tenantRow as TenantFacts | null
    if (!call || !tenant) return null
    const region = regionFor(tenant.region, tenant.country)
    const who = { name: call.contact_json?.name?.trim() || '', phone: call.contact_json?.phone ?? null, email: call.contact_json?.email ?? null }
    const before = handoverOf(call.handover_json)
    const hours = await businessHours(db, input.tenantId, tenant)
    // T-226: every change to the estimate asked for on this call so far is listed, not only the one passed on now
    const built = withAddition(before, input.add, who, didFromEvents(call.events_json ?? [], { currency: tenant.currency || region.currency, locale: region.locale }), now, changeAsksOf(call.events_json ?? []))
    // T-225: with no saved availability nothing is promised about when (the spoken line and both emails read this)
    const own = promisedHours(hours)
    const promise = own ? promiseOf({ kind: built.kind, urgency: built.urgency, business: tenant.name, hours: own, now }) : promiseWithNoHours({ kind: built.kind, urgency: built.urgency, business: tenant.name })
    const handover: Handover = { ...built, promise, ...(input.test && { test: true }) }
    const turnedUrgent = !!before && before.urgency !== 'urgent' && handover.urgency === 'urgent'
    const tell = (!before || turnedUrgent) && !input.test && tenant.is_demo !== true

    if (tell) {
      // ONE email to the business, and its phones once
      const to = isPostmarkConfigured() ? await resolveBusinessEmail(db, input.tenantId) : null
      if (to) {
        const sent = await sendEmail({ from: { kind: 'business' }, to, subject: handoverSubject(handover), htmlBody: generateHandoverEmailHtml({ handover, callUrl: callUrl(input.callId) }), tag: 'assistant-handover' })
        handover.businessEmail = emailOutcome(sent, now)
        handover.emailedItems = handover.items.length
      } else handover.businessEmail = { state: 'none', why: 'not_set_up' }
      const pushed = await notifyPhonesOfCall(input.tenantId, handover.action, { callId: input.callId }, db as never).catch((error: unknown) => {
        logFailed("a handover could not be sent to the business's phones")(error)
        return null
      })
      handover.pushed = pushed !== null
    } else if (!before) {
      handover.businessEmail = { state: 'none', why: 'test' }
    }
    // The caller's confirmation, once a call: the promise, what was passed on, how to reach the business
    if (!before && !input.test && tenant.is_demo !== true) handover.customerEmail = await confirmToCaller(db, input.tenantId, tenant, handover, now)
    else if (!before) handover.customerEmail = { state: 'none', why: 'test' }

    const due = before ? null : addWorkingMinutes(hours, now, HANDOVER.nudgeAfterWorkingHours * 60)
    await db
      .from('assistant_calls')
      .update({ handover_json: handover, needs_action: true, ...(due && !input.test && tenant.is_demo !== true && { handover_nudge_at: due.toISOString() }) })
      .eq('id', input.callId)
      .eq('tenant_id', input.tenantId)
    // (when this fails the daily job still sends the reminder, later: `remindDue`)
    if (due && !input.test && tenant.is_demo !== true) await scheduleReminder(input.tenantId, input.callId, due, now).catch(logFailed("a handover's reminder could not be scheduled"))
    return { promise, first: !before, handover }
  } catch (error) {
    console.error('[Assistant] a handover could not be made:', error instanceof Error ? error.name : 'unknown error')
    return null
  }
}

async function confirmToCaller(db: Db, tenantId: string, tenant: TenantFacts, handover: Handover, now: Date): Promise<HandoverEmail> {
  if (!handover.who.email) return { state: 'none', why: 'no_address' }
  if (!isPostmarkConfigured()) return { state: 'none', why: 'not_set_up' }
  try {
    const replyTo = await businessReplyTo(tenantId)
    const sent = await sendEmail({
      from: { kind: 'customer', businessName: tenant.name },
      to: handover.who.email,
      subject: handoverCustomerSubject(tenant.name),
      htmlBody: generateHandoverCustomerEmailHtml({
        businessName: tenant.name,
        firstName: firstNameOf(handover.who.name),
        promise: handover.promise,
        wants: handover.wants,
        // the business's own address (the one a reply reaches), and its phone number when it has given one (T-220)
        contact: { email: replyTo ?? null, phone: businessPhoneOf(tenant.business_phone).phone },
        brand: await customerEmailBrand(db, tenantId, tenant.branding_json),
      }),
      tag: 'assistant-handover-customer',
      replyTo,
    })
    return emailOutcome(sent, now)
  } catch (error) {
    logFailed("a handover's confirmation could not be sent to the caller")(error)
    return { state: 'failed', at: now.toISOString() }
  }
}

/** A call's status in the business's hands: still New means nobody has said they dealt with it */
const stillNew = (status: string | null | undefined) => !status || status === 'new'

export type Reminded = { sent: true } | { sent: false; why: 'gone' | 'dealt_with' | 'already' | 'not_due'; waitSeconds?: number }

/**
 * The ONE reminder. Sent only when the call is still New and its time has come, and only by the
 * caller that wins the write that marks it sent, so it can never go twice whoever asks (the
 * worker's job, the daily job, or both at once). Never throws.
 */
export async function remindIfStillNew(db: Db, tenantId: string, callId: string, now: Date = new Date()): Promise<Reminded> {
  try {
    const { data } = await db.from('assistant_calls').select('handover_json, handover_nudge_at, handover_nudged_at, business_status').eq('id', callId).eq('tenant_id', tenantId).maybeSingle()
    const row = data as { handover_json?: unknown; handover_nudge_at?: string | null; handover_nudged_at?: string | null; business_status?: string | null } | null
    const handover = handoverOf(row?.handover_json)
    if (!row || !handover || !row.handover_nudge_at) return { sent: false, why: 'gone' }
    if (row.handover_nudged_at) return { sent: false, why: 'already' }
    if (!stillNew(row.business_status)) {
      // dealt with: there is nothing left to remind about, so it is not looked at again tomorrow
      await db.from('assistant_calls').update({ handover_nudge_at: null }).eq('id', callId).eq('tenant_id', tenantId)
      return { sent: false, why: 'dealt_with' }
    }
    const wait = Math.ceil((Date.parse(row.handover_nudge_at) - now.getTime()) / 1000)
    if (wait > 0) return { sent: false, why: 'not_due', waitSeconds: wait }
    // only one sender: the first to mark it
    const { data: mine } = await db.from('assistant_calls').update({ handover_nudged_at: now.toISOString() }).eq('id', callId).eq('tenant_id', tenantId).is('handover_nudged_at', null).select('id')
    if (!mine || mine.length === 0) return { sent: false, why: 'already' }
    const { data: tenantRow } = await db.from('tenants').select('is_demo').eq('id', tenantId).maybeSingle()
    if ((tenantRow as { is_demo?: boolean | null } | null)?.is_demo === true) return { sent: false, why: 'gone' }
    const to = isPostmarkConfigured() ? await resolveBusinessEmail(db, tenantId) : null
    if (to) await sendEmail({ from: { kind: 'business' }, to, subject: handoverSubject(handover, true), htmlBody: generateHandoverEmailHtml({ handover, callUrl: callUrl(callId), reminder: true }), tag: 'assistant-handover-reminder' })
    await notifyPhonesOfCall(tenantId, `Still waiting: ${handover.action}`, { callId }, db as never).catch(logFailed("a reminder could not be sent to the business's phones"))
    return { sent: true }
  } catch (error) {
    console.error('[Assistant] a reminder could not be sent:', error instanceof Error ? error.name : 'unknown error')
    return { sent: false, why: 'gone' }
  }
}

/** The daily job's safety net: every reminder that is due and has not gone (the worker's job normally sends each on time) */
export async function remindDue(db: Db, now: Date = new Date(), open: (tenantId: string) => boolean = () => true): Promise<{ due: number; sent: number }> {
  const out = { due: 0, sent: 0 }
  try {
    const { data } = await db.from('assistant_calls').select('id, tenant_id').not('handover_nudge_at', 'is', null).is('handover_nudged_at', null).lte('handover_nudge_at', now.toISOString()).order('handover_nudge_at', { ascending: true }).limit(100)
    for (const row of (data ?? []) as Array<{ id: string; tenant_id: string }>) {
      if (!open(row.tenant_id)) continue
      out.due++
      if ((await remindIfStillNew(db, row.tenant_id, row.id, now)).sent) out.sent++
    }
  } catch (error) {
    console.error('[Assistant] due reminders could not be read:', error instanceof Error ? error.name : 'unknown error')
  }
  return out
}

/**
 * After a call: what she did is read once more from the whole call (a visit booked after the handover is then on it).
 * T-226: every change to the estimate asked for on the call is on it too. `grew`: the handover now lists more than
 * the business's email did, so the notes (which list everything) are emailed as well.
 */
export async function refreshHandover(db: Db, tenantId: string, callId: string, events: readonly CallEvent[], money: { currency: string; locale: string }): Promise<{ handover: Handover; putRight: boolean; grew: boolean } | null> {
  const { data } = await db.from('assistant_calls').select('handover_json').eq('id', callId).eq('tenant_id', tenantId).maybeSingle()
  const kept = handoverOf((data as { handover_json?: unknown } | null)?.handover_json)
  if (!kept) return null
  // an estimate that failed and then went in the same call: the business is not told to send it again
  const right = afterLaterSend(kept, events)
  const base = right ?? kept
  const handover = { ...base, items: withItems(base.items ?? [], changeAsksOf(events)), did: didFromEvents(events, money) }
  await db.from('assistant_calls').update({ handover_json: handover }).eq('id', callId).eq('tenant_id', tenantId)
  const grew = typeof kept.emailedItems === 'number' && handover.items.length > kept.emailedItems
  return { handover, putRight: right !== null, grew }
}
