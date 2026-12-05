/**
 * T-229: a business's Murph number, as stored (phone_lines, service role only). Who may have one,
 * getting one, how calls reach it, releasing it, and "Test it". Server only.
 *
 * T-230: offered in the United States, Canada and (behind its own switch, see `ukOpen`) the UK. On
 * Starter and Pro, and on a free account as a trial: a trial number is released before its next
 * monthly charge unless a plan has been chosen by then, and a business gets one trial number only.
 * Before a number is bought, one we already hold in that country and that no business has is used
 * (`spareNumbers`); such a number goes back to the pool when its business lets it go, where a
 * bought one is given up at the provider. Bought in the business's own area code where one is free.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  ASSISTANT_NAME,
  PHONE_NUMBER_ERROR,
  PHONE_PLAN_IDS,
  PHONE_TEST_SECONDS,
  numberAreaCode,
  checkRules,
  heldNumberCountry,
  isPhoneCountry,
  knownE164,
  modeOfRules,
  planOf,
  rulesOfRow,
  sameNumber,
  subscriptionLive,
  toE164,
  type PhoneCountry,
  type PhoneRules,
  type PhoneTestResult,
} from '@qolumns/shared'
import { cleanCountryCode, countryOfMarket } from '@qolumns/shared/src/countries'
import type { LineForCall } from './routing'
import { availableNumbers, buyNumber, heldNumbers, pointNumber, placeCall, releaseNumber, twilioConfig, type TwilioConfig } from './twilio'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>
type Env = Record<string, string | undefined>

export interface LineRow {
  tenant_id: string
  number: string
  provider_sid: string | null
  country: string
  status: 'active' | 'released'
  mode: string
  rules_json?: unknown
  ring_phone: string | null
  own_number: string | null
  test_json: { id?: string; at?: string; result?: string; providerSid?: string } | null
  trial?: boolean
  from_pool?: boolean
  assigned_at?: string
  released_at: string | null
  created_at: string
}

const TEST_RESULTS: readonly PhoneTestResult[] = ['waiting', 'ok', 'hidden', 'not_reached', 'failed']

export function lineForCall(row: LineRow): LineForCall {
  const t = row.test_json
  return {
    number: row.number,
    status: row.status,
    rules: rulesOfRow(row),
    ringPhone: row.ring_phone,
    ownNumber: row.own_number,
    test: t && typeof t.id === 'string' && typeof t.at === 'string' && TEST_RESULTS.includes(t.result as PhoneTestResult) ? { id: t.id, at: t.at, result: t.result as PhoneTestResult } : null,
  }
}

/**
 * T-231: UK numbers are open. Each UK business registers itself with the phone company first (its
 * own approved registration, see uk-register.ts), and its number is held under that registration.
 * PHONE_UK_OPEN=false closes them again ("coming next").
 */
export function ukOpen(env: Env = process.env): boolean {
  return env.PHONE_UK_OPEN?.trim() !== 'false'
}

/** Whether a Murph number can be offered in a country on this server */
export const countryOpen = (country: string | null, env: Env = process.env): country is PhoneCountry => isPhoneCountry(country) && (country !== 'GB' || ukOpen(env))

/**
 * Where a business stands: offered (a paid plan that comes with a number, or a free account's one
 * trial), not_country ("coming next"), plan (a paid plan without one), trial_used (a free account
 * whose trial number has gone: a plan brings it back), not_set_up (no provider on this server).
 */
export type PhoneOffer = 'offered' | 'not_country' | 'plan' | 'trial_used' | 'not_set_up'

export interface OfferFacts {
  offer: PhoneOffer
  country: string | null
  businessPhone: string | null
  /** The number would be (or is) a trial: the business has no paid plan */
  trial: boolean
}

export const onPhonePlan = (sub: { plan_id?: string | null; status?: string | null } | null): boolean => Boolean(sub && subscriptionLive(sub.status) && PHONE_PLAN_IDS.includes(sub.plan_id ?? ''))
const onAnyPlan = (sub: { status?: string | null } | null): boolean => Boolean(sub && subscriptionLive(sub.status))

export async function phoneOfferFor(db: Db, tenantId: string, env: Env = process.env): Promise<OfferFacts> {
  const [tenant, subscription, line] = await Promise.all([
    db.from('tenants').select('country, region, business_phone').eq('id', tenantId).maybeSingle(),
    db.from('subscriptions').select('plan_id, status').eq('tenant_id', tenantId).maybeSingle(),
    db.from('phone_lines').select('status, trial').eq('tenant_id', tenantId).maybeSingle(),
  ])
  const t = tenant.data as { country?: string | null; region?: string | null; business_phone?: string | null } | null
  // the business's own country, else its market's (as Settings shows it)
  const country = cleanCountryCode(t?.country) ?? countryOfMarket(t?.region ?? null) ?? null
  const businessPhone = t?.business_phone ?? null
  const sub = subscription.data as { plan_id?: string | null; status?: string | null } | null
  const trial = !onAnyPlan(sub)
  if (!countryOpen(country, env)) return { offer: 'not_country', country, businessPhone, trial }
  if (!trial && !onPhonePlan(sub)) return { offer: 'plan', country, businessPhone, trial }
  const held = line.data as { status?: string; trial?: boolean } | null
  // one trial number per business: once it has gone, a plan brings it back
  if (trial && held && held.status === 'released' && held.trial) return { offer: 'trial_used', country, businessPhone, trial }
  if (!twilioConfig(env)) return { offer: 'not_set_up', country, businessPhone, trial }
  return { offer: 'offered', country, businessPhone, trial }
}

export async function loadLine(db: Db, tenantId: string): Promise<LineRow | null> {
  const { data } = await db.from('phone_lines').select('*').eq('tenant_id', tenantId).maybeSingle()
  return (data as LineRow | null) ?? null
}

/** The active line a call to `number` reached, or null */
export async function lineByNumber(db: Db, number: string | null | undefined): Promise<LineRow | null> {
  const e164 = knownE164(number ?? '')
  if (!e164) return null
  const { data } = await db.from('phone_lines').select('*').eq('number', e164).eq('status', 'active').maybeSingle()
  return (data as LineRow | null) ?? null
}

export type GetNumber = { ok: true; line: LineRow } | { ok: false; code: 'NOT_OFFERED' | 'NONE_FREE' | 'PROVIDER' | 'ALREADY'; message: string }

/** Twilio's demonstration addresses: what a number we bought and never pointed anywhere still has */
const UNSET_URL = /^(|https?:\/\/demo\.twilio\.com\/.*)$/

/**
 * Numbers we already hold in a country that no business has, and that nothing else uses (no address
 * of anything else set for its calls or messages): the ones to give before buying. Business's own
 * area code first.
 */
export async function spareNumbers(db: Db, config: TwilioConfig, country: PhoneCountry, voiceUrl: string, area: string | null): Promise<Array<{ number: string; sid: string }>> {
  const held = await heldNumbers(config)
  if (held.length === 0) return []
  const { data } = await db.from('phone_lines').select('number').eq('status', 'active').in('number', held.map((h) => h.number))
  const taken = new Set(((data ?? []) as Array<{ number: string }>).map((r) => r.number))
  return pickSpare(held, { country, taken, voiceUrl, area })
}

/** The pure part of `spareNumbers`: in the country, on no active line, pointed nowhere else; the area code first */
export function pickSpare(held: Array<{ number: string; sid: string; voiceUrl: string; smsUrl: string }>, at: { country: PhoneCountry; taken: Set<string>; voiceUrl: string; area: string | null }): Array<{ number: string; sid: string }> {
  const free = held.filter((h) => heldNumberCountry(h.number) === at.country && !at.taken.has(h.number) && (UNSET_URL.test(h.voiceUrl) || h.voiceUrl === at.voiceUrl) && UNSET_URL.test(h.smsUrl))
  return free.sort((a, b) => Number(numberAreaCode(b.number) === at.area) - Number(numberAreaCode(a.number) === at.area)).map((h) => ({ number: h.number, sid: h.sid }))
}

/**
 * "Set up Murph's phone line": one number per business. A spare one we already hold, else one bought
 * in the business's area code where one is free, else anywhere in its country. A number bought here
 * and not stored (the write failed) is given up again; a spare one simply stays spare.
 */
export async function getNumber(db: Db, tenantId: string, voiceUrl: string, env: Env = process.env, gb: { bundleSid: string; addressSid: string } | null = null): Promise<GetNumber> {
  const existing = await loadLine(db, tenantId)
  if (existing?.status === 'active') return { ok: false, code: 'ALREADY', message: 'You already have a number.' }
  const { offer, country, businessPhone, trial } = await phoneOfferFor(db, tenantId, env)
  const config = twilioConfig(env)
  if (offer !== 'offered' || !config || !countryOpen(country, env)) return { ok: false, code: 'NOT_OFFERED', message: 'A number is not available for your account.' }
  // T-231: a UK number is held under the business's own approved registration, and only then
  if (country === 'GB' && !gb) return { ok: false, code: 'NOT_OFFERED', message: 'Confirm your business details first.' }
  const ownNumber = existing?.own_number ?? toE164(businessPhone ?? '', country)
  const area = numberAreaCode(ownNumber)
  const keep = async (number: string, sid: string, fromPool: boolean): Promise<LineRow | null> => {
    const row = { tenant_id: tenantId, number, provider_sid: sid, country, status: 'active', mode: existing?.mode ?? 'unanswered', rules_json: existing?.rules_json ?? null, ring_phone: existing?.ring_phone ?? null, own_number: ownNumber, test_json: null, released_at: null, trial, from_pool: fromPool, assigned_at: new Date().toISOString() }
    const { data, error } = await db.from('phone_lines').upsert(row, { onConflict: 'tenant_id' }).select('*').single()
    if (error || !data) {
      console.error('[Phone] a number could not be kept for a business:', error?.code ?? 'unknown')
      return null
    }
    return data as LineRow
  }
  for (const spare of (await spareNumbers(db, config, country, voiceUrl, area)).slice(0, 2)) {
    if (!(await pointNumber(config, spare.sid, voiceUrl, gb))) continue
    const line = await keep(spare.number, spare.sid, true)
    if (line) return { ok: true, line }
  }
  // T-231: buying a UK number can be held back (PHONE_UK_BUY=off): only a spare one is then given
  if (country === 'GB' && env.PHONE_UK_BUY?.trim() === 'off') return { ok: false, code: 'NONE_FREE', message: 'No number is free just now.' }
  // a UK number in the business's area code, else in London
  let choices = area ? await availableNumbers(config, country, area) : country === 'GB' ? await availableNumbers(config, country, '20') : []
  if (choices.length === 0) choices = await availableNumbers(config, country, null)
  if (choices.length === 0) return { ok: false, code: 'NONE_FREE', message: 'No number is free just now. Try again in a few minutes.' }
  for (const number of choices.slice(0, 3)) {
    const bought = await buyNumber(config, number, voiceUrl, gb)
    if (!bought.ok) continue
    const line = await keep(number, bought.sid, false)
    if (line) return { ok: true, line }
    await releaseNumber(config, bought.sid)
    return { ok: false, code: 'PROVIDER', message: 'The number could not be set up. Try again in a moment.' }
  }
  return { ok: false, code: 'PROVIDER', message: 'The number could not be set up. Try again in a moment.' }
}

export type LineChange = { rules?: unknown; ringPhone?: unknown; ownNumber?: unknown }
export type LineChangeResult = { ok: true; line: LineRow } | { ok: false; field: 'rules' | 'ringPhone' | 'ownNumber'; message: string }

/** Which calls Murph takes, the phone we ring first, the business's own number. Held to what can work. */
export async function changeLine(db: Db, tenantId: string, change: LineChange): Promise<LineChangeResult | null> {
  const line = await loadLine(db, tenantId)
  if (!line || line.status !== 'active') return null
  const country = (isPhoneCountry(line.country) ? line.country : 'US') as PhoneCountry
  const update: Record<string, unknown> = {}
  const number = (value: unknown, field: 'ringPhone' | 'ownNumber'): string | null | LineChangeResult => {
    if (value === null || value === '' || (typeof value === 'string' && value.trim() === '')) return null
    return toE164(value, country) ?? { ok: false, field, message: PHONE_NUMBER_ERROR[country] }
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
  let rules: PhoneRules = rulesOfRow(line)
  if (change.rules !== undefined) {
    const checked = checkRules(change.rules, { hasRingPhone: Boolean(ring) })
    if (!checked.ok) return { ok: false, field: 'rules', message: checked.message }
    rules = checked.rules
    update.rules_json = rules
    update.mode = modeOfRules(rules)
  }
  // the phone we ring first can never be the Murph number, nor (keeping your own number) the number that forwards to her: the call would come straight back
  if (ring && (sameNumber(ring, line.number) || (rules.path === 'keep' && sameNumber(ring, own)))) {
    return { ok: false, field: 'ringPhone', message: `Use a different phone from the one that sends calls to ${ASSISTANT_NAME}, such as your mobile. Otherwise the call comes straight back.` }
  }
  // a phone to ring is still there while the rules need one
  if (!ring && planOf(rules).needsRingPhone) return { ok: false, field: 'ringPhone', message: `Your choices need a phone for us to ring. Change them first, then remove the phone.` }
  if (Object.keys(update).length === 0) return { ok: true, line }
  const { data, error } = await db.from('phone_lines').update(update).eq('tenant_id', tenantId).eq('status', 'active').select('*').single()
  if (error || !data) throw new Error(`phone line: ${error?.message ?? 'not changed'}`)
  return { ok: true, line: data as LineRow }
}

/**
 * Let a business's number go. A number bought for it is given up at the provider first; a spare one
 * we held before goes back to the pool (it stays ours, and a call to it hears "not taking calls").
 * The row is kept, as 'released', so its calls still read. Safe to ask twice. Answers whether a
 * number was released now.
 */
export async function releaseLine(db: Db, tenantId: string, env: Env = process.env): Promise<boolean> {
  const line = await loadLine(db, tenantId)
  if (!line || line.status !== 'active') return false
  const config = twilioConfig(env)
  if (line.provider_sid && !line.from_pool) {
    if (!config || !(await releaseNumber(config, line.provider_sid))) {
      console.error('[Phone] a number could not be released at the provider; it stays active and is tried again by the daily job')
      return false
    }
  }
  await db.from('phone_lines').update({ status: 'released', released_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('status', 'active')
  return true
}

/** How many days before a trial number's next monthly charge it is released (the daily job runs once a day) */
export const TRIAL_RELEASE_DAYS_BEFORE = 2

/**
 * The next monthly charge of a number given on `assigned`: the provider charges a month in advance
 * on the day it was bought, then on that day of every month (the month's last day when it has none).
 */
export function nextChargeAfter(assigned: Date, now: Date): Date {
  const day = assigned.getUTCDate()
  for (let months = 1; months < 240; months++) {
    const y = assigned.getUTCFullYear()
    const m = assigned.getUTCMonth() + months
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
    const next = new Date(Date.UTC(y, m, Math.min(day, last), assigned.getUTCHours(), assigned.getUTCMinutes()))
    if (next.getTime() > now.getTime()) return next
  }
  return new Date(now.getTime() + 30 * 86_400_000)
}

/** When a trial number is released unless a plan is chosen: two days before its next charge */
export const trialEndsAt = (assignedAt: string, now: Date = new Date()): Date => new Date(nextChargeAfter(new Date(assignedAt), now).getTime() - TRIAL_RELEASE_DAYS_BEFORE * 86_400_000)

/**
 * Whether a line is to be let go now. A paid line: when its business no longer has a plan that comes
 * with a number (cancelled: the subscription ends at the end of the paid period). A trial line: kept
 * while its business is on such a plan; else released two days before its next monthly charge.
 */
export function releaseDue(line: Pick<LineRow, 'trial' | 'assigned_at' | 'created_at'>, sub: { plan_id?: string | null; status?: string | null } | null, now: Date = new Date()): boolean {
  if (onPhonePlan(sub)) return false
  if (!line.trial) return true
  return now.getTime() >= trialEndsAt(line.assigned_at ?? line.created_at, now).getTime()
}

/** The numbers to let go now (`releaseDue`): asked by the daily job */
export async function linesToRelease(db: Db, now: Date = new Date()): Promise<string[]> {
  const { data } = await db.from('phone_lines').select('tenant_id, trial, assigned_at, created_at').eq('status', 'active').limit(500)
  const out: string[] = []
  for (const row of (data ?? []) as Array<Pick<LineRow, 'tenant_id' | 'trial' | 'assigned_at' | 'created_at'>>) {
    const { data: sub } = await db.from('subscriptions').select('plan_id, status').eq('tenant_id', row.tenant_id).maybeSingle()
    if (releaseDue(row, sub as { plan_id?: string | null; status?: string | null } | null, now)) out.push(row.tenant_id)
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
  const tenants = new Set([...(await linesToRelease(db, now)), ...(await closedLinesToRelease(db, now))])
  let released = 0
  let failed = 0
  for (const tenantId of tenants) {
    if (await releaseLine(db, tenantId)) released++
    else failed++
  }
  return { released, failed }
}
