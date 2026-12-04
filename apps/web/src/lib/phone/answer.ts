/**
 * T-229: how a call to a Murph number is answered, from the webhook's form to the TwiML Twilio is
 * given. One function for the three moments a call is decided: as it arrives, after the business's
 * own phone has rung, and when the worker could not start Murph after all. Server only.
 *
 * Nothing of the caller is logged: not their number, not their words.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { hasTimeRule } from '@qolumns/shared'
import { businessHours } from '@/lib/assistant/handover-store'
import { sessionSecret } from '@/lib/assistant/session'
import { loadAssistant } from '@/lib/assistant/settings'
import { isWorkingNow } from '@/lib/assistant/working-hours'
import { businessTimeZone } from '@/lib/won'
import { lineByNumber, lineForCall, recordTest, type LineRow } from './lines'
import { callerNumberOf, routeCall, type CallRoute } from './routing'
import { signPhoneTicket } from './ticket'
import { twimlMurph, twimlNoMinutes, twimlNotTaking, twimlRingFirst, twimlTest } from './twiml'
import { PHONE_PATHS, phoneUrl, streamUrl } from './webhook'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface IncomingCall {
  to: string | undefined
  from: string | undefined
  callSid: string | undefined
}

/** What was decided, for the routes and the checks, and the TwiML that says it */
export interface Answer {
  route: CallRoute['kind'] | 'not_set_up'
  twiml: string
  tenantId: string | null
}

const notTaking = (tenantId: string | null, route: Answer['route'] = 'not_taking'): Answer => ({ route, twiml: twimlNotTaking(), tenantId })

/** Murph's stream, with the call's ticket; or the not-taking line when the stream cannot be opened here */
export function murphAnswer(row: LineRow, callSid: string, callerNumber: string | null): Answer {
  const secret = sessionSecret()
  const url = streamUrl()
  if (!secret || !url) return notTaking(row.tenant_id, 'not_set_up')
  return { route: 'murph', tenantId: row.tenant_id, twiml: twimlMurph({ streamUrl: url, ticket: signPhoneTicket({ tenantId: row.tenant_id, callSid, from: callerNumber }, secret) }) }
}

/** The "no minutes left" answer: a short line and the caller's reason, which comes back to the no-minutes route with the call's ticket */
export function noMinutesAnswer(row: LineRow, businessName: string, callSid: string, callerNumber: string | null): Answer {
  const secret = sessionSecret()
  if (!secret) return notTaking(row.tenant_id, 'not_set_up')
  const ticket = signPhoneTicket({ tenantId: row.tenant_id, callSid, from: callerNumber }, secret)
  return { route: 'no_minutes', tenantId: row.tenant_id, twiml: twimlNoMinutes(businessName, `${phoneUrl(PHONE_PATHS.noMinutes)}?t=${encodeURIComponent(ticket)}`) }
}

/** Minutes past midnight in a time zone (custom times are the business's own clock) */
export function minuteOfDayIn(timeZone: string, now: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return get('hour') * 60 + get('minute')
}

/**
 * A call as it arrives at the Murph number (`afterRing`: false), or once the business's own phone
 * has rung and not been answered (`afterRing`: true, so it is never rung a second time).
 */
export async function answerCall(db: Db, call: IncomingCall, options: { afterRing?: boolean; now?: Date } = {}): Promise<Answer> {
  const now = options.now ?? new Date()
  const row = await lineByNumber(db, call.to)
  if (!row || !call.callSid) return notTaking(row?.tenant_id ?? null)
  const line = lineForCall(row)
  const [state, tenantRead] = await Promise.all([loadAssistant(db, row.tenant_id, now), db.from('tenants').select('name, time_zone, region').eq('id', row.tenant_id).maybeSingle()])
  const tenant = tenantRead.data as { name?: string | null; time_zone?: string | null; region?: string | null } | null
  // opening hours matter only to "After my opening hours", and only before the business's phone has rung
  const zone = { time_zone: tenant?.time_zone ?? null, region: tenant?.region ?? null }
  const openNow = !options.afterRing && line.rules.takes.includes('after_hours') ? isWorkingNow(await businessHours(db, row.tenant_id, zone), now) : false
  const minuteOfDay = hasTimeRule(line.rules) ? minuteOfDayIn(businessTimeZone(zone), now) : 0
  const route = routeCall({ line: options.afterRing ? { ...line, ringPhone: null, test: null } : line, murphOn: Boolean(state?.enabled), minutesLeft: Boolean(state?.minutes.left), openNow, minuteOfDay, from: call.from, now })
  switch (route.kind) {
    case 'test':
      await recordTest(db, row.tenant_id, line.test!.id, route.result)
      return { route: 'test', twiml: twimlTest(), tenantId: row.tenant_id }
    case 'not_taking':
      return notTaking(row.tenant_id)
    case 'no_minutes':
      return noMinutesAnswer(row, tenant?.name || 'us', call.callSid, callerNumberOf(call.from, line))
    case 'ring_first':
      return { route: 'ring_first', tenantId: row.tenant_id, twiml: twimlRingFirst({ phone: route.phone, seconds: route.seconds, action: phoneUrl(PHONE_PATHS.afterDial), callerId: callerNumberOf(call.from, line) }) }
    case 'murph':
      return murphAnswer(row, call.callSid, route.callerNumber)
  }
}
