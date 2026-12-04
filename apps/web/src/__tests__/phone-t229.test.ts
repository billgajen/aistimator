/**
 * T-229: the business's Murph number. Pure parts only: which way a call goes, the caller's number,
 * the "Test it" result, the forwarding codes, the call's ticket, Twilio's signature, the TwiML, the
 * phone version of her instructions, and the rule that the worker's call imports nothing from the
 * web app but pure files. The flow end to end is verify-t229 (a stand-in Twilio and a stand-in Live).
 */
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ASSISTANT_NAME, isPhoneCountry, northAmericanE164, numberAreaCode, phoneDisplay, sameNumber, type PhoneRules } from '@qolumns/shared'
import { buildVoiceInstruction, type CallSetup } from '@/lib/assistant/instructions'
import { answeredByBusiness, callerNumberOf, routeCall, testResultOf, type LineForCall } from '@/lib/phone/routing'
import { readPhoneTicket, signPhoneTicket } from '@/lib/phone/ticket'
import { twilioConfig, twilioSignature, validTwilioSignature } from '@/lib/phone/twilio'
import { twimlMurph, twimlNoMinutes, twimlRingFirst } from '@/lib/phone/twiml'
import { business } from './voice-fixture'

const ROOT = join(__dirname, '..', '..', '..', '..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

const MURPH = '+14155550100'
const OWN = '+14155550199'
const MOBILE = '+14155550142'
const CALLER = '+12125550123'
const NOW = new Date('2026-12-04T15:00:00Z')
// T-230: a line has rules (path + which calls) in place of one mode; phone-t230 tests the rules themselves
const KEEP_MISSED: PhoneRules = { path: 'keep', takes: ['unanswered', 'busy'], custom: null }
const KEEP_AFTER_HOURS: PhoneRules = { path: 'keep', takes: ['unanswered', 'busy', 'after_hours'], custom: null }
const OWN_RING_FIRST: PhoneRules = { path: 'own', takes: ['unanswered', 'busy'], custom: null }
const OWN_ALL: PhoneRules = { path: 'own', takes: ['all'], custom: null }
const setup = (over: Partial<CallSetup> = {}): CallSetup => ({ hasEmail: false, hasPhone: false, basedIn: '', generalAdvice: true, typical: [], noTypical: [], real: true, canBook: true, ...over })
const line = (over: Partial<LineForCall> = {}): LineForCall => ({ number: MURPH, status: 'active', rules: KEEP_MISSED, ringPhone: null, ownNumber: OWN, test: null, ...over })
const route = (over: Partial<Parameters<typeof routeCall>[0]> = {}) => routeCall({ line: line(), murphOn: true, minutesLeft: true, openNow: false, minuteOfDay: 15 * 60, from: CALLER, now: NOW, ...over })

describe('T-229 numbers', () => {
  it('a US or Canadian number in any common form becomes E.164; anything else is not one', () => {
    for (const written of ['(415) 555-0100', '415-555-0100', '4155550100', '1 415 555 0100', '+1 415.555.0100', '+14155550100']) expect(northAmericanE164(written), written).toBe(MURPH)
    for (const not of ['', 'anonymous', '+442071234567', '555-0100', '+1415555010', null, 12]) expect(northAmericanE164(not), String(not)).toBeNull()
    expect(numberAreaCode(MURPH)).toBe('415')
    // T-230: shown in the international way, the same in every country
    expect(phoneDisplay(MURPH)).toBe('+1 415 555 0100')
    expect(sameNumber('(415) 555-0100', MURPH)).toBe(true)
    expect(sameNumber(null, MURPH)).toBe(false)
  })

  it('the US, Canada and (T-230, behind its switch) the UK are phone countries; nowhere else', () => {
    for (const c of ['US', 'ca', 'GB']) expect(isPhoneCountry(c), c).toBe(true)
    for (const other of ['IE', 'DE', 'AU', '', null]) expect(isPhoneCountry(other), String(other)).toBe(false)
  })
})

describe('T-229 which way a call goes', () => {
  it('Murph answers, with the caller\'s own number', () => {
    expect(route()).toEqual({ kind: 'murph', callerNumber: CALLER })
    for (const rules of [KEEP_MISSED, { ...KEEP_MISSED, takes: ['all'] } as PhoneRules, OWN_ALL]) expect(route({ line: line({ rules }) }).kind).toBe('murph')
  })

  it('the caller\'s number is hidden when it arrives as the business\'s own number, or as nothing', () => {
    expect(callerNumberOf(OWN, line())).toBeNull()
    expect(callerNumberOf(MURPH, line())).toBeNull()
    expect(callerNumberOf('anonymous', line())).toBeNull()
    expect(callerNumberOf(undefined, line())).toBeNull()
    expect(route({ from: OWN })).toEqual({ kind: 'murph', callerNumber: null })
  })

  it('after opening hours: in opening hours the business\'s other phone rings first; after them, Murph straight away', () => {
    const afterHours = line({ rules: KEEP_AFTER_HOURS, ringPhone: MOBILE })
    expect(route({ line: afterHours, openNow: true })).toEqual({ kind: 'ring_first', phone: MOBILE, seconds: 18 })
    expect(route({ line: afterHours, openNow: false }).kind).toBe('murph')
  })

  it('the Murph number as the business number: its phone rings first unless Murph takes every call', () => {
    expect(route({ line: line({ rules: OWN_RING_FIRST, ringPhone: MOBILE }) })).toEqual({ kind: 'ring_first', phone: MOBILE, seconds: 18 })
    expect(route({ line: line({ rules: OWN_RING_FIRST, ringPhone: MOBILE }), openNow: true }).kind).toBe('ring_first')
    expect(route({ line: line({ rules: OWN_ALL, ringPhone: MOBILE }) }).kind).toBe('murph')
  })

  it('a phone that would ring round in a loop is never rung: the Murph number, or the number that forwards to it', () => {
    expect(route({ line: line({ rules: OWN_RING_FIRST, ringPhone: MURPH }) }).kind).toBe('murph')
    expect(route({ line: line({ rules: KEEP_AFTER_HOURS, ringPhone: OWN }), openNow: true }).kind).toBe('murph')
    expect(route({ line: line({ rules: OWN_RING_FIRST, ringPhone: null }) }).kind).toBe('murph')
  })

  it('Murph off, or the number released: a short line and the call ends; no minutes: the caller leaves their reason', () => {
    expect(route({ murphOn: false }).kind).toBe('not_taking')
    expect(route({ line: line({ status: 'released' }) }).kind).toBe('not_taking')
    expect(route({ line: null }).kind).toBe('not_taking')
    expect(route({ minutesLeft: false }).kind).toBe('no_minutes')
    // the business's own phone is not rung when there are no minutes either: the business set Murph to take these calls
    expect(route({ minutesLeft: false, line: line({ rules: OWN_RING_FIRST, ringPhone: MOBILE }) }).kind).toBe('no_minutes')
  })

  it('after the ring, only an answered call is the business\'s', () => {
    expect(answeredByBusiness('completed')).toBe(true)
    for (const status of ['no-answer', 'busy', 'failed', 'canceled', undefined]) expect(answeredByBusiness(status), String(status)).toBe(false)
  })
})

describe('T-229 "Test it"', () => {
  const waiting = (at = '2026-12-04T14:59:30Z') => line({ test: { id: 'tst_1', at, result: 'waiting' } })

  it('our test call arrives showing the Murph number: forwarding works and the caller\'s number comes through', () => {
    expect(testResultOf(waiting(), MURPH, NOW)).toBe('ok')
    expect(route({ line: waiting(), from: MURPH })).toEqual({ kind: 'test', result: 'ok' })
  })

  it('it arrives showing the business\'s own number: "Your phone is hiding the caller\'s number"', () => {
    expect(testResultOf(waiting(), OWN, NOW)).toBe('hidden')
    expect(route({ line: waiting(), from: OWN })).toEqual({ kind: 'test', result: 'hidden' })
  })

  it('a real caller during a test, or a test older than a minute, is an ordinary call', () => {
    expect(route({ line: waiting(), from: CALLER }).kind).toBe('murph')
    expect(route({ line: waiting('2026-12-04T14:55:00Z'), from: MURPH }).kind).toBe('murph')
    // a test is told apart even when Murph is off or the minutes are used: it says only whether forwarding works
    expect(route({ line: waiting(), from: MURPH, murphOn: false, minutesLeft: false }).kind).toBe('test')
  })
})

// T-230: the forwarding codes moved to one data file per company (phone-carriers.ts); phone-t230 tests them

describe('T-229 the call\'s ticket and Twilio\'s signature', () => {
  const SECRET = 'a-test-secret-of-enough-length-000000'

  it('a ticket reads back as signed, for two minutes, and not at all once changed or under another secret', () => {
    const signed = signPhoneTicket({ tenantId: 'tnt_a', callSid: 'CA1', from: CALLER }, SECRET, 1000)
    expect(readPhoneTicket(signed, SECRET, 1010)).toMatchObject({ tenantId: 'tnt_a', callSid: 'CA1', from: CALLER })
    expect(readPhoneTicket(signed, SECRET, 1000 + 121)).toBeNull()
    expect(readPhoneTicket(signed, 'another-secret-of-enough-length-0000', 1010)).toBeNull()
    expect(readPhoneTicket(`${signed.slice(0, -2)}xx`, SECRET, 1010)).toBeNull()
    expect(readPhoneTicket(undefined, SECRET, 1010)).toBeNull()
    // it fits in a stream parameter (Twilio keeps about 500 characters)
    expect(signed.length).toBeLessThan(400)
  })

  it('the signature is HMAC-SHA1 of the address and the sorted form, and nothing else passes', () => {
    const url = 'https://example.test/api/phone/voice'
    const params = { To: MURPH, From: CALLER, CallSid: 'CA123' }
    const expected = createHmac('sha1', 'token').update(`${url}CallSidCA123From${CALLER}To${MURPH}`).digest('base64')
    expect(twilioSignature('token', url, params)).toBe(expected)
    expect(validTwilioSignature('token', url, params, expected)).toBe(true)
    expect(validTwilioSignature('token', url, { ...params, From: OWN }, expected)).toBe(false)
    expect(validTwilioSignature('token', `${url}?x=1`, params, expected)).toBe(false)
    expect(validTwilioSignature('other', url, params, expected)).toBe(false)
    expect(validTwilioSignature('token', url, params, null)).toBe(false)
  })

  it('Twilio is set up only with both settings; a stand-in address is honoured only outside production', () => {
    expect(twilioConfig({})).toBeNull()
    expect(twilioConfig({ TWILIO_ACCOUNT_SID: 'AC1' })).toBeNull()
    expect(twilioConfig({ TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't' })?.base).toBe('https://api.twilio.com/2010-04-01/Accounts/AC1')
    expect(twilioConfig({ TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_API_BASE_URL: 'http://127.0.0.1:8812', NODE_ENV: 'test' })?.base).toBe('http://127.0.0.1:8812/2010-04-01/Accounts/AC1')
    expect(twilioConfig({ TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_API_BASE_URL: 'http://127.0.0.1:8812', NODE_ENV: 'production' })?.base).toBe('https://api.twilio.com/2010-04-01/Accounts/AC1')
  })
})

describe('T-229 TwiML', () => {
  it('every value is escaped; the stream carries the ticket as a parameter, never in its address', () => {
    const murph = twimlMurph({ streamUrl: 'wss://worker.example.test/phone/stream', ticket: 'a"b<c>&d' })
    expect(murph).toContain('<Stream url="wss://worker.example.test/phone/stream"><Parameter name="ticket" value="a&quot;b&lt;c&gt;&amp;d"/>')
    expect(murph.startsWith('<?xml')).toBe(true)
    expect(twimlNoMinutes('Harlow & Sons', 'https://example.test/api/phone/no-minutes?t=x&y')).toContain('Harlow &amp; Sons')
  })

  it('ringing first: the caller\'s own number is shown to the business when it is known, and the ring is limited', () => {
    expect(twimlRingFirst({ phone: MOBILE, seconds: 18, action: 'https://example.test/a', callerId: CALLER })).toContain(`<Dial timeout="18" answerOnBridge="true" action="https://example.test/a" method="POST" callerId="${CALLER}"><Number>${MOBILE}</Number></Dial>`)
    expect(twimlRingFirst({ phone: MOBILE, seconds: 18, action: 'https://example.test/a', callerId: null })).not.toContain('callerId')
  })
})

describe('T-229 her instructions on the phone', () => {
  it('she says she is an AI and that calls are transcribed; there is no screen; a known number is never asked for', () => {
    const b = business()
    const known = buildVoiceInstruction(b, setup({ phone: { callerNumber: CALLER } }))
    expect(known).toContain(`you're ${ASSISTANT_NAME}, ${b.name}'s AI assistant, that calls are transcribed for ${b.name},`)
    expect(known).toContain('This is a phone call. The caller cannot see anything')
    expect(known).toContain('never ask for a phone number')
    expect(known).not.toContain('tap a time on their screen')
    expect(known).not.toContain(CALLER)
    const hidden = buildVoiceInstruction(b, setup({ phone: { callerNumber: null } }))
    expect(hidden).toContain("We do NOT have the caller's phone number")
    // the web call is as it was
    const web = buildVoiceInstruction(b, setup())
    expect(web).not.toContain('This is a phone call')
    expect(web).not.toContain('transcribed for')
  })
})

describe('T-229 the worker\'s call imports only pure files of the web app', () => {
  it('each web file the worker uses imports nothing but each other and the shared package', () => {
    const source = read('apps/worker/src/phone/call.ts')
    const used = [...source.matchAll(/from '\.\.\/\.\.\/\.\.\/web\/src\/lib\/assistant\/([a-z-]+)'/g)].map((m) => m[1]!)
    expect(used.sort()).toEqual(['call-line', 'emergency', 'guard-config', 'referee', 'turn-rules'])
    for (const file of used) {
      const imports = [...read(`apps/web/src/lib/assistant/${file}.ts`).matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]!)
      for (const from of imports) expect(from === '@qolumns/shared' || used.includes(from.replace(/^\.\//, '')), `${file} imports ${from}`).toBe(true)
    }
  })
})
