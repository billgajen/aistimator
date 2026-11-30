/**
 * T-220: she moves and cancels a visit on a call. The rules, in one place. Pure.
 *
 *   WHERE   T-221 (the owner's decision, 30 Nov 2026): only on a call started from the customer's
 *           own estimate page. The quote's id and its link token prove who they are; details a
 *           caller types or says prove nothing. On every other call the two tools are not offered
 *           and the server refuses them: she offers a handover and the business calls back.
 *   WHOSE   only a visit tied to THAT QUOTE'S customer, as the quote itself records them: the
 *           visit was booked for that quote, or with exactly that customer's email or phone
 *           number. Nothing said or corrected on the call (update_contact) is read for this. She
 *           is never shown, and never told of, anyone else's booking: a visit that is not theirs
 *           is, to her, not there.
 *   WHEN    the business's own cut-off, the one its customers have on their booking page. Inside
 *           it nothing is changed on a call: it is passed to the business as a handover, and the
 *           caller is told when someone will call them.
 *   HOW     she says the visit back and has a clear yes before anything changes (the tool refuses
 *           without it), and a move goes only to a time that is free in the calendar.
 */
export const VISIT_ACTIONS = ['move', 'cancel'] as const
export type VisitAction = (typeof VISIT_ACTIONS)[number]

const emailOf = (value: string | null | undefined): string => (value ?? '').trim().toLowerCase()
/**
 * A phone number's digits, ALL of them. T-221: the match on the last nine digits is gone: it took
 * two different numbers that end alike (two area codes) for one customer. A number matches only
 * when every digit is the same, and one too short to be a number matches nothing.
 */
export function phoneDigits(value: string | null | undefined): string {
  const digits = (value ?? '').replace(/\D/g, '')
  return digits.length >= 7 ? digits : ''
}

/**
 * Is this booking the quote's customer's own? It was booked for that quote, or with exactly the
 * email or the phone number the QUOTE records for its customer. `customer` is read from the quote
 * by the server (actions.ts), never from what the caller typed or said.
 */
export function sameCustomer(booking: { quote_id?: string | null; contact_email?: string | null; contact_phone?: string | null }, customer: { quoteId?: string | null; email?: string | null; phone?: string | null }): boolean {
  if (customer.quoteId && booking.quote_id === customer.quoteId) return true
  const email = emailOf(customer.email)
  if (email && email === emailOf(booking.contact_email)) return true
  const phone = phoneDigits(customer.phone)
  return phone !== '' && phone === phoneDigits(booking.contact_phone)
}

/** T-221: what she is told when a visit tool is called on a call that is not from an estimate page */
export const VISIT_NOT_ON_THIS_CALL = 'A booked visit cannot be looked up or changed on this call. Say so, and offer to have someone call them back about it (request_person). Never describe a booking.'

/** What she is told to do with a visit she found */
export const VISIT_FOUND_WHAT_TO_DO =
  'Say the visit back to the caller, by its day and time, and ask them to confirm it is the one, before changing anything. To move it: call get_free_times (why caller_asked), offer two or three, then change_visit with action move, the slot, and confirmed true. To cancel it: get a clear yes, then change_visit with action cancel and confirmed true. If it says canChangeOnThisCall false, it is too close to the visit for a call to change it: ask whether they want it moved or cancelled, then call change_visit anyway so the team is told, and say what it gives you.'
export const VISIT_NONE_WORDS = "I can't find a visit booked under your details."
export const VISIT_NONE_WHAT_TO_DO = 'Say that, and offer to have someone call them back about it (request_person). Never guess at a booking, and never describe one.'
export const VISIT_NOT_CONFIRMED = 'Nothing was changed. First say the visit back to the caller and get a clear yes, then call change_visit again with confirmed true.'
export const VISIT_NOT_THEIRS = "That is not a visit booked under this caller's details. Say nothing about it. Say you can't find it, and offer to have someone call them back."
export const VISIT_TOO_LATE_WORDS = "It's too close to the visit for me to change it on this call."

/** The line that goes to the business when a change is asked for inside its cut-off */
export const tooLateForTheTeam = (action: VisitAction, when: string): string => `Wants to ${action === 'move' ? 'move' : 'cancel'} the visit booked for ${when}. It is inside your cut-off, so nothing was changed on the call. Please call them.`
