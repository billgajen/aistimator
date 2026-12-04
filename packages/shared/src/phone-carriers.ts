/**
 * T-230: how a business sends its calls to Murph, phone company by phone company. ONE data file: the
 * code that turns each kind of forwarding on, the one that turns it off and the one that checks it,
 * with the page each was read on. Pure and client-safe.
 *
 * `confirmed: true` only where the code was read on the phone company's own page (Dec 2026). Every
 * other code is the standard network code, or one reported by others, and the app says "check with
 * your phone company" beside it. `{n}` is the Murph number, written as the company wants it (`format`).
 *
 * The kinds: all (every call), noAnswer (not picked up), busy (on another call), unreachable (phone
 * off or no signal), conditional (the last three in one code).
 */
import { dialForm, type DialFormat } from './phone-numbers'
import type { ForwardingNeed } from './phone-rules'
import { ASSISTANT_NAME } from './assistant'

export type ForwardKind = 'all' | 'noAnswer' | 'busy' | 'unreachable' | 'conditional'

export interface CarrierCode {
  on: string
  off: string
  check: string | null
  /** Read on the company's own page */
  confirmed: boolean
}

export interface Carrier {
  id: string
  name: string
  country: 'US' | 'CA' | 'GB'
  format: DialFormat
  codes: Partial<Record<ForwardKind, CarrierCode>>
  /** Where the codes (or the absence of any) were read */
  source: string
  /** Set in the company's app or website, or the phone's menu, rather than by code */
  elsewhere?: string
  /** The company offers no forwarding at all */
  unavailable?: string
  /** One plain line the business should know (a charge, voicemail getting in the way) */
  note?: string
}

const gsm = (prefix: '*' | '**', confirmed: boolean, offPrefix: '#' | '##' = '##'): Partial<Record<ForwardKind, CarrierCode>> => ({
  all: { on: `${prefix}21*{n}#`, off: `${offPrefix}21#`, check: '*#21#', confirmed },
  noAnswer: { on: `${prefix}61*{n}#`, off: `${offPrefix}61#`, check: '*#61#', confirmed },
  busy: { on: `${prefix}67*{n}#`, off: `${offPrefix}67#`, check: '*#67#', confirmed },
  unreachable: { on: `${prefix}62*{n}#`, off: `${offPrefix}62#`, check: '*#62#', confirmed },
  conditional: { on: '**004*{n}#', off: '##004#', check: null, confirmed: false },
})

const unconfirmed = (codes: Partial<Record<ForwardKind, CarrierCode>>) => Object.fromEntries(Object.entries(codes).map(([k, c]) => [k, { ...c, confirmed: false }])) as Partial<Record<ForwardKind, CarrierCode>>

const star = (confirmed: boolean) => ({
  all: { on: '*72{n}', off: '*73', check: null, confirmed },
})

export const CARRIERS: readonly Carrier[] = [
  // ---- United States ----
  {
    id: 'att', name: 'AT&T', country: 'US', format: 'ten',
    codes: { ...unconfirmed(gsm('**', false)), all: { on: '*21*{n}#', off: '#21#', check: '*#21#', confirmed: true } },
    source: 'https://www.att.com/device-support/article/wireless/KM1320467/',
    note: 'AT&T publishes the code for all calls; the others are the standard network codes.',
  },
  {
    id: 'verizon', name: 'Verizon', country: 'US', format: 'ten',
    codes: { ...star(true), noAnswer: { on: '*71{n}', off: '*73', check: null, confirmed: true }, busy: { on: '*71{n}', off: '*73', check: null, confirmed: true }, conditional: { on: '*71{n}', off: '*73', check: null, confirmed: true } },
    source: 'https://www.verizon.com/support/how-to-use-call-forwarding',
    note: '*71 sends both the calls you do not answer and the calls while you are on another call: Verizon has no code for only one of them. Forwarded calls use your plan minutes.',
  },
  { id: 'tmobile', name: 'T-Mobile', country: 'US', format: 'one_ten', codes: unconfirmed(gsm('**', false)), source: 'https://www.t-mobile.com/support/plans-features/self-service-short-codes' },
  {
    id: 'uscellular', name: 'UScellular', country: 'US', format: 'ten',
    codes: { all: { on: '*72{n}', off: '*720', check: null, confirmed: false }, noAnswer: { on: '*92{n}', off: '*920', check: null, confirmed: false }, busy: { on: '*90{n}', off: '*900', check: null, confirmed: false } },
    source: 'https://www.androidpolice.com/how-to-forward-number-every-us-carrier/',
    note: 'UScellular is now part of T-Mobile. If these codes do not work, choose T-Mobile.',
  },
  { id: 'cricket', name: 'Cricket Wireless', country: 'US', format: 'ten', codes: unconfirmed(gsm('**', false)), source: 'https://support.800.com/en-us/hc/articles/47188674381325-call-forwarding-codes-by-mobile-carrier', elsewhere: 'Or on the phone: Phone › Settings › Call forwarding.' },
  { id: 'metro', name: 'Metro by T-Mobile', country: 'US', format: 'one_ten', codes: unconfirmed(gsm('**', false)), source: 'https://www.metrobyt-mobile.com/terms-and-conditions', note: 'Metro may charge a forwarded call as a second call.' },
  {
    id: 'visible', name: 'Visible', country: 'US', format: 'ten',
    codes: { ...star(true), noAnswer: { on: '*71{n}', off: '*73', check: null, confirmed: false }, busy: { on: '*71{n}', off: '*73', check: null, confirmed: true }, conditional: { on: '*71{n}', off: '*73', check: null, confirmed: true } },
    source: 'https://www.visible.com/content/value/visible/en/help/about-visible/plan-features.html',
    note: '*71 sends calls while you are on another call and, on its network, calls you do not answer: there is no code for only one of them.',
  },
  { id: 'mint', name: 'Mint Mobile', country: 'US', format: 'ten', codes: unconfirmed(gsm('**', false)), source: 'https://www.mintmobile.com/help/how-to-turn-on-off-call-forwarding/', note: "Mint's Scam Screener does not work while forwarding is on." },
  {
    id: 'googlefi', name: 'Google Fi', country: 'US', format: 'ten', codes: {},
    source: 'https://support.google.com/fi/answer/6201380?hl=en',
    elsewhere: 'In the Google Fi app or at fi.google.com: Phone settings › Call forwarding › Always forward, and enter the number.',
    note: 'Google Fi forwards every call or none: it has no setting for only the calls you do not answer.',
  },
  {
    id: 'xfinity', name: 'Xfinity Mobile', country: 'US', format: 'ten',
    codes: { ...star(true), noAnswer: { on: '*71{n}', off: '*73', check: null, confirmed: true } },
    source: 'https://www.xfinity.com/support/articles/how-to-use-call-forwarding',
    note: 'Xfinity Mobile forwards all calls, or only the calls you do not answer: it has no code for calls while you are on another call.',
  },
  {
    id: 'spectrum', name: 'Spectrum Mobile', country: 'US', format: 'ten',
    codes: { all: { on: '*72{n}', off: '*73', check: null, confirmed: false }, noAnswer: { on: '*71{n}', off: '*73', check: null, confirmed: false }, busy: { on: '*71{n}', off: '*73', check: null, confirmed: false }, conditional: { on: '*71{n}', off: '*73', check: null, confirmed: false } },
    source: 'https://www.spectrum.net/support/mobile/spectrum-mobile-call-forwarding',
    note: '*71 sends both busy and missed calls. You can also set it in your Spectrum account: Mobile › your line › Call Forwarding.',
  },
  {
    id: 'us-landline', name: 'Landline (home or office phone)', country: 'US', format: 'ten',
    codes: { all: { on: '*72{n}', off: '*73', check: null, confirmed: true }, noAnswer: { on: '*92{n}', off: '*93', check: null, confirmed: true }, busy: { on: '*90{n}', off: '*91', check: null, confirmed: true } },
    source: 'https://www.verizon.com/support/consumer/homephone/calling-features/star-codes-other-features',
    note: 'Home phone companies differ: these are the common codes. AT&T home phone turns on busy and no-answer forwarding only by calling 800.288.2020.',
  },
  // ---- Canada ----
  {
    id: 'rogers', name: 'Rogers', country: 'CA', format: 'ten',
    codes: { ...gsm('*', true), conditional: { on: '**004*{n}#', off: '##004#', check: null, confirmed: false } },
    source: 'https://www.rogers.com/support/mobility/use-call-forwarding',
    note: 'Forwarding the calls you do not answer works only without Rogers voicemail on the line: ask Rogers to remove it. All calls works either way.',
  },
  {
    id: 'fido', name: 'Fido', country: 'CA', format: 'ten', codes: gsm('*', true), source: 'https://www.fido.ca/support/mobility/call-forwarding',
    note: 'Forwarding the calls you do not answer works only without Fido voicemail. Forwarded minutes are charged per use unless you have the Call Forwarding add-on.',
  },
  { id: 'bell', name: 'Bell', country: 'CA', format: 'ten', codes: unconfirmed(gsm('*', false)), source: 'https://support.bell.ca/mobility/rate_plans_features/how_to_use_call_forwarding_on_my_mobile_phone', elsewhere: 'Bell shows the steps on the phone: Call settings › Call forwarding.', note: 'Bell charges forwarded calls by the minute (about 25¢) unless you add the forwarding option.' },
  { id: 'virginplus', name: 'Virgin Plus', country: 'CA', format: 'ten', codes: unconfirmed(gsm('*', false)), source: 'https://www.virginplus.ca/en/support/faq.html?q=how-to-use-calling-features', elsewhere: 'Virgin Plus shows the steps on the phone: Call settings › Call forwarding.', note: 'Virgin Plus charges forwarded calls at 25¢ a minute.' },
  { id: 'telus', name: 'Telus', country: 'CA', format: 'ten', codes: { ...unconfirmed(gsm('*', false, '#')), conditional: undefined }, source: 'https://www.telus.com/en/support/article/call-forward-mobile', note: 'Not available on Telus prepaid.' },
  { id: 'koodo', name: 'Koodo', country: 'CA', format: 'ten', codes: { ...unconfirmed(gsm('*', false, '#')), conditional: undefined }, source: 'https://www.koodomobile.com/en/help/call-forwarding', note: 'Koodo may need the Call Forwarding add-on, in Self Serve.' },
  { id: 'freedom', name: 'Freedom Mobile', country: 'CA', format: 'ten', codes: { ...gsm('*', true, '#'), conditional: { on: '**004*{n}#', off: '##004#', check: null, confirmed: false } }, source: 'https://www.freedommobile.ca/en-CA/support/about-call-control', note: 'Free within the Freedom and Nationwide networks.' },
  { id: 'videotron', name: 'Videotron', country: 'CA', format: 'ten', codes: unconfirmed(gsm('*', false)), source: 'https://heyjodie.com/en-ca/call-forwarding/videotron/', elsewhere: 'Videotron shows the steps on the phone: Call settings › Call forwarding.' },
  { id: 'publicmobile', name: 'Public Mobile', country: 'CA', format: 'ten', codes: unconfirmed(gsm('*', false)), source: 'https://www.publicmobile.ca/en/get-help/articles/call-forwarding', note: 'Dial the codes while on the Public Mobile network in Canada.' },
  { id: 'chatr', name: 'Chatr', country: 'CA', format: 'ten', codes: unconfirmed(gsm('*', false)), source: 'https://heyjodie.com/en-ca/call-forwarding/chatr/', note: 'Forwarding the calls you do not answer may need Chatr voicemail removed.' },
  { id: 'lucky', name: 'Lucky Mobile', country: 'CA', format: 'ten', codes: {}, source: 'https://www.luckymobile.ca/support/plans-add-ons/calling-features', unavailable: `Lucky Mobile does not offer call forwarding. Use your ${ASSISTANT_NAME} number as your business number instead, or move to another phone company.` },
  {
    id: 'sasktel', name: 'SaskTel', country: 'CA', format: 'ten',
    codes: { ...gsm('*', true), conditional: { on: '*004*{n}#', off: '##004#', check: '*#004#', confirmed: true } },
    source: 'https://support.sasktel.com/app/answers/detail/a_id/11035/~/using-wireless-call-forward-features',
    note: 'SaskTel needs a Call Forward add-on on the line before the codes work.',
  },
  // ---- United Kingdom (offered once UK numbers are switched on) ----
  { id: 'ee', name: 'EE', country: 'GB', format: 'plus', codes: unconfirmed(gsm('**', false)), source: 'https://business.ee.co.uk/help/ee-getting-started/manage-call-diverts/', elsewhere: 'Or call 150 and choose the call divert options.', note: "EE charges diverted calls at your plan's call rate." },
  { id: 'o2', name: 'O2', country: 'GB', format: 'plus', codes: unconfirmed(gsm('**', false)), source: 'https://o2.co.uk/help/phones-sims-and-devices/apple/iphone-16-ios-18/basic-settings/cancel-all-diverts', elsewhere: 'O2 may ask you to set diverts in the My O2 app or online instead.', note: 'O2 charges calls diverted to numbers other than O2 Voicemail.' },
  { id: 'vodafone', name: 'Vodafone', country: 'GB', format: 'plus', codes: { ...gsm('**', true), conditional: { on: '**004*{n}#', off: '##004#', check: null, confirmed: false } }, source: 'https://www.vodafone.co.uk/support/articles/how-do-i-manage-call-diverts----d0f09e55-4aae-4adc-89b0-5ee77d7b7111', note: 'On Pay as you go, Vodafone diverts calls only to voicemail.' },
  { id: 'three', name: 'Three', country: 'GB', format: 'plus', codes: unconfirmed(gsm('**', false)), source: 'https://en.wikipedia.org/wiki/Call_forwarding', elsewhere: "If the codes do not work: the phone's own setting (Call Forwarding), or call Three on 333." },
  { id: 'giffgaff', name: 'giffgaff', country: 'GB', format: 'plus', codes: { ...gsm('**', true, '#'), conditional: undefined }, source: 'https://help.giffgaff.com/en/articles/240687-how-to-set-up-call-forwarding', note: "giffgaff takes forwarded calls from your credit unless you're on a plan. Its current help no longer lists the codes: these are from its earlier page." },
  { id: 'tesco', name: 'Tesco Mobile', country: 'GB', format: 'plus', codes: {}, source: 'https://www.tescomobile.com/help/device-help/using-voicemail', unavailable: `Tesco Mobile says call forwarding is not available on its network. Use your ${ASSISTANT_NAME} number as your business number instead.` },
  { id: 'sky', name: 'Sky Mobile', country: 'GB', format: 'plus', codes: unconfirmed(gsm('**', false)), source: 'https://en.wikipedia.org/wiki/Call_forwarding' },
  { id: 'bt-mobile', name: 'BT Mobile', country: 'GB', format: 'plus', codes: { ...gsm('**', true), conditional: { on: '**004*{n}#', off: '##004#', check: null, confirmed: false } }, source: 'https://business.bt.com/help/article/bt-mobile/mobile-features/set-up-call-divert-mobile/' },
  { id: 'id-mobile', name: 'iD Mobile', country: 'GB', format: 'plus', codes: unconfirmed(gsm('**', false)), source: 'https://en.wikipedia.org/wiki/Call_forwarding', elsewhere: "iD Mobile says diverts are set on the phone: its Call Forwarding setting." },
  { id: 'lebara', name: 'Lebara', country: 'GB', format: 'plus', codes: unconfirmed(gsm('**', false)), source: 'https://devicehelp.lebara.co.uk/', note: 'Some say Lebara does not divert to other numbers: check with Lebara.' },
  { id: 'voxi', name: 'VOXI', country: 'GB', format: 'plus', codes: unconfirmed(gsm('**', false)), source: 'https://en.wikipedia.org/wiki/Call_forwarding', note: 'VOXI may not offer call forwarding: check with VOXI before relying on it.' },
  {
    id: 'bt-landline', name: 'BT landline', country: 'GB', format: 'national',
    codes: { all: { on: '*21*{n}#', off: '#21#', check: '*#21#', confirmed: true }, noAnswer: { on: '*61*{n}#', off: '#61#', check: '*#61#', confirmed: true }, busy: { on: '*67*{n}#', off: '#67#', check: '*#67#', confirmed: true } },
    source: 'https://www.bt.com/help/landline/calling-features-and-security/all-about-call-diversion',
    note: 'Call Diversion comes with BT Home Phone. Diverted calls are charged at the standard rate, or from your call package.',
  },
  {
    id: 'virgin-landline', name: 'Virgin Media landline', country: 'GB', format: 'national',
    codes: { all: { on: '*21*{n}#', off: '#21#', check: '*#21#', confirmed: true } },
    source: 'https://www.virginmedia.com/help/landline/set-up-call-diversion',
    note: 'Virgin Media adds Call Divert to the line first (£2.25 a month: call them), and it diverts all calls only. In a "red" area (dial 1765 to hear yours) the code is *70 then the number, and #70 to stop.',
  },
]

/** "Other, or not listed": the standard network codes, for each country */
export const OTHER_CARRIER: Record<'US' | 'CA' | 'GB', Carrier> = {
  US: { id: 'other', name: 'Other, or not listed', country: 'US', format: 'ten', codes: unconfirmed(gsm('**', false)), source: 'https://en.wikipedia.org/wiki/Call_forwarding', note: 'These are the standard codes most mobile companies use. Some (often landlines) use *72 then the number to forward all calls, and *73 to stop.' },
  CA: { id: 'other', name: 'Other, or not listed', country: 'CA', format: 'ten', codes: unconfirmed(gsm('**', false)), source: 'https://en.wikipedia.org/wiki/Call_forwarding', note: 'These are the standard codes most mobile companies use. Some (often landlines) use *72 then the number to forward all calls, and *73 to stop.' },
  GB: { id: 'other', name: 'Other, or not listed', country: 'GB', format: 'plus', codes: { ...unconfirmed(gsm('**', false)), conditional: { on: '**004*{n}#', off: '##004#', check: null, confirmed: false } }, source: 'https://en.wikipedia.org/wiki/Call_forwarding', note: 'These are the standard codes UK mobile networks use. ##002# cancels every divert.' },
}

export const carriersOf = (country: string | null): Carrier[] => [...CARRIERS.filter((c) => c.country === country), ...(country === 'US' || country === 'CA' || country === 'GB' ? [OTHER_CARRIER[country]] : [])]

export const carrierById = (country: string | null, id: string): Carrier | null => carriersOf(country).find((c) => c.id === id) ?? null

/** A code with the Murph number in it, as the company wants it written */
export function carrierCode(template: string, carrier: Pick<Carrier, 'format'>, murphNumber: string): string {
  return template.replace('{n}', dialForm(murphNumber, carrier.format))
}

export interface ForwardStep {
  kind: ForwardKind
  on: string
  off: string
  check: string | null
  confirmed: boolean
}

/**
 * The codes a business dials for what its choices need, with the Murph number in them. One step per
 * distinct code. `missing`: a kind the company has no code for (the choice cannot be made with this
 * company), in plain words.
 */
export function forwardSteps(carrier: Carrier, need: ForwardingNeed, murphNumber: string): { steps: ForwardStep[]; missing: string | null } {
  const c = carrier.codes
  // one code for both when the company has one, unless it confirms the separate codes and not the combined one
  const combined = Boolean(c.conditional && (c.conditional.confirmed || !c.noAnswer || !c.busy || !(c.noAnswer.confirmed && c.busy.confirmed)))
  const kinds: ForwardKind[] =
    need === 'all' ? ['all'] : need === 'conditional' ? (combined ? ['conditional'] : ['noAnswer', 'busy', 'unreachable']) : need === 'noAnswer' ? ['noAnswer', 'unreachable'] : ['busy']
  const required: ForwardKind[] = need === 'all' ? ['all'] : need === 'conditional' ? (combined ? ['conditional'] : ['noAnswer', 'busy']) : need === 'noAnswer' ? ['noAnswer'] : ['busy']
  const lacking = required.filter((k) => !c[k])
  const words: Record<ForwardKind, string> = { all: 'all calls', noAnswer: 'calls you do not answer', busy: 'calls while you are on another call', unreachable: 'calls when your phone is off', conditional: 'calls you do not answer' }
  const missing = carrier.unavailable ?? (lacking.length > 0 && !(need === 'all' && carrier.elsewhere) ? `${carrier.name} has no code to forward only ${lacking.map((k) => words[k]).join(' or ')}.` : null)
  const seen = new Set<string>()
  const steps: ForwardStep[] = []
  for (const kind of kinds) {
    const code = c[kind]
    if (!code || seen.has(code.on)) continue
    seen.add(code.on)
    steps.push({ kind, on: carrierCode(code.on, carrier, murphNumber), off: code.off, check: code.check, confirmed: code.confirmed })
  }
  return { steps, missing }
}
