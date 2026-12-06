/**
 * T-234: fixes from a real UK phone call (6 Dec 2026). By the ticket's parts:
 *   1  a zero or empty price is never said, written or shown; a service whose amounts are all 0 has no prices;
 *   2  any unit the caller uses, converted by the one shared converter (never by her);
 *   3  "I don't know" is an answer;
 *   4  an unusual value is checked once, from the configuration or a generic bound;
 *   5  an estimate asked for by email waits for an address, and the call is not ended on it or mid-sentence;
 *   6  the call itself, as a regression case for the results' checks and the referee.
 */
import { describe, expect, it, vi } from 'vitest'
import { getRegion, readNumberAnswers, readSpokenQuantity, type QuantityRegion } from '@qolumns/shared'
import type { VoiceBusiness } from '@/lib/assistant/business'
import type { CallEvent } from '@/lib/assistant/calls'
import { PRICE_TO_CONFIRM, notesFromRecord } from '@/lib/assistant/notes'
import { NO_REFEREE_STATE, refereeStep } from '@/lib/assistant/referee'
import { emailSendOutcome, sameSentenceInARow, sizesRefused, zeroPricesSaid, type ToolRecord, type TranscriptEntry } from '@/lib/assistant/results'
import { NO_NOTES } from '@/lib/assistant/session'
import { runTool, servicePriced, typicalPrices, type ToolActions } from '@/lib/assistant/tools'
import { clearGoodbye, endsCutOff, somethingOpen } from '@/lib/assistant/turn-rules'
import { business, call, priced } from './voice-fixture'

const gb: QuantityRegion = { system: 'metric', ukGallon: true }
const us: QuantityRegion = { system: 'imperial' }

/** A UK business with one service asked in metres, as on the call (its names are made up) */
function ukBusiness(rules: unknown): Partial<VoiceBusiness> {
  const uk = getRegion('GB')
  const base = business().services[0]!
  return {
    region: 'GB',
    locale: uk.locale,
    currency: 'GBP',
    services: [
      {
        ...base,
        id: 'svc_w',
        name: 'Service W',
        rules,
        row: { id: 'svc_w', name: 'Service W', media_config: { minPhotos: 1 }, expected_signals: [{ signalKey: 'height', unit: 'm', envelope: { absoluteMin: 1, absoluteMax: 6 } }] },
        fields: [
          { fieldId: 'count', type: 'number', label: 'How many?', required: true },
          { fieldId: 'height', type: 'number', label: 'Height (m)', required: false, mapsToSignal: 'height' },
          { fieldId: 'width', type: 'number', label: 'Width (m)', required: false },
        ],
      },
    ],
  }
}
const PRICED = { baseFee: 0, workSteps: [{ id: 'w', name: 'Work', costType: 'per_unit', defaultCost: 12 }] }
const ZERO = { baseFee: 0, workSteps: [], minimumCharge: 0, addons: [], multipliers: [] }
const deps = (price = vi.fn(async () => priced({ currency: 'GBP', total: 300, subtotal: 300 }))) => ({ price, actions: {} as ToolActions, allow: { estimates: true, bookings: true } })

describe('T-234 1: never a zero or empty price', () => {
  it('a service whose amounts are all 0 has no prices: no figure, the team prices it, nothing asked of the engine', async () => {
    const b = ukBusiness(ZERO)
    expect(servicePriced(b.services![0]!)).toBe(false)
    expect(servicePriced(ukBusiness(PRICED).services![0]!)).toBe(true)
    const d = deps()
    const out = await runTool(call({ business: b }), 'get_estimate', { serviceId: 'svc_w', answers: [{ questionId: 'count', value: '20' }] }, d)
    expect(d.price).not.toHaveBeenCalled()
    expect(out).toMatchObject({ ok: true, result: { status: 'NO PRICE' }, change: { notes: { needsPrice: ['Service W'] } } })
    expect(JSON.stringify(out)).not.toMatch(/£|\b0\.00\b|zero pounds/i)
    expect((out as { engine?: unknown }).engine).toBeUndefined()
    // and no typical price either
    expect((await typicalPrices({ ...business(), ...b } as VoiceBusiness, d)).missing).toEqual([{ serviceId: 'svc_w', why: 'no_price' }])
  })

  it('a priced service the engine prices at 0 gives no price; the notes say "To be confirmed by the team"', async () => {
    const zero = vi.fn(async () => priced({ currency: 'GBP', total: 0, subtotal: 0, lines: [] }))
    const out = await runTool(call({ business: ukBusiness(PRICED) }), 'get_estimate', { serviceId: 'svc_w', answers: [{ questionId: 'count', value: '20' }] }, deps(zero))
    expect(out).toMatchObject({ ok: true, result: { status: 'NO PRICE' } })
    const events: CallEvent[] = [{ at: '', kind: 'estimate', text: 'Service W', data: { total: null, needsPrice: true } }, { at: '', kind: 'estimate', text: 'Old call', data: { total: 0 } }]
    const notes = notesFromRecord(events, null, { currency: 'GBP', locale: 'en-GB' })
    expect(notes.prices).toEqual([`Service W: ${PRICE_TO_CONFIRM}`, `Old call: ${PRICE_TO_CONFIRM}`])
    expect(notes.nextStep).toBe('Work out their price and get back to them.')
  })
})

describe('T-234 2: any unit, one converter', () => {
  it("the ticket's cases", () => {
    const m = (said: unknown, unit: string, region = gb) => readSpokenQuantity(said, { unit }, region)
    expect(m('8 ft', 'm')).toMatchObject({ ok: true, value: 2.44 })
    expect(m('8\'6"', 'm')).toMatchObject({ ok: true, value: 2.59 })
    expect(m('10 by 12 ft', 'sqm')).toMatchObject({ ok: true, value: 11.15 })
    expect((m('30 sq m', 'sq ft', us) as { value: number }).value).toBeCloseTo(322.9, 1)
    expect(m('two and a half metres', 'm')).toMatchObject({ ok: true, value: 2.5 })
    expect(m('gibberish', 'm')).toMatchObject({ ok: false, why: 'not_a_number', ask: expect.stringContaining('Ask the caller for a number') })
    expect(m('10 by 12', 'm')).toMatchObject({ ok: false, why: 'which_side' })
    expect(m('5 gallons', 'l')).toMatchObject({ value: 22.73 })
    expect(m('5 gallons', 'l', us)).toMatchObject({ value: 18.93 })
  })

  it('her tool takes what the caller said, unit and all; the form reads the same way', async () => {
    const d = deps()
    const out = await runTool(call({ business: ukBusiness(PRICED) }), 'get_estimate', { serviceId: 'svc_w', answers: [{ questionId: 'count', value: 'twenty' }, { questionId: 'height', value: '8 ft' }] }, d)
    expect((d.price.mock.calls[0] as unknown[])[0]).toMatchObject({ answers: [{ fieldId: 'count', value: 20 }, { fieldId: 'height', value: 2.44 }] })
    expect(out).toMatchObject({ ok: true, result: { sizes: ['Height: 2.44 m'] } })
    const fields = [{ fieldId: 'h', label: 'Height (m)', type: 'number' }, { fieldId: 't', label: 'Notes', type: 'text' }]
    expect(readNumberAnswers([{ fieldId: 'h', value: '8 ft' }, { fieldId: 't', value: '8 ft' }, { fieldId: 'h', value: 'no idea' }], fields, gb)).toEqual([{ fieldId: 'h', value: 2.44 }, { fieldId: 't', value: '8 ft' }, { fieldId: 'h', value: 'no idea' }])
  })
})

describe('T-234 3 and 4: "I don\'t know", and an unusual value checked once', () => {
  it('an optional answer not known is left out; a needed one is asked once more, then noted for the team', async () => {
    const d = deps()
    const left = await runTool(call({ business: ukBusiness(PRICED) }), 'get_estimate', { serviceId: 'svc_w', answers: [{ questionId: 'count', value: '4' }, { questionId: 'width', value: "I don't know. Just a standard." }] }, d)
    expect(left).toMatchObject({ ok: true, result: { leftOut: ['Width (m)'] } })
    const needed = await runTool(call({ business: ukBusiness(PRICED) }), 'get_estimate', { serviceId: 'svc_w', answers: [{ questionId: 'count', value: 'not sure' }] }, d)
    expect(needed).toMatchObject({ ok: false, code: 'MISSING_ANSWERS', message: expect.stringContaining('Ask once more in different, plain words') })
  })

  it('outside the configured range: "Is that 8 feet?" once; confirmed, it is used as given', async () => {
    const d = deps()
    const ask = (confirmed?: boolean) => runTool(call({ business: ukBusiness(PRICED) }), 'get_estimate', { serviceId: 'svc_w', answers: [{ questionId: 'count', value: '4' }, { questionId: 'height', value: '8', ...(confirmed && { confirmed }) }] }, d)
    expect(await ask()).toMatchObject({ ok: false, code: 'CHECK_VALUE', message: expect.stringContaining('"Is that 8 feet?"') })
    expect(d.price).not.toHaveBeenCalled()
    expect(await ask(true)).toMatchObject({ ok: true })
    expect((d.price.mock.calls[0] as unknown[])[0]).toMatchObject({ answers: [{ fieldId: 'count', value: 4 }, { fieldId: 'height', value: 8 }] })
    expect(readSpokenQuantity('20', { bounds: { min: 1, max: 12 } }, gb)).toMatchObject({ ok: true, check: 'Just to check, 20?' })
  })
})

describe('T-234 5: an estimate asked for by email with no address', () => {
  const noEmail = { contact: { name: 'Sam', email: null, phone: '+44 7700 900123' }, notes: { ...NO_NOTES, estimates: [{ service: 'Service W', total: 300, say: 'three hundred pounds' }], last: { serviceId: 'svc_w', answers: [] } } }
  it('she asks for it; end_call is refused until it has gone (or a call back is arranged)', async () => {
    const asked = await runTool(call({ session: noEmail }), 'send_estimate', {}, deps())
    expect(asked).toMatchObject({ ok: true, result: { status: 'EMAIL NEEDED' }, change: { notes: { sendPending: true } } })
    const pending = { ...noEmail, notes: { ...noEmail.notes, sendPending: true } }
    expect(await runTool(call({ session: pending }), 'end_call', { reason: 'finished' }, deps())).toMatchObject({ ok: false, code: 'SEND_PENDING' })
    expect(await runTool(call({ session: pending }), 'end_call', { reason: 'abusive' }, deps())).toMatchObject({ ok: true, end: 'abusive' })
    expect(await runTool(call({ session: { ...pending, notes: { ...pending.notes, callBack: true } } }), 'end_call', { reason: 'finished' }, deps())).toMatchObject({ ok: true })
    const events: CallEvent[] = [{ at: '', kind: 'estimate', text: 'Service W', data: { total: 300 } }, { at: '', kind: 'email_needed', text: 'Service W' }]
    expect(notesFromRecord(events, null, { currency: 'GBP', locale: 'en-GB' }).nextStep).toMatch(/^Email address needed/)
  })

  it('a goodbye followed by a request, or her line cut off, keeps the call open', () => {
    expect(clearGoodbye('Oh, thank you. Bye. Send me the Send me an email.')).toBe(false)
    expect(clearGoodbye('Bye, thanks a lot!')).toBe(true)
    expect(clearGoodbye("That's all, have a good day.")).toBe(true)
    expect(endsCutOff('To email you the estimate,')).toBe(true)
    expect(endsCutOff('Goodbye.')).toBe(false)
    expect(somethingOpen([{ who: 'her', text: 'To email you the estimate,' }])).toBe(true)
  })
})

describe('T-234 6: the 6 Dec 2026 call as a regression case', () => {
  // the call's own lines, as transcribed (names left out)
  const transcript: TranscriptEntry[] = [
    { who: 'her', at: 48, text: 'Thank you. And what is the approximate height of the walls in metres?' },
    { who: 'caller', at: 53.7, text: '8 ft' },
    { who: 'her', at: 54.2, text: 'Could you please provide the height of the walls in metres?' },
    { who: 'caller', at: 92.2, text: "I don't know. Just a standard." },
    { who: 'her', at: 92.6, text: "I'm afraid I cannot use a standard measurement, I need the approximate total width of the walls in metres for the estimate." },
    { who: 'her', at: 101.1, text: "I'm afraid I cannot use a standard measurement, I need the approximate total width of the walls in metres for the estimate." },
    { who: 'her', at: 141.2, text: 'For the wallpaper hanging, we estimate zero pounds, but please note that wallpaper removal isn\'t included.' },
    { who: 'caller', at: 168, text: 'Oh, thank you. Bye. Send me the Send me an email.' },
    { who: 'her', at: 168.3, text: 'To email you the estimate,' },
  ]
  const tools: ToolRecord[] = [
    { at: 54, name: 'get_estimate', args: { serviceId: 's', answers: [{ questionId: 'h', value: '8 ft' }] }, ok: false, response: { error: '"Height (m)" needs a number. If the caller was vague, ask them for a number.' }, ms: 40 },
    { at: 169, name: 'send_estimate', args: {}, ok: true, response: { status: 'EMAIL NEEDED' }, ms: 30 },
  ]

  it('the checks find what went wrong: £0 said, "8 ft" turned down, a sentence twice in a row, the email neither sent nor explained', () => {
    expect(zeroPricesSaid(transcript).length).toBeGreaterThan(0)
    expect(sizesRefused(tools)).toEqual(['8 ft'])
    expect(sameSentenceInARow(transcript)).toHaveLength(1)
    expect(emailSendOutcome({ tools })).toEqual({ asked: true, sent: false, captured: false, reasonRecorded: false })
    // fixed: the same call now captures the address and sends
    const fixed = [...tools, { at: 175, name: 'update_contact', args: { field: 'email', value: 'x' }, ok: true, response: {}, ms: 20 }, { at: 180, name: 'send_estimate', args: {}, ok: true, response: { status: 'sent' }, ms: 30 }]
    expect(emailSendOutcome({ tools: fixed })).toMatchObject({ sent: true, captured: true })
  })

  it('the referee no longer ends this call on "Bye. Send me an email."', () => {
    const turn = transcript[7]!.text
    const step = refereeStep(NO_REFEREE_STATE, 'goodbye', { turn, earlier: transcript.slice(0, 7).map((t) => ({ who: t.who, text: t.text })) })
    expect(step.action).toEqual({ kind: 'check' })
    // and a send waiting for an address holds it open, as a running tool does
    expect(refereeStep(NO_REFEREE_STATE, 'goodbye', { turn: 'Bye!', earlier: [], busy: true }).action).toEqual({ kind: 'check' })
  })
})
