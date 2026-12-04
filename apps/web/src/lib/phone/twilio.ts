/**
 * T-229: the few things we ask Twilio for, over its REST API (no SDK: five requests do not need
 * one), and the check that a request really came from Twilio. Server only.
 *
 * Settings, names only: TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN (the owner pastes them in Vercel).
 * In local checks only (ignored in a production build, like every stand-in address):
 * TWILIO_API_BASE_URL names a stand-in, so a check can get a number, release one and place a test
 * call without asking Twilio for anything or paying for it.
 */
import { ASSISTANT_NAME } from '@qolumns/shared'
import { createHmac, timingSafeEqual } from 'crypto'

export interface TwilioConfig {
  accountSid: string
  authToken: string
  base: string
}

export function twilioConfig(env: Record<string, string | undefined> = process.env): TwilioConfig | null {
  const accountSid = env.TWILIO_ACCOUNT_SID?.trim()
  const authToken = env.TWILIO_AUTH_TOKEN?.trim()
  if (!accountSid || !authToken) return null
  const standIn = env.TWILIO_API_BASE_URL && env.NODE_ENV !== 'production' ? env.TWILIO_API_BASE_URL.replace(/\/+$/, '') : null
  return { accountSid, authToken, base: `${standIn ?? 'https://api.twilio.com'}/2010-04-01/Accounts/${encodeURIComponent(accountSid)}` }
}

/**
 * Twilio's request signature: HMAC-SHA1, with the auth token, of the full address it called and
 * every POST parameter (name then value, sorted by name), in base64. Pure.
 */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = url + Object.keys(params).sort().map((key) => key + params[key]).join('')
  return createHmac('sha1', authToken).update(Buffer.from(data, 'utf-8')).digest('base64')
}

export function validTwilioSignature(authToken: string, url: string, params: Record<string, string>, given: string | null): boolean {
  if (!given) return false
  const expected = Buffer.from(twilioSignature(authToken, url, params))
  const got = Buffer.from(given)
  return expected.length === got.length && timingSafeEqual(expected, got)
}

type Fetch = typeof fetch

async function ask<T>(config: TwilioConfig, path: string, init: { method: 'GET' | 'POST' | 'DELETE'; form?: Record<string, string> }, fetchImpl: Fetch = fetch): Promise<{ ok: true; json: T } | { ok: false; status: number }> {
  try {
    const response = await fetchImpl(`${config.base}${path}`, {
      method: init.method,
      headers: { Authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64')}`, ...(init.form && { 'Content-Type': 'application/x-www-form-urlencoded' }) },
      ...(init.form && { body: new URLSearchParams(init.form).toString() }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return { ok: false, status: response.status }
    const json = (init.method === 'DELETE' ? {} : await response.json().catch(() => ({}))) as T
    return { ok: true, json }
  } catch {
    return { ok: false, status: 0 }
  }
}

/**
 * Local numbers Twilio has free in a country. North America: in an area code when one is given. The
 * UK: numbers starting with the area code (020, 0161…) when one is given.
 */
export async function availableNumbers(config: TwilioConfig, country: string, areaCode: string | null, fetchImpl?: Fetch): Promise<string[]> {
  const where: Record<string, string> = areaCode ? (country === 'GB' ? { Contains: `44${areaCode}*` } : { AreaCode: areaCode }) : {}
  const query = new URLSearchParams({ VoiceEnabled: 'true', PageSize: '5', ...where })
  const found = await ask<{ available_phone_numbers?: Array<{ phone_number?: string }> }>(config, `/AvailablePhoneNumbers/${encodeURIComponent(country)}/Local.json?${query}`, { method: 'GET' }, fetchImpl)
  if (!found.ok) return []
  const shape = country === 'GB' ? /^\+44\d{9,10}$/ : /^\+1\d{10}$/
  return (found.json.available_phone_numbers ?? []).map((n) => n.phone_number ?? '').filter((n) => shape.test(n))
}

/**
 * Buy a number and point its calls at our webhook. Answers Twilio's id for it. A UK number is bought
 * under our approved UK registration (`gb`: its bundle and address), which UK numbers need.
 */
export async function buyNumber(config: TwilioConfig, number: string, voiceUrl: string, gb: { bundleSid: string | null; addressSid: string | null } | null = null, fetchImpl?: Fetch): Promise<{ ok: true; sid: string } | { ok: false; status: number }> {
  const form: Record<string, string> = { PhoneNumber: number, VoiceUrl: voiceUrl, VoiceMethod: 'POST', FriendlyName: ASSISTANT_NAME }
  if (gb?.bundleSid) form.BundleSid = gb.bundleSid
  if (gb?.addressSid) form.AddressSid = gb.addressSid
  const bought = await ask<{ sid?: string }>(config, '/IncomingPhoneNumbers.json', { method: 'POST', form }, fetchImpl)
  if (!bought.ok) return bought
  return typeof bought.json.sid === 'string' ? { ok: true, sid: bought.json.sid } : { ok: false, status: 0 }
}

/** The numbers we hold, with where their calls and messages go (for the spare ones: none, or ours). At most 200. */
export async function heldNumbers(config: TwilioConfig, fetchImpl?: Fetch): Promise<Array<{ sid: string; number: string; voiceUrl: string; smsUrl: string }>> {
  const found = await ask<{ incoming_phone_numbers?: Array<{ sid?: string; phone_number?: string; voice_url?: string | null; sms_url?: string | null }> }>(config, '/IncomingPhoneNumbers.json?PageSize=200', { method: 'GET' }, fetchImpl)
  if (!found.ok) return []
  return (found.json.incoming_phone_numbers ?? []).filter((n) => typeof n.sid === 'string' && typeof n.phone_number === 'string').map((n) => ({ sid: n.sid!, number: n.phone_number!, voiceUrl: n.voice_url ?? '', smsUrl: n.sms_url ?? '' }))
}

/** Point a number we already hold at our webhook (a spare number given to a business) */
export async function pointNumber(config: TwilioConfig, sid: string, voiceUrl: string, fetchImpl?: Fetch): Promise<boolean> {
  const done = await ask(config, `/IncomingPhoneNumbers/${encodeURIComponent(sid)}.json`, { method: 'POST', form: { VoiceUrl: voiceUrl, VoiceMethod: 'POST', FriendlyName: ASSISTANT_NAME } }, fetchImpl)
  return done.ok
}

export async function releaseNumber(config: TwilioConfig, sid: string, fetchImpl?: Fetch): Promise<boolean> {
  const released = await ask(config, `/IncomingPhoneNumbers/${encodeURIComponent(sid)}.json`, { method: 'DELETE' }, fetchImpl)
  // already gone at Twilio: it is released either way
  return released.ok || released.status === 404
}

/** Place a call (the test call): `url` is the TwiML for our own leg once it is answered */
export async function placeCall(config: TwilioConfig, call: { from: string; to: string; url: string; statusCallback: string; timeoutSeconds: number }, fetchImpl?: Fetch): Promise<{ ok: true; sid: string } | { ok: false; status: number }> {
  const placed = await ask<{ sid?: string }>(config, '/Calls.json', { method: 'POST', form: { From: call.from, To: call.to, Url: call.url, Method: 'POST', StatusCallback: call.statusCallback, StatusCallbackMethod: 'POST', Timeout: String(call.timeoutSeconds) } }, fetchImpl)
  if (!placed.ok) return placed
  return typeof placed.json.sid === 'string' ? { ok: true, sid: placed.json.sid } : { ok: false, status: 0 }
}

/** Give a live call new instructions (TwiML): how a call the worker could not start is answered after all */
export async function redirectCall(config: TwilioConfig, callSid: string, twiml: string, fetchImpl?: Fetch): Promise<boolean> {
  const done = await ask(config, `/Calls/${encodeURIComponent(callSid)}.json`, { method: 'POST', form: { Twiml: twiml } }, fetchImpl)
  return done.ok
}
