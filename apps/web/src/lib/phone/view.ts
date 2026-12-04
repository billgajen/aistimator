/**
 * T-229: what the Phone tab is sent. Pure: from the stored line and where the business stands.
 * Never Twilio's ids, never anything of a call.
 */
import { CARRIERS, DEFAULT_PHONE_MODE, isPhoneMode, phoneDisplay, type PhoneMode, type PhoneTestResult } from '@qolumns/shared'
import { testAsSeen, type LineRow, type PhoneOffer } from './lines'

export interface PhoneView {
  /** offered: "Get my Murph number"; not_country: "coming next"; plan: on Starter and Pro; not_set_up: not yet on this server */
  offer: PhoneOffer
  country: string | null
  /** The business's phone from Settings, as a suggestion for "the number your customers call" */
  businessPhone: string | null
  line: {
    number: string
    display: string
    mode: PhoneMode
    ringPhone: string | null
    ownNumber: string | null
    test: { id: string; at: string; result: PhoneTestResult } | null
  } | null
  /** The phone companies of the business's country, for the forwarding steps */
  carriers: Array<{ id: string; name: string }>
}

export function phoneView(input: { offer: PhoneOffer; country: string | null; businessPhone: string | null; row: LineRow | null; now?: Date }): PhoneView {
  const row = input.row?.status === 'active' ? input.row : null
  return {
    offer: input.offer,
    country: input.country,
    businessPhone: input.businessPhone,
    line: row
      ? { number: row.number, display: phoneDisplay(row.number), mode: isPhoneMode(row.mode) ? row.mode : DEFAULT_PHONE_MODE, ringPhone: row.ring_phone, ownNumber: row.own_number, test: testAsSeen(row, input.now) }
      : null,
    carriers: CARRIERS.filter((c) => c.country === input.country).map((c) => ({ id: c.id, name: c.name })),
  }
}
