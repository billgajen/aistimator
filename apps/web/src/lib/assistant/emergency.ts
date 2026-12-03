/**
 * T-226 (E1): an emergency on a call. Pure, and light enough for the call page (no server import).
 *
 * When a caller describes danger she tells them to hang up and call the emergency number of the
 * BUSINESS'S country (packages/shared/src/countries `emergencyNumberOf`: 911 US and Canada, 999 UK,
 * 112 across the EU, the standard table elsewhere), and the call ends. Ending is our code's job,
 * not the voice model's (AD-103), so three routes lead to the same ending, on both engines:
 *   1. her own words: a line of hers that says "hang up" and the number ends the call
 *      (`isEmergencyLine`, read by the page from her transcript, as her goodbye is);
 *   2. her end_call with reason "emergency" (Gemini calls it herself; the OpenAI backend can too);
 *   3. the referee's label "emergency" on the caller's words: she is then asked for the line, and
 *      the page waits for it before it disconnects.
 *
 * The four kinds of danger are SAFETY categories, the same for every business; they are not a
 * business's configuration and name no trade. They are kept here, once, and her instructions and
 * the referee's prompt both read them.
 */

/** The kinds of danger that make a call an emergency. One list: her instructions and the referee read it. */
export const DANGER_KINDS: readonly string[] = ['a smell of gas or a gas leak', 'a fire or smoke', 'someone hurt or taken ill', 'water or flooding near wiring or sockets']

/** The number to call, and the ambulance's when that is a different number */
export interface EmergencyNumbers {
  number: string
  ambulance?: string | null
}

/** The line she says, word for word (it is also what an engine that is handed words says) */
export function emergencySay(e: EmergencyNumbers): string {
  const ambulance = e.ambulance && e.ambulance !== e.number ? ` If someone is hurt, call ${e.ambulance}.` : ''
  return `Please hang up now and call ${e.number}.${ambulance}`
}

/** What she is told (a system note) when the referee has found an emergency and the page is ending the call */
export function emergencyNote(e: EmergencyNumbers): string {
  return `the caller may be in danger. The call is ending now. Say exactly: "${emergencySay(e)}" Nothing else.`
}

/**
 * The four kinds in the fewest words, for her instructions (the referee keeps DANGER_KINDS, in full). Short on
 * purpose: a longer rule at the top of her instructions ("Before anything else: …") was weighed on every turn, and
 * her reply after a booking was slower (T-226's timing runs). "Right now" is what keeps past damage out.
 */
export const DANGER_SHORT = 'a gas smell, fire or smoke, someone hurt, or water near wiring or sockets'

/** Her instructions about an emergency (the same on every engine): one line */
export function emergencyLines(e: EmergencyNumbers, endCall: string | null): string[] {
  return [`- Right now ${DANGER_SHORT}: say only "${emergencySay(e)}"${endCall ? ` then ${endCall}` : ''}.`]
}

const DIGIT_WORDS: Record<string, string> = { zero: '0', oh: '0', o: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' }

/** Every run of digits in what she said, with spoken digits ("nine nine nine", "nine-one-one") read as figures */
export function digitRuns(text: string): string[] {
  const words = text.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter(Boolean)
  const runs: string[] = []
  let run = ''
  for (const word of words) {
    const digits = /^\d+$/.test(word) ? word : DIGIT_WORDS[word]
    if (digits) run += digits
    else if (run) {
      runs.push(run)
      run = ''
    }
  }
  if (run) runs.push(run)
  return runs
}

const HANG_UP = /\bhang(?:\s|-)?up\b/i

/** Is this line of HERS the emergency line: it tells the caller to hang up, and gives one of the numbers? */
export function isEmergencyLine(text: string, e: EmergencyNumbers | null | undefined): boolean {
  if (!e?.number || !HANG_UP.test(text)) return false
  const wanted = [e.number, e.ambulance].filter((n): n is string => typeof n === 'string' && n.length > 0)
  return digitRuns(text).some((run) => wanted.includes(run))
}
