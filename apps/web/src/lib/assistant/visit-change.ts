/**
 * T-220: she moves and cancels a visit on a call. The rules, in one place. Pure.
 *
 *   WHOSE   only a visit booked by the caller themselves: its email or its phone number is the one
 *           on this call. She is never shown, and never told of, anyone else's booking: a visit
 *           that is not theirs is, to her, not there.
 *   WHEN    the business's own cut-off, the one its customers have on their booking page. Inside
 *           it nothing is changed on a call: it is passed to the business as a handover, and the
 *           caller is told when someone will call them.
 *   HOW     she says the visit back and has a clear yes before anything changes (the tool refuses
 *           without it), and a move goes only to a time that is free in the calendar.
 */
export const VISIT_ACTIONS = ['move', 'cancel'] as const
export type VisitAction = (typeof VISIT_ACTIONS)[number]

const emailOf = (value: string | null | undefined): string => (value ?? '').trim().toLowerCase()
/** A phone number's digits, without a leading country code or trunk 0, so the same number matches however it was typed */
export function phoneDigits(value: string | null | undefined): string {
  const digits = (value ?? '').replace(/\D/g, '')
  return digits.length >= 7 ? digits.slice(-9) : ''
}

/** Is this booking the caller's own? The email or the phone on the call is the one it was booked with. */
export function sameCustomer(booking: { contact_email?: string | null; contact_phone?: string | null }, caller: { email?: string | null; phone?: string | null }): boolean {
  const email = emailOf(caller.email)
  if (email && email === emailOf(booking.contact_email)) return true
  const phone = phoneDigits(caller.phone)
  return phone !== '' && phone === phoneDigits(booking.contact_phone)
}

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
