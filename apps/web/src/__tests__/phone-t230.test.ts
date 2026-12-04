/**
 * T-230: only what the ticket asks for in unit tests: number formatting, the call-rule mapping (each
 * choice to the forwarding code and to Murph's own rule, and the choices that cannot work), and
 * number reuse and release (spare numbers first; a trial's number goes before its next charge).
 */
import { describe, expect, it } from 'vitest'
import {
  CARRIERS,
  PHONE_TAKES,
  callDecision,
  carriersOf,
  checkRules,
  dialForm,
  forwardSteps,
  inCustomTimes,
  knownE164,
  modeOfRules,
  numberAreaCode,
  phoneDisplay,
  planOf,
  rulesOfMode,
  rulesOfRow,
  takeStates,
  toE164,
  ukE164,
  type PhoneRules,
} from '@qolumns/shared'
import { nextChargeAfter, pickSpare, releaseDue, trialEndsAt } from '@/lib/phone/lines'

const US = '+19205550123'
const UK_LONDON = '+442084325794'
const UK_MOBILE = '+447700900123'
const keep = (...takes: PhoneRules['takes']): PhoneRules => ({ path: 'keep', takes, custom: takes.includes('custom') ? { from: '22:00', to: '07:00' } : null })
const own = (...takes: PhoneRules['takes']): PhoneRules => ({ path: 'own', takes, custom: takes.includes('custom') ? { from: '22:00', to: '07:00' } : null })

describe('T-230 numbers: what people type, saved as one form, shown in the country\'s way', () => {
  it('US and Canada: any common way of writing it', () => {
    for (const typed of ['(920) 555-0123', '920.555.0123', '1-920-555-0123', '+1 920 555 0123', ' 9205550123 ']) expect(toE164(typed, 'US'), typed).toBe(US)
    expect(toE164('+1 416 555 0123', 'CA')).toBe('+14165550123')
    for (const not of ['555-0123', '+44 20 8432 5794', '920555012', 'call me', '']) expect(toE164(not, 'US'), not).toBeNull()
  })

  it('the UK: national (0…) or international (+44, 0044), with or without the (0)', () => {
    for (const typed of ['020 8432 5794', '+44 20 8432 5794', '+44 (0)20 8432 5794', '0044 20 8432 5794', '02084325794']) expect(ukE164(typed), typed).toBe(UK_LONDON)
    expect(toE164('07700 900123', 'GB')).toBe(UK_MOBILE)
    for (const not of ['0208 432', '+1 920 555 0123', '12345678901', '']) expect(toE164(not, 'GB'), not).toBeNull()
  })

  it('shown with the country code and spaced as each country does', () => {
    expect(phoneDisplay(US)).toBe('+1 920 555 0123')
    expect(phoneDisplay(UK_LONDON)).toBe('+44 20 8432 5794')
    expect(phoneDisplay(UK_MOBILE)).toBe('+44 7700 900123')
    expect(phoneDisplay(null)).toBe('')
  })

  it('a number from the network is read in its own country; the area code picks a local number', () => {
    expect(knownE164('+19205550123')).toBe(US)
    expect(knownE164('+442084325794')).toBe(UK_LONDON)
    expect(knownE164('+33123456789')).toBeNull()
    expect(numberAreaCode(US)).toBe('920')
    expect(numberAreaCode(UK_LONDON)).toBe('20')
    expect(numberAreaCode('+441214960000')).toBe('121')
  })

  it('each phone company gets the Murph number written the way it wants', () => {
    expect(dialForm(US, 'ten')).toBe('9205550123')
    expect(dialForm(US, 'one_ten')).toBe('19205550123')
    expect(dialForm(UK_LONDON, 'plus')).toBe('+442084325794')
    expect(dialForm(UK_LONDON, 'national')).toBe('02084325794')
  })
})

describe('T-230 the call rules: each choice to a forwarding code and to Murph\'s rule', () => {
  it('keeping your number: missed and busy forwarding happen at the phone company; nothing rings first', () => {
    expect(planOf(keep('unanswered', 'busy'))).toMatchObject({ forwarding: 'conditional', ringFirst: 'never', needsRingPhone: false })
    expect(planOf(keep('unanswered')).forwarding).toBe('noAnswer')
    expect(planOf(keep('busy')).forwarding).toBe('busy')
    expect(planOf(keep('all'))).toMatchObject({ forwarding: 'all', ringFirst: 'never', needsRingPhone: false })
  })

  it('a rule by time needs every call forwarded and a second phone, rung first in your own time', () => {
    for (const rules of [keep('after_hours'), keep('custom'), keep('unanswered', 'after_hours'), keep('busy', 'custom')]) {
      expect(planOf(rules), rules.takes.join()).toMatchObject({ forwarding: 'all', ringFirst: 'outside_murph_times', needsRingPhone: true })
    }
    // without "Calls I don't answer" the phone rings long enough for its own voicemail to take the call
    expect(planOf(keep('after_hours')).ringSeconds).toBe(30)
    expect(planOf(keep('unanswered', 'after_hours')).ringSeconds).toBe(18)
  })

  it('the Murph number as your business number: nothing to forward; your phone rings first unless Murph takes every call', () => {
    expect(planOf(own('all'))).toMatchObject({ forwarding: null, ringFirst: 'never', needsRingPhone: false })
    expect(planOf(own('unanswered', 'busy'))).toMatchObject({ forwarding: null, ringFirst: 'always', needsRingPhone: true })
    expect(planOf(own('after_hours'))).toMatchObject({ forwarding: null, ringFirst: 'outside_murph_times', needsRingPhone: true })
  })

  it('choices that cannot work are greyed with a reason; "All calls" greys the rest', () => {
    const noPhone = takeStates(keep('unanswered', 'busy'), { hasRingPhone: false })
    expect(noPhone.after_hours).toMatchObject({ enabled: false })
    expect(noPhone.after_hours.why).toMatch(/second phone/)
    expect(noPhone.custom.enabled).toBe(false)
    expect(noPhone.unanswered.enabled && noPhone.busy.enabled && noPhone.all.enabled).toBe(true)
    expect(takeStates(keep('unanswered', 'busy'), { hasRingPhone: true }).after_hours.enabled).toBe(true)
    const all = takeStates(keep('all'), { hasRingPhone: true })
    for (const t of PHONE_TAKES.filter((x) => x !== 'all')) expect(all[t], t).toMatchObject({ enabled: false, checked: false })
    // the own path without a phone to ring: only "All calls"
    const ownNoPhone = takeStates(own('all'), { hasRingPhone: false })
    expect(ownNoPhone.all.enabled).toBe(true)
  })

  it('nothing is saved that would silently not happen', () => {
    expect(checkRules(keep('after_hours'), { hasRingPhone: false })).toMatchObject({ ok: false })
    expect(checkRules(own('unanswered'), { hasRingPhone: false })).toMatchObject({ ok: false })
    expect(checkRules(keep(), { hasRingPhone: true })).toMatchObject({ ok: false })
    expect(checkRules({ path: 'keep', takes: ['custom'], custom: { from: '22:00', to: '22:00' } }, { hasRingPhone: true })).toMatchObject({ ok: false })
    expect(checkRules({ path: 'keep', takes: ['custom'], custom: { from: '25:00', to: '07:00' } }, { hasRingPhone: true })).toMatchObject({ ok: false })
    expect(checkRules({ path: 'nowhere', takes: ['all'] }, { hasRingPhone: true })).toMatchObject({ ok: false })
    // "All calls" with others ticked is saved as "All calls" alone; unknown ticks are dropped
    expect(checkRules({ path: 'keep', takes: ['busy', 'all', 'sometimes'] }, { hasRingPhone: false })).toEqual({ ok: true, rules: keep('all') })
    expect(checkRules(keep('unanswered', 'busy'), { hasRingPhone: false })).toEqual({ ok: true, rules: keep('unanswered', 'busy') })
  })

  it('at call time: Murph in her hours, the business\'s phone first in its own', () => {
    const night = keep('unanswered', 'custom')
    expect(inCustomTimes(night.custom, 23 * 60)).toBe(true)
    expect(inCustomTimes(night.custom, 6 * 60 + 59)).toBe(true)
    expect(inCustomTimes(night.custom, 7 * 60)).toBe(false)
    expect(inCustomTimes({ from: '09:00', to: '12:00' }, 10 * 60)).toBe(true)
    expect(callDecision(night, { openNow: true, minuteOfDay: 23 * 60, hasRingPhone: true })).toEqual({ kind: 'murph' })
    expect(callDecision(night, { openNow: true, minuteOfDay: 12 * 60, hasRingPhone: true })).toEqual({ kind: 'ring_first', seconds: 18 })
    const evenings = keep('after_hours')
    expect(callDecision(evenings, { openNow: false, minuteOfDay: 0, hasRingPhone: true })).toEqual({ kind: 'murph' })
    expect(callDecision(evenings, { openNow: true, minuteOfDay: 0, hasRingPhone: true })).toEqual({ kind: 'ring_first', seconds: 30 })
    // no phone to ring: Murph answers rather than nobody
    expect(callDecision(own('unanswered'), { openNow: true, minuteOfDay: 0, hasRingPhone: false })).toEqual({ kind: 'murph' })
  })

  it('lines saved before T-230 read as the same choices, and the old mode is kept beside the rules', () => {
    expect(rulesOfMode('unanswered')).toEqual(keep('unanswered', 'busy'))
    expect(rulesOfMode('all')).toEqual(keep('all'))
    expect(rulesOfMode('after_hours')).toEqual(keep('unanswered', 'busy', 'after_hours'))
    expect(rulesOfMode('ring_first')).toEqual(own('unanswered', 'busy'))
    expect(rulesOfMode('murph_first')).toEqual(own('all'))
    for (const mode of ['unanswered', 'all', 'after_hours', 'ring_first', 'murph_first']) expect(modeOfRules(rulesOfMode(mode)), mode).toBe(mode)
    expect(rulesOfRow({ rules_json: null, mode: 'all' })).toEqual(keep('all'))
    expect(rulesOfRow({ rules_json: keep('busy'), mode: 'all' })).toEqual(keep('busy'))
  })
})

describe('T-230 the phone companies\' codes', () => {
  it('every company in the three countries, each with "Other, or not listed" last and a source', () => {
    expect(carriersOf('US').map((c) => c.id)).toEqual(['att', 'verizon', 'tmobile', 'uscellular', 'cricket', 'metro', 'visible', 'mint', 'googlefi', 'xfinity', 'spectrum', 'us-landline', 'other'])
    expect(carriersOf('CA')).toHaveLength(13)
    expect(carriersOf('GB').map((c) => c.name)).toEqual(['EE', 'O2', 'Vodafone', 'Three', 'giffgaff', 'Tesco Mobile', 'Sky Mobile', 'BT Mobile', 'iD Mobile', 'Lebara', 'VOXI', 'BT landline', 'Virgin Media landline', 'Other, or not listed'])
    for (const c of [...CARRIERS, ...carriersOf('GB')]) expect(c.source, c.id).toMatch(/^https:\/\//)
    expect(carriersOf('DE')).toEqual([])
  })

  it('the code for the choices, with the Murph number in it; off and check codes beside it', () => {
    const vodafone = carriersOf('GB').find((c) => c.id === 'vodafone')!
    // Vodafone confirms the separate codes and not the combined one: the confirmed ones are given
    const missed = forwardSteps(vodafone, 'conditional', UK_LONDON)
    expect(missed.missing).toBeNull()
    expect(missed.steps.map((s) => s.on)).toEqual(['**61*+442084325794#', '**67*+442084325794#', '**62*+442084325794#'])
    expect(missed.steps.every((s) => s.confirmed)).toBe(true)
    expect(missed.steps[0]).toMatchObject({ off: '##61#', check: '*#61#' })
    const bt = carriersOf('GB').find((c) => c.id === 'bt-landline')!
    expect(forwardSteps(bt, 'all', UK_LONDON).steps[0]).toMatchObject({ on: '*21*02084325794#', off: '#21#', confirmed: true })
    const verizon = carriersOf('US').find((c) => c.id === 'verizon')!
    expect(forwardSteps(verizon, 'all', US).steps[0]!.on).toBe('*729205550123')
    expect(forwardSteps(verizon, 'conditional', US).steps.map((s) => s.on)).toEqual(['*719205550123'])
  })

  it('a company that cannot do what was chosen says so, instead of a code that would not work', () => {
    const xfinity = carriersOf('US').find((c) => c.id === 'xfinity')!
    expect(forwardSteps(xfinity, 'busy', US).missing).toMatch(/no code/)
    const tesco = carriersOf('GB').find((c) => c.id === 'tesco')!
    expect(forwardSteps(tesco, 'all', UK_LONDON)).toMatchObject({ steps: [] })
    expect(forwardSteps(tesco, 'all', UK_LONDON).missing).toMatch(/not available/)
    const fi = carriersOf('US').find((c) => c.id === 'googlefi')!
    expect(forwardSteps(fi, 'all', US).missing).toBeNull()
    expect(forwardSteps(fi, 'noAnswer', US).missing).toMatch(/no code/)
  })
})

describe('T-230 numbers reused and released', () => {
  const VOICE = 'https://qolumns.test/api/phone/voice'
  const held = [
    { sid: 'PN_US_A', number: '+15715206141', voiceUrl: '', smsUrl: '' },
    { sid: 'PN_CA', number: '+15064366440', voiceUrl: 'https://demo.twilio.com/welcome/voice/', smsUrl: 'https://demo.twilio.com/welcome/sms/reply/' },
    { sid: 'PN_GB', number: '+442084325794', voiceUrl: '', smsUrl: '' },
    { sid: 'PN_US_TAKEN', number: '+15103453837', voiceUrl: VOICE, smsUrl: '' },
    { sid: 'PN_US_OTHER_APP', number: '+15105550100', voiceUrl: 'https://elsewhere.test/voice', smsUrl: '' },
    { sid: 'PN_US_LOCAL', number: '+19205550199', voiceUrl: VOICE, smsUrl: '' },
  ]

  it('a spare number in the country first: on no business, pointed nowhere else; the business\'s area code first', () => {
    const taken = new Set(['+15103453837'])
    expect(pickSpare(held, { country: 'US', taken, voiceUrl: VOICE, area: null }).map((s) => s.sid)).toEqual(['PN_US_A', 'PN_US_LOCAL'])
    expect(pickSpare(held, { country: 'US', taken, voiceUrl: VOICE, area: '920' }).map((s) => s.sid)).toEqual(['PN_US_LOCAL', 'PN_US_A'])
    expect(pickSpare(held, { country: 'CA', taken, voiceUrl: VOICE, area: null }).map((s) => s.sid)).toEqual(['PN_CA'])
    expect(pickSpare(held, { country: 'GB', taken, voiceUrl: VOICE, area: null }).map((s) => s.sid)).toEqual(['PN_GB'])
    // a number another app uses, or one on a business, is never given
    expect(pickSpare(held, { country: 'US', taken: new Set(['+15715206141', '+19205550199', '+15103453837']), voiceUrl: VOICE, area: null })).toEqual([])
  })

  it('the next monthly charge falls on the day the number was given, or the month\'s last day', () => {
    expect(nextChargeAfter(new Date('2026-12-04T10:00:00Z'), new Date('2026-12-04T12:00:00Z')).toISOString()).toBe('2027-01-04T10:00:00.000Z')
    expect(nextChargeAfter(new Date('2026-12-04T10:00:00Z'), new Date('2027-01-05T00:00:00Z')).toISOString()).toBe('2027-02-04T10:00:00.000Z')
    expect(nextChargeAfter(new Date('2027-01-31T10:00:00Z'), new Date('2027-02-01T00:00:00Z')).toISOString()).toBe('2027-02-28T10:00:00.000Z')
    expect(trialEndsAt('2026-12-04T10:00:00Z', new Date('2026-12-05T00:00:00Z')).toISOString()).toBe('2027-01-02T10:00:00.000Z')
  })

  it('a trial number is released two days before its next charge, unless a plan with a number was chosen', () => {
    const trial = { trial: true, assigned_at: '2026-12-04T10:00:00Z', created_at: '2026-12-04T10:00:00Z' }
    expect(releaseDue(trial, null, new Date('2027-01-01T10:00:00Z'))).toBe(false)
    expect(releaseDue(trial, null, new Date('2027-01-02T10:00:00Z'))).toBe(true)
    expect(releaseDue(trial, { plan_id: 'plan_us_starter', status: 'active' }, new Date('2027-01-02T10:00:00Z'))).toBe(false)
    expect(releaseDue(trial, { plan_id: 'plan_us_pro', status: 'trialing' }, new Date('2027-01-03T10:00:00Z'))).toBe(false)
    expect(releaseDue(trial, { plan_id: 'plan_us_starter', status: 'canceled' }, new Date('2027-01-02T10:00:00Z'))).toBe(true)
  })

  it('a paid number goes as soon as its business has no plan with a number', () => {
    const paid = { trial: false, assigned_at: '2026-12-04T10:00:00Z', created_at: '2026-12-04T10:00:00Z' }
    expect(releaseDue(paid, { plan_id: 'plan_us_starter', status: 'active' }, new Date('2026-12-10T00:00:00Z'))).toBe(false)
    expect(releaseDue(paid, { plan_id: 'plan_us_starter', status: 'canceled' }, new Date('2026-12-10T00:00:00Z'))).toBe(true)
    expect(releaseDue(paid, null, new Date('2026-12-10T00:00:00Z'))).toBe(true)
  })
})
