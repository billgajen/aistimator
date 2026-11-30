/**
 * T-219: the website's demo call. A visitor to the site talks to her as the example business
 * (Example Home Services, the business the site's "try it as a customer" already uses).
 *
 * NOTHING OF A DEMO CALL IS REAL, and nothing of it reaches anybody:
 *   - it is the example business's call, never a real business's, and uses no business's minutes
 *     (its own kind of call, `demo`, which nothing counts as a customer's);
 *   - her tools answer as they do on a real call and DO NOTHING (`demoActions`): no request is
 *     made, no visit is booked, nobody is emailed or told. The call screen says so on each thing
 *     she "does" ("In a real call this would be booked.");
 *   - the free times are made up (slots.ts), the prices are the example business's own, from the
 *     real pricing engine, which writes nothing;
 *   - the call is kept like any call so that what it cost us is recorded, and it is emptied after
 *     90 days like any call. No name, email or phone number is asked for or kept.
 *
 * It is short (two minutes), behind the bot check (a call costs money from its first second, so
 * as for any call "the check did not run" is a refusal), and counted in the database, not in a
 * store that may be switched off: a few calls a day for one visitor, and a cap for the whole site
 * for the day. Past either, the page shows a sample call instead.
 *
 * Every number is here.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { DEMO_TENANT_ID } from '@qolumns/shared'
import { zoneLabel } from '../calendar/words'
import type { VoiceBusiness } from './business'
import { DEMO_CALL_LIMITS } from './guard-config'
import type { CallContact } from './session'
import { isTestSlot, testSlots, type TestSlot } from './slots'
import type { CallCard, ToolActions } from './tools'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export const DEMO_CALL = {
  tenantId: DEMO_TENANT_ID,
  /** Its length, and when she is told time is short: guard-config.ts, with every other number of a call's limits */
  callSeconds: DEMO_CALL_LIMITS.callSeconds,
  wrapUpSeconds: DEMO_CALL_LIMITS.wrapUpSeconds,
  wrapUpNote: 'time is short: about thirty seconds are left on this demo call. Finish what you are saying and say goodbye.',
} as const

const whole = (value: string | undefined, fallback: number): number => {
  const text = (value ?? '').trim()
  // not set is not nought: an empty setting is the default, and only a typed 0 switches the live demo off
  if (!/^\d+$/.test(text)) return fallback
  return Number(text)
}
/** The day's two limits, which a deployment can set (ASSISTANT_DEMO_DAILY_CAP, ASSISTANT_DEMO_PER_VISITOR). 0 switches the live demo off: the sample is shown. */
export const demoCallLimits = (env: Record<string, string | undefined> = process.env) => ({
  siteADay: whole(env.ASSISTANT_DEMO_DAILY_CAP, DEMO_CALL_LIMITS.callsOnTheSiteADay),
  visitorADay: whole(env.ASSISTANT_DEMO_PER_VISITOR, DEMO_CALL_LIMITS.callsPerVisitorADay),
})

/**
 * T-220: is the LIVE demo on? Off unless a deployment sets DEMO_LIVE to "true". The site's demo is
 * the pre-made sample call (lib/marketing/murph-demo), which costs nothing to play; a live call
 * costs money from its first second. Switched on, the live demo keeps every limit above. Switched
 * off, its button is on no page and its route is not there.
 */
export const demoLive = (env: Record<string, string | undefined> = process.env): boolean => (env.DEMO_LIVE ?? '').trim().toLowerCase() === 'true'

export type DemoDecision = { allowed: true } | { allowed: false; why: 'site_cap' | 'visitor_limit' }

/** May this visitor start a demo call now? Pure. */
export function decideDemoCall(counts: { siteToday: number; visitorToday: number }, limits = demoCallLimits()): DemoDecision {
  if (counts.siteToday >= limits.siteADay) return { allowed: false, why: 'site_cap' }
  if (counts.visitorToday >= limits.visitorADay) return { allowed: false, why: 'visitor_limit' }
  return { allowed: true }
}

export { DEMO_WORDS } from './demo-words'

/** The visitor a demo call is counted for: kept on the call in place of a caller's details (there are none) */
export const demoContact = (ipHash: string | null): CallContact & { demoVisitor: string } => ({ name: '', email: null, phone: null, demoVisitor: ipHash ?? NO_ADDRESS })
/** Visitors whose address we are not told share one day's allowance between them: never an unlimited one */
const NO_ADDRESS = 'no-address'

/** How many demo calls the site, and this visitor, have started in the last 24 hours. Counted from the calls themselves. */
export async function demoCallCounts(db: Db, ipHash: string | null, now: Date = new Date()): Promise<{ siteToday: number; visitorToday: number }> {
  const since = new Date(now.getTime() - 86_400_000).toISOString()
  const base = () => db.from('assistant_calls').select('id', { count: 'exact', head: true }).eq('tenant_id', DEMO_CALL.tenantId).eq('kind', 'demo').gte('started_at', since)
  const [site, visitor] = await Promise.all([base(), base().filter('contact_json->>demoVisitor', 'eq', ipHash ?? NO_ADDRESS)])
  if (site.error) throw new Error(`demo calls: ${site.error.message}`)
  return { siteToday: site.count ?? 0, visitorToday: visitor.count ?? 0 }
}

/**
 * Her tools for a demo call: each answers as the real one does, and does nothing. No row is
 * written from here, no email is sent, nobody is told. (The route keeps the price she gave on the
 * demo call's own row, as it does for any call.)
 */
export function demoActions(business: Pick<VoiceBusiness, 'timeZone' | 'locale' | 'name'>, now: () => Date = () => new Date(), sample: boolean = demoRecording()): ToolActions {
  const promise = (verb: string, when: string) => ({ promise: `Someone from ${business.name} will ${verb} ${when}.` })
  return {
    async freeTimes(_kind, fromDate) {
      const free = testSlots({ fromDate, timeZone: business.timeZone, locale: business.locale, now: now() })
      // the zone by its everyday name ("Eastern Time"), as a real call's card gives it
      const zone = zoneLabel(free.timeZone, business.locale, now())
      // T-220b, the site's sample call: three times, each a day and a time with no date
      if (sample) return { zone, slots: DEMO_SAMPLE.slots.flatMap((i) => (free.slots[i] ? [{ id: free.slots[i]!.id, when: sampleWhen(free.slots[i]!) }] : [])) }
      return { zone, slots: free.slots.map((s) => ({ id: s.id, when: s.label })) }
    },
    async book(_kind, slotId) {
      const slot = isTestSlot(slotId, { timeZone: business.timeZone, locale: business.locale, now: now() })
      return slot ? { ok: true, when: sample ? sampleWhen(slot) : slot.label } : { ok: false, why: 'unknown' }
    },
    // a demo call has no caller on file and no bookings: there is never a visit of theirs to find or change
    async findVisits() {
      return []
    },
    async changeVisit() {
      return { ok: false, why: 'not_theirs' }
    },
    async sendEstimate() {
      return { ok: true, how: 'sent' }
    },
    async requestPerson(_reason, urgent) {
      return promise('call you back', urgent ? 'as soon as they can' : 'today')
    },
    async takeMessage() {
      const told = promise('get back to you', 'today')
      // T-220b, the site's sample call: she then asks, so the caller's "No, that's everything" answers a question
      return sample ? { promise: `${told.promise} ${DEMO_SAMPLE.anythingElse}` } : told
    },
    async note(kind, _text, more) {
      return kind === 'complaint' ? promise('call you back', 'today') : kind === 'question' && more?.needsAnswer ? promise('get back to you', 'today') : undefined
    },
    async contactCorrected() {},
    async lookUp() {
      return { found: false, why: 'not_found', recorded: false }
    },
  }
}

/** What the call screen adds to each thing she "does" on a demo call */
export const DEMO_NOT_REAL = {
  booked: 'In a real call this would be booked.',
  sent: 'In a real call this would be emailed to you.',
  told: 'In a real call the business would be told now.',
} as const

/** A demo call's cards say that nothing happened, on a line of their own (T-220b: it ran on from the text). Pure. */
export function demoCard(card: CallCard | undefined): CallCard | undefined {
  if (!card || card.type !== 'done') return card
  const note = /booked/i.test(card.title) ? DEMO_NOT_REAL.booked : /estimate|with the team/i.test(card.title) ? DEMO_NOT_REAL.sent : DEMO_NOT_REAL.told
  const text = card.text.trim()
  return { ...card, text: /[.!?]$/.test(text) ? text : `${text}.`, note }
}

/**
 * What the example business "knows", so that a visitor can ask it a question. It is the example
 * business's own sample material (like its sample services), given to her as a business's
 * confirmed facts are. None is a price: prices come only from its price list.
 */
export const DEMO_FACTS: ReadonlyArray<{ topic: string; body: string }> = [
  { topic: 'hours', body: 'We work Monday to Friday, 8 am to 5 pm, and Saturday mornings by arrangement.' },
  { topic: 'guarantee', body: 'Our work is guaranteed for twelve months.' },
  { topic: 'payment', body: 'We take card and bank transfer. Nothing is paid until the job is done.' },
  { topic: 'policy', body: 'We are insured, and we tidy up before we leave.' },
]

/** Her opening line on a demo call: it says what this is, once (she then says who she is, as on any call) */
export const DEMO_GREETING = 'Hello, and thanks for trying this demo. Nothing here is really booked or sent.'
/**
 * T-220: how she opens a demo call. The line above, always, except while the site's sample call is
 * being recorded on a developer's own machine (DEMO_RECORDING=true, never in a production build):
 * that recording is a sample of a REAL call, so she greets as she does on one.
 */
export const demoGreeting = (env: Record<string, string | undefined> = process.env): string | null => (demoRecording(env) ? null : DEMO_GREETING)

/** T-220b: is the site's sample call being recorded, on a developer's own machine? Never in a production build. */
export function demoRecording(env: Record<string, string | undefined> = process.env): boolean {
  return env.DEMO_RECORDING === 'true' && env.NODE_ENV !== 'production'
}

/**
 * T-220b: what is different while the site's sample call is recorded. The recording is played for
 * months, so nothing in it may go out of date: her tools give a time as a day and a time
 * ("Tuesday, 8 to 10 am"), never a date, and three of them (she offers two or three; the card shows
 * the same three). And once a message is passed on she asks whether there is anything else.
 */
export const DEMO_SAMPLE = {
  /** Which of the made-up times (their places in slots.ts's list): two on the first day, one on the next */
  slots: [0, 2, 5],
  anythingElse: 'Is there anything else I can help with?',
} as const

const hour12 = (hour: number) => (hour % 12 === 0 ? 12 : hour % 12)
const half = (hour: number) => (hour < 12 ? 'am' : 'pm')
/** A made-up time as a day and a time, with no date: "Tuesday, 8 to 10 am", "Wednesday, 10 am to 12 pm". Pure. */
export function sampleWhen(slot: Pick<TestSlot, 'weekday' | 'start' | 'end'>): string {
  const [from, to] = [Number(slot.start.slice(0, 2)), Number(slot.end.slice(0, 2))]
  return half(from) === half(to) ? `${slot.weekday}, ${hour12(from)} to ${hour12(to)} ${half(to)}` : `${slot.weekday}, ${hour12(from)} ${half(from)} to ${hour12(to)} ${half(to)}`
}

/**
 * Who a demo call's tools are told the caller is. Nobody is asked for a name or an address on the
 * site, and none is kept: this stands in so that "book it" and "email it to me" can be shown (they
 * do nothing). It is never written anywhere but the call's signed session.
 */
export const DEMO_CALLER: CallContact = { name: 'Website visitor', email: 'visitor@example.com', phone: null }
