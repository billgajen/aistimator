/**
 * T-229: what the Phone tab is sent. Pure: from the stored line and where the business stands.
 * Never the provider's ids, never anything of a call. T-230: the rules (which calls Murph takes),
 * numbers shown in the business's country's way, and a trial's end.
 */
import { PHONE_PLACEHOLDER, phoneDisplay, rulesOfRow, type PhoneRules, type PhoneTestResult } from '@qolumns/shared'
import { testAsSeen, trialEndsAt, type LineRow, type PhoneOffer } from './lines'

export interface PhoneView {
  /** offered: "Set up Murph's phone line"; not_country: "coming next"; plan: a paid plan without one; trial_used: the trial number has gone; not_set_up: not yet on this server */
  offer: PhoneOffer
  country: string | null
  /** A number got now would be a trial (no paid plan) */
  trial: boolean
  /** The business's phone from Settings, as a suggestion for "Your business number" */
  businessPhone: string | null
  /** An example number in the country's way of writing it */
  placeholder: string
  line: {
    number: string
    display: string
    rules: PhoneRules
    ringPhone: string | null
    ownNumber: string | null
    test: { id: string; at: string; result: PhoneTestResult } | null
    /** A trial number: the day it is released unless a plan is chosen first (ISO) */
    trialEndsAt: string | null
  } | null
}

export function phoneView(input: { offer: PhoneOffer; country: string | null; trial: boolean; businessPhone: string | null; row: LineRow | null; onPhonePlan?: boolean; now?: Date }): PhoneView {
  const row = input.row?.status === 'active' ? input.row : null
  const country = input.country === 'US' || input.country === 'CA' || input.country === 'GB' ? input.country : 'US'
  return {
    offer: input.offer,
    country: input.country,
    trial: input.trial,
    businessPhone: input.businessPhone,
    placeholder: PHONE_PLACEHOLDER[country],
    line: row
      ? {
          number: row.number,
          display: phoneDisplay(row.number),
          rules: rulesOfRow(row),
          ringPhone: row.ring_phone,
          ownNumber: row.own_number,
          test: testAsSeen(row, input.now),
          trialEndsAt: row.trial && !input.onPhonePlan ? trialEndsAt(row.assigned_at ?? row.created_at, input.now).toISOString() : null,
        }
      : null,
  }
}
