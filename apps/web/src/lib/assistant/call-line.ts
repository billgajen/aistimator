/**
 * T-229: what every place that CARRIES a call uses, whether it is the caller's browser
 * (call-client.ts) or the worker that carries a phone call (apps/worker/src/phone): the notes she
 * is sent, the sound formats, and where the Live API is opened. Moved here from config.ts and
 * instructions.ts (which still export them) so the worker can import them: this file, like the
 * other modules the worker imports (referee, turn-rules, emergency, guard-config), imports nothing
 * but its own kind (a unit test holds that).
 */

/** A call is ended at this many seconds, whatever is being said */
export const CALL_LIMIT_SECONDS = 8 * 60
/** At this many seconds she is told that time is short */
export const WRAP_UP_SECONDS = 6 * 60
/** What she is told then (as a system note). Her instructions say what to do when she hears it. */
export const WRAP_UP_NOTE = 'time is short: about two minutes are left on this call.'
/** What she is told as the call connects, and when the caller has made no sound */
export const CONNECTED_NOTE = 'the call has connected.'
/** T-215: the check-in is one fixed question, never "I am waiting" */
export const SILENT_SAY = 'Are you still there?'
export const SILENT_NOTE = `the caller has been silent for a while. Ask "${SILENT_SAY}" and nothing else.`

/** Notes from the page begin with this, in square brackets. They are not the caller speaking. */
export const SYSTEM_NOTE = 'System note'
export const systemNote = (text: string) => `[${SYSTEM_NOTE}: ${text}]`

/** Microphone audio goes up as 16 kHz 16-bit PCM; hers comes down as 24 kHz 16-bit PCM */
export const INPUT_SAMPLE_RATE = 16_000
export const OUTPUT_SAMPLE_RATE = 24_000
export const INPUT_MIME = `audio/pcm;rate=${INPUT_SAMPLE_RATE}`

/**
 * Where a call opens the Live API. An ephemeral token is accepted only by the "constrained"
 * service (the plain one answers "Permission denied", probed 27 Nov 2026), and only as this query
 * parameter: a browser cannot set a header on a WebSocket.
 */
export const LIVE_API_HOST = 'generativelanguage.googleapis.com'
export const LIVE_API_VERSION = 'v1beta'
export const liveSocketUrl = (token: string) =>
  `wss://${LIVE_API_HOST}/ws/google.ai.generativelanguage.${LIVE_API_VERSION}.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(token)}`
