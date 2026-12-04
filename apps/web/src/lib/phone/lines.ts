/**
 * T-229: a business's Murph number, as stored (phone_lines, service role only). Who may have one,
 * getting one, how calls reach it, releasing it, and "Test it". Server only.
 *
 * A number is offered to a business in the United States or Canada on Starter or Pro (a business
 * still on Business keeps Pro's). It is bought from Twilio in the business's own area code where
 * Twilio has one free (the area code of the business's phone in Settings), else anywhere in its
 * country. It is released when the account is cancelled (at the end of the paid period, when the
 * subscription ends) or closed.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ASSISTANT_NAME, DEFAULT_PHONE_MODE, PHONE_PLAN_IDS, PHONE_TEST_SECONDS, isPhoneCountry, isPhoneMode, northAmericanE164, phoneAreaCode, sameNumber, subscriptionLive, type PhoneMode, type PhoneTestResult } from '@qolumns/shared'
import { cleanCountryCode, countryOfMarket } from '@qolumns/shared/src/countries'
import type { LineForCall } from './routing'
import { availableNumbers, buyNumber, placeCall, releaseNumber, twilioConfig } from './twilio'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface LineRow {
  tenant_id: string
  number: string
  provider_sid: string | null
  country: string
  status: 'active' | 'released'
  mode: string
  ring_phone: string | null
  own_number: string | null
  test_json: { id?: string; at?: string; result?: string; providerSid?: string } | null
  released_at: string | null
  created_at: string
}

const TEST_RESULTS: readonly PhoneTestResult[] = ['waiting', 'ok', 'hidden', 'not_reached', 'failed']

export function lineForCall(row: LineRow): LineForCall {
  const t = row.test_json
  return {
    number: row.number,
    status: row.status,
    mode: isPhoneMode(row.mode) ? row.mode : DEFAULT_PHONE_MODE,
    ringPhone: row.ring_phone,
    ownNumber: row.own_number,
    test: t && typeof t.id === 'string' && typeof t.at === 'string' && TEST_RESULTS.includes(t.result as PhoneTestResult) ? { id: t.id, at: t.at, result: t.result as PhoneTestResult } : null,
  }
}

/** Where a business stands: whether a number can be offered, and why not */
export type PhoneOffer = 'offered' | 'not_country' | 'plan' | 'not_set_up'

export async function phoneOfferFor(db: Db, tenantId: string, env: Record<string, string | undefined> = process.env): Promise<{ offer: PhoneOffer; country: string | null; businessPhone: string | null }> {
  const [tenant, subscription] = await Promise.all([
    db.from('tenants').select('country, region, business_phone').eq('id', tenantId).maybeSingle(),
    db.from('subscriptions').select('plan_id, status').eq('tenant_id', tenantId).maybeSingle(),
  ])
  const t = tenant.data as { country?: string | null; region?: string | null; business_phone?: string | null } | null
  // the business's own country, else its market's (as Settings shows it)
  const country = cleanCountryCode(t?.country) ?? countryOfMarket(t?.region ?? null) ?? null
  const businessPhone = t?.business_phone ?? null
  if (!isPhoneCountry(country)) return { offer: 'not_country', country, businessPhone }
  const sub = subscription.data as { plan_id?: string | null; status?: string | null } | null
  if (!sub || !subscriptionLive(sub.status) || !PHONE_PLAN_IDS.includes(sub.plan_id ?? '')) return { offer: 'plan', country, businessPhone }
  if (!twilioConfig(env)) return { offer: 'not_set_up', country, businessPhone }
  return { offer: 'offered', country, businessPhone }
}

export async function loadLine(db: Db, tenantId: string): Promise<LineRow | null> {
  const { data } = await db.from('phone_lines').select('*').eq('tenant_id', tenantId).maybeSingle()
  return (data as LineRow | null) ?? null
}

/** The active line a call to `number` reached, or null */
export async function lineByNumber(db: Db, number: string | null | undefined): Promise<LineRow | null> {
  const e164 = northAmericanE164(number ?? '')
  if (!e164) return null
  const { data } = await db.from('phone_lines').select('*').eq('number', e164).eq('status', 'active').maybeSingle()
  return (data as LineRow | null) ?? null
}

export type GetNumber = { ok: true; line: LineRow } | { ok: false; code: 'NOT_OFFERED' | 'NONE_FREE' | 'PROVIDER' | 'ALREADY'; message: string }

/**
 * "Get my Murph number": one per business. In the business's area code where one is free, else
 * anywhere in its country. A number bought here and not stored (the write failed) is released again.
 */
export async function getNumber(db: Db, tenantId: string, voiceUrl: string, env: Record<string, string | undefined> = process.env): Promise<GetNumber> {
  const existing = await loadLine(db, tenantId)
  if (existing?.status === 'active') return { ok: false, code: 'ALREADY', message: 'You already have a number.' }
  const { offer, country, businessPhone } = await phoneOfferFor(db, tenantId, env)
  const config = twilioConfig(env)
  if (offer !== 'offered' || !config || !country) return { ok: false, code: 'NOT_OFFERED', message: 'A number is not available for your account.' }
  const area = phoneAreaCode(businessPhone)
  let choices = area ? await availableNumbers(config, country, area) : []
  if (choices.length === 0) choices = await availableNumbers(config, country, null)
  if (choices.length === 0) return { ok: false, code: 'NONE_FREE', message: 'No number is free just now. Try again in a few minutes.' }
  for (const number of choices.slice(0, 3)) {
    const bought = await buyNumber(config, number, voiceUrl)
    if (!bought.ok) continue
    const row = { tenant_id: tenantId, number, provider_sid: bought.sid, country, status: 'active', mode: existing?.mode ?? DEFAULT_PHONE_MODE, ring_phone: existing?.ring_phone ?? null, own_number: existing?.own_number ?? northAmericanE164(businessPhone ?? ''), test_json: null, released_at: null }
    const { data, error } = await db.from('phone_lines').upsert(row, { onConflict: 'tenant_id' }).select('*').single()
    if (error || !data) {
      await releaseNumber(config, bought.sid)
      console.error('[Phone] a number was bought and could not be kept; it was released:', error?.code ?? 'unknown')
      return { ok: false, code: 'PROVIDER', message: 'The number could not be set up. Try again in a moment.' }
    }
    return { ok: true, line: data as LineRow }
  }
  return { ok: false, code: 'PROVIDER', message: 'The number could not be set up. Try again in a moment.' }
}

export type LineChange = { mode?: unknown; ringPhone?: unknown; ownNumber?: unknown }
export type LineChangeResult = { ok: true; line: LineRow } | { ok: false; field: 'mode' | 'ringPhone' | 'ownNumber'; message: string }

/** Which calls Murph takes, the phone we ring first, the business's own number. Held to what can work. */
export async function changeLine(db: Db, tenantId: string, change: LineChange): Promise<LineChangeResult | null> {
  const line = await loadLine(db, tenantId)
  if (!line || line.status !== 'active') return null
  const update: Record<string, unknown> = {}
  if (change.mode !== undefined) {
    if (!isPhoneMode(change.mode)) return { ok: false, field: 'mode', message: 'Choose one of the options.' }
    update.mode = change.mode
  }
  const number = (value: unknown, field: 'ringPhone' | 'ownNumber'): string | null | LineChangeResult => {
    if (value === null || value === '') return null
    const e164 = northAmericanE164(value)
    return e164 ?? { ok: false, field, message: 'Enter a US or Canadian number, such as (415) 555-0100.' }
  }
  if (change.ringPhone !== undefined) {
    const ring = number(change.ringPhone, 'ringPhone')
    if (ring && typeof ring === 'object') return ring
    update.ring_phone = ring
  }
  if (change.ownNumber !== undefined) {
    const own = number(change.ownNumber, 'ownNumber')
    if (own && typeof own === 'object') return own
    update.own_number = own
  }
  const ring = (update.ring_phone !== undefined ? update.ring_phone : line.ring_phone) as string | null
  const own = (update.own_number !== undefined ? update.own_number : line.own_number) as string | null
  const mode = (update.mode ?? line.mode) as PhoneMode
  // the phone we ring first can never be one that forwards to Murph, nor the Murph number: the call would come straight back
  if (ring && (sameNumber(ring, line.number) || (mode === 'after_hours' && sameNumber(ring, own)))) {
    return { ok: false, field: 'ringPhone', message: `Use a different phone from the one that forwards to ${ASSISTANT_NAME}, such as your mobile. Otherwise the call comes straight back.` }
  }
  if (Object.keys(update).length === 0) return { ok: true, line }
  const { data, error } = await db.from('phone_lines').update(update).eq('tenant_id', tenantId).eq('status', 'active').select('*').single()
  if (error || !data) throw new Error(`phone line: ${error?.message ?? 'not changed'}`)
  return { ok: true, line: data as LineRow }
}

/**
 * Let a business's number go: at Twilio first, then on the row (kept, as 'released', so its calls
 * still read). Safe to ask twice. Answers whether a number was released now.
 */
export async function releaseLine(db: Db, tenantId: string, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  const line = await loadLine(db, tenantId)
  if (!line || line.status !== 'active') return false
  const config = twilioConfig(env)
  if (line.provider_sid) {
    if (!config || !(await releaseNumber(config, line.provider_sid))) {
      console.error('[Phone] a number could not be released at the provider; it stays active and is tried again by the daily job')
      return false
    }
  }
  await db.from('phone_lines').update({ status: 'released', released_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('status', 'active')
  return true
}

/**
 * The numbers to let go: active lines whose business is no longer on a plan that comes with one
 * (cancelled, its paid period over) or that has closed its account. Asked by the daily job.
 */
export async function linesToRelease(db: Db): Promise<string[]> {
  const { data } = await db.from('phone_lines').select('tenant_id').eq('status', 'active').limit(500)
  const out: string[] = []
  for (const row of (data ?? []) as Array<{ tenant_id: string }>) {
    const { data: sub } = await db.from('subscriptions').select('plan_id, status').eq('tenant_id', row.tenant_id).maybeSingle()
    const s = sub as { plan_id?: string | null; status?: string | null } | null
    if (!s || !subscriptionLive(s.status) || !PHONE_PLAN_IDS.includes(s.plan_id ?? '')) out.push(row.tenant_id)
  }
  return out
}

/**
 * "Test it": we call the business's own number FROM its Murph number. With forwarding on, the
 * call comes back to the Murph number, and our webhook sees whose number it carries: the Murph
 * number (the caller's number arrives: ok) or the business's own (its phone hides the caller's
 * number: hidden). Nothing within the minute: not reached.
 */
export async function startTest(db: Db, tenantId: string, urls: { leg: string; status: string }, env: Record<string, string | undefined> = process.env): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const line = await loadLine(db, tenantId)
  if (!line || line.status !== 'active') return { ok: false, message: 'Get your number first.' }
  if (!line.own_number) return { ok: false, message: 'Add the number your customers call first.' }
  const config = twilioConfig(env)
  if (!config) return { ok: false, message: 'Phone calls are not set up yet.' }
  const id = crypto.randomUUID()
  await db.from('phone_lines').update({ test_json: { id, at: new Date().toISOString(), result: 'waiting' } }).eq('tenant_id', tenantId)
  const placed = await placeCall(config, { from: line.number, to: line.own_number, url: urls.leg, statusCallback: `${urls.status}?test=${encodeURIComponent(id)}`, timeoutSeconds: PHONE_TEST_SECONDS - 10 })
  if (!placed.ok) {
    await recordTest(db, tenantId, id, 'failed')
    return { ok: false, message: 'The test call could not be placed. Try again in a moment.' }
  }
  await db.from('phone_lines').update({ test_json: { id, at: new Date().toISOString(), result: 'waiting', providerSid: placed.sid } }).eq('tenant_id', tenantId)
  return { ok: true, id }
}

/** A test's result, written once: only a test still waiting takes one */
export async function recordTest(db: Db, tenantId: string, id: string, result: Exclude<PhoneTestResult, 'waiting'>): Promise<void> {
  const line = await loadLine(db, tenantId)
  const test = line?.test_json
  if (!line || !test || test.id !== id || test.result !== 'waiting') return
  await db.from('phone_lines').update({ test_json: { ...test, result, doneAt: new Date().toISOString() } }).eq('tenant_id', tenantId)
}

/** A test still waiting after its minute is "not reached" (read when the page asks) */
export function testAsSeen(line: LineRow, now: Date = new Date()): { id: string; result: PhoneTestResult; at: string } | null {
  const t = line.test_json
  if (!t || typeof t.id !== 'string' || typeof t.at !== 'string') return null
  const result = (TEST_RESULTS.includes(t.result as PhoneTestResult) ? t.result : 'failed') as PhoneTestResult
  if (result === 'waiting' && now.getTime() - Date.parse(t.at) > PHONE_TEST_SECONDS * 1000) return { id: t.id, at: t.at, result: 'not_reached' }
  return { id: t.id, at: t.at, result }
}

/** Accounts closed and past their deletion date: their number goes before their rows do (the deletion would otherwise leave it paid for at Twilio) */
export async function closedLinesToRelease(db: Db, now: Date = new Date()): Promise<string[]> {
  const { data } = await db.from('phone_lines').select('tenant_id, tenants!tenant_id ( closing_at, delete_after )').eq('status', 'active').limit(500)
  return ((data ?? []) as Array<{ tenant_id: string; tenants: unknown }>).flatMap((row) => {
    const tenant = (Array.isArray(row.tenants) ? row.tenants[0] : row.tenants) as { closing_at?: string | null; delete_after?: string | null } | null
    return tenant?.closing_at && tenant.delete_after && Date.parse(tenant.delete_after) <= now.getTime() ? [row.tenant_id] : []
  })
}

/**
 * T-229: the daily release. A number goes when its business no longer has a plan that comes with
 * one (cancelled: Stripe ends the subscription at the end of the paid period), or when its closed
 * account is about to be deleted. Answers how many were released, and how many could not be (tried again tomorrow).
 */
export async function releaseEndedLines(db: Db, now: Date = new Date()): Promise<{ released: number; failed: number }> {
  const tenants = new Set([...(await linesToRelease(db)), ...(await closedLinesToRelease(db, now))])
  let released = 0
  let failed = 0
  for (const tenantId of tenants) {
    if (await releaseLine(db, tenantId)) released++
    else failed++
  }
  return { released, failed }
}
