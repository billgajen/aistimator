/**
 * T-229: what happens to a call that reaches a Murph number. One decision, pure, from what the
 * webhook read: the line, the assistant's state, the business's opening hours, the test waiting.
 *
 *   test         a "Test it" call came through: whether the caller's number arrived is recorded, and it is told so
 *   not_taking   the line is released, or Murph is off (or not open for the business): a short line, then the call ends
 *   no_minutes   the business's minutes are used: a short line, the caller's reason, passed on with their number
 *   ring_first   the business's own phone rings first; Murph answers if nobody picks up
 *   murph        Murph answers
 */
import { PHONE_TEST_SECONDS, callDecision, knownE164, sameNumber, type PhoneRules, type PhoneTestResult } from '@qolumns/shared'

export interface LineForCall {
  number: string
  status: 'active' | 'released'
  rules: PhoneRules
  ringPhone: string | null
  ownNumber: string | null
  test: { id: string; at: string; result: PhoneTestResult } | null
}

export type CallRoute =
  | { kind: 'test'; result: Extract<PhoneTestResult, 'ok' | 'hidden'> }
  | { kind: 'not_taking' }
  | { kind: 'no_minutes' }
  | { kind: 'ring_first'; phone: string; seconds: number }
  | { kind: 'murph'; callerNumber: string | null }

/**
 * The caller's own number, or null when it did not come through: no number, "anonymous", or the
 * business's own number (its phone company put its own number on the forwarded call).
 */
export function callerNumberOf(from: string | null | undefined, line: Pick<LineForCall, 'ownNumber' | 'number'>): string | null {
  const number = knownE164(from ?? '')
  if (!number) return null
  if (sameNumber(number, line.ownNumber) || sameNumber(number, line.number)) return null
  return number
}

/** A test call is waiting for this call: it is the Murph number itself calling (our test leg), or the business's own number standing in for it */
export function testResultOf(line: LineForCall, from: string | null | undefined, now: Date): Extract<PhoneTestResult, 'ok' | 'hidden'> | null {
  const test = line.test
  if (!test || test.result !== 'waiting') return null
  if (now.getTime() - Date.parse(test.at) > PHONE_TEST_SECONDS * 1000) return null
  if (sameNumber(from, line.number)) return 'ok'
  if (sameNumber(from, line.ownNumber)) return 'hidden'
  return null
}

/**
 * `openNow`: within the business's opening hours. `minuteOfDay`: the time of the call in the
 * business's own time zone (for custom times). Both matter only to rules by time.
 */
export function routeCall(input: { line: LineForCall | null; murphOn: boolean; minutesLeft: boolean; openNow: boolean; minuteOfDay: number; from: string | null | undefined; now: Date }): CallRoute {
  const { line } = input
  if (!line || line.status !== 'active') return { kind: 'not_taking' }
  const test = testResultOf(line, input.from, input.now)
  if (test) return { kind: 'test', result: test }
  if (!input.murphOn) return { kind: 'not_taking' }
  if (!input.minutesLeft) return { kind: 'no_minutes' }
  const ring = line.ringPhone ? knownE164(line.ringPhone) : null
  // never the Murph number itself, nor (keeping your own number) the number that forwards to it: either would ring round in a loop
  const usable = ring && !sameNumber(ring, line.number) && !(line.rules.path === 'keep' && sameNumber(ring, line.ownNumber)) ? ring : null
  const decision = callDecision(line.rules, { openNow: input.openNow, minuteOfDay: input.minuteOfDay, hasRingPhone: Boolean(usable) })
  if (decision.kind === 'ring_first') return { kind: 'ring_first', phone: usable!, seconds: decision.seconds }
  return { kind: 'murph', callerNumber: callerNumberOf(input.from, line) }
}

/** After the business's phone rang: Twilio says how that went. Anything but an answered call goes to Murph. */
export const answeredByBusiness = (dialStatus: unknown): boolean => dialStatus === 'completed'
