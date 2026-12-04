/**
 * T-229: the answers Twilio is given for a call (TwiML), built from plain parts. Pure.
 * Every value is escaped: a business's name or a number is never markup.
 */
import { NO_MINUTES_SAY, NO_MINUTES_THANKS, NOT_TAKING_CALLS_SAY, TEST_CALL_SAY } from '@qolumns/shared'

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

const doc = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`

/** The voice Twilio reads a fixed line with (Murph's own voice is the engine's, on the stream) */
const SAY = (text: string) => `<Say voice="Polly.Joanna">${escape(text)}</Say>`

export const twimlNotTaking = () => doc(`${SAY(NOT_TAKING_CALLS_SAY)}<Hangup/>`)

export const twimlTest = () => doc(`${SAY(TEST_CALL_SAY)}<Hangup/>`)

export const twimlHangup = () => doc('<Hangup/>')

/** Our own leg of a test call, once the business's phone has answered it (forwarded to Murph): it waits, then hangs up */
export const twimlTestLeg = () => doc('<Pause length="10"/><Hangup/>')

/**
 * The business's minutes are used up: a short line, then the caller's reason in their own words
 * (Twilio's speech recognition), posted to `action`. Nothing is recorded as audio.
 */
export function twimlNoMinutes(business: string, action: string): string {
  return doc(`<Gather input="speech" action="${escape(action)}" method="POST" speechTimeout="auto" timeout="6" language="en-US">${SAY(NO_MINUTES_SAY(business))}</Gather><Redirect method="POST">${escape(action)}</Redirect>`)
}

export const twimlNoMinutesThanks = () => doc(`${SAY(NO_MINUTES_THANKS)}<Hangup/>`)

/**
 * Ring the business's phone first. The caller hears the ring; the business sees the caller's own
 * number (`callerId`, the call's From, when it is a real number). Whatever happens (no answer,
 * busy, declined), Twilio asks `action` next, which puts the call through to Murph unless the
 * business answered.
 */
export function twimlRingFirst(input: { phone: string; seconds: number; action: string; callerId: string | null }): string {
  const callerId = input.callerId ? ` callerId="${escape(input.callerId)}"` : ''
  return doc(`<Dial timeout="${input.seconds}" answerOnBridge="true" action="${escape(input.action)}" method="POST"${callerId}><Number>${escape(input.phone)}</Number></Dial>`)
}

/**
 * Put the call through to Murph: Twilio sends its sound both ways over a WebSocket to the worker
 * (Media Streams). The address takes no query string; the call's signed ticket goes as a parameter.
 * When the stream ends (Murph or the caller hung up), nothing follows and the call ends.
 */
export function twimlMurph(input: { streamUrl: string; ticket: string }): string {
  return doc(`<Connect><Stream url="${escape(input.streamUrl)}"><Parameter name="ticket" value="${escape(input.ticket)}"/></Stream></Connect>`)
}
