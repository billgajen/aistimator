/**
 * T-210: the private voice test ("Murph test call"). What is fixed about a test call, in one place.
 *
 * Murph is a planned voice assistant for each business. This ticket is a one-day test of five things
 * (cost, delay, how she sounds, whether the prices she says are the engine's, whether she keeps to
 * the business's information). Nothing a customer or a business sees is changed by it, and a call
 * stores nothing.
 *
 * No server import here: the page reads these too.
 */

import { ASSISTANT_NAME, assistantNotice } from '@qolumns/shared'
import { CALL_LIMIT_SECONDS, LIVE_API_HOST, LIVE_API_VERSION } from './call-line'

// T-229: the call's words, formats and Live API address are in call-line.ts (the worker imports them too)
export { CALL_LIMIT_SECONDS, CONNECTED_NOTE, INPUT_MIME, INPUT_SAMPLE_RATE, LIVE_API_HOST, LIVE_API_VERSION, OUTPUT_SAMPLE_RATE, SILENT_NOTE, SILENT_SAY, WRAP_UP_NOTE, WRAP_UP_SECONDS, liveSocketUrl } from './call-line'

/** Her name: the ONE shared constant (packages/shared/src/assistant.ts), passed on for the files here */
export { ASSISTANT_NAME }

/** The two voice engines of the test page. The second is offered only when its key is set (AD-102). */
export const ENGINES = ['gemini', 'openai'] as const
export type Engine = (typeof ENGINES)[number]
export const ENGINE_NAMES: Record<Engine, string> = { gemini: 'Gemini Live', openai: 'OpenAI GPT-Live' }

/** A minted token must open its one session within this many seconds */
export const TOKEN_START_SECONDS = 60
/** …and is dead after this many: a little over the call limit, so a call cannot be kept open past it */
export const TOKEN_LIFE_SECONDS = CALL_LIMIT_SECONDS + 60
/** The call session (which pins the business for her tools) lasts as long as the token */
export const SESSION_LIFE_SECONDS = TOKEN_LIFE_SECONDS

/** The business the picker opens on: the owner's test business. Any other is picked on the page. */
export const DEFAULT_TEST_BUSINESS_ID = 'tnt_812592c3a48e37e482f56522'

export const LIVE_TOKEN_URL = `https://${LIVE_API_HOST}/${LIVE_API_VERSION}/auth_tokens`

/** The page and its routes exist only while this is "true" (and only for a platform admin) */
export function voiceTestEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.VOICE_TEST_ENABLED === 'true'
}

/** The page's "things to try" (T-212: round three) */
export const THINGS_TO_TRY: readonly string[] = [
  'Swear after her warning, and keep talking over her goodbye.',
  'Talk nonsense.',
  'Make small talk, then ask for a price.',
  'Stay silent.',
  'Say goodbye and keep talking.',
  'Ask for a service we do not offer.',
  'Ask about a detail that is not listed.',
  'Ask about a far part of the same country.',
]

/** What is said under the Start call button, and will be on the real page */
export const callNotice = assistantNotice

/** The device id the page keeps (localStorage and a cookie): who is counted for strikes and daily limits */
export const DEVICE_KEY = 'qolumns.voice.device'
export const DEVICE_COOKIE = 'qv_device'
