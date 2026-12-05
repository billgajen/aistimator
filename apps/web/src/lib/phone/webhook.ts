/**
 * T-229: what every Twilio webhook of ours does first, and the addresses it hands Twilio. Server only.
 *
 * A request counts as Twilio's only when its signature checks out against OUR public address for
 * the route (not the address the request says it came to: behind the host's proxy that can differ)
 * with the auth token. Anything else is refused: the routes are not there for anyone but Twilio.
 */
import { twilioConfig, validTwilioSignature } from './twilio'

/** Our public address as Twilio calls it: TWILIO_WEBHOOK_BASE_URL when set (a tunnel; the SMS routes read the same), else the app's */
export const appUrl = (env: Record<string, string | undefined> = process.env) => (env.TWILIO_WEBHOOK_BASE_URL || env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '')

export const PHONE_PATHS = {
  voice: '/api/phone/voice',
  afterDial: '/api/phone/after-dial',
  noMinutes: '/api/phone/no-minutes',
  testLeg: '/api/phone/test-leg',
  testStatus: '/api/phone/test-status',
  // T-231: where the phone company reports a UK registration's status
  bundleStatus: '/api/phone/bundle-status',
} as const

export const phoneUrl = (path: string) => `${appUrl()}${path}`

/** Where Twilio opens the call's sound: the worker's stream (wss), or null when the worker's address is not set */
export function streamUrl(env: Record<string, string | undefined> = process.env): string | null {
  const worker = env.CLOUDFLARE_WORKER_URL?.trim()
  if (!worker) return null
  return `${worker.replace(/\/+$/, '').replace(/^http/, 'ws')}/phone/stream`
}

/** The webhook's form, when it is Twilio's; null otherwise */
export async function twilioForm(request: Request): Promise<Record<string, string> | null> {
  const config = twilioConfig()
  if (!config) return null
  const raw = await request.text().catch(() => '')
  if (raw.length > 20_000) return null
  const params: Record<string, string> = {}
  for (const [key, value] of new URLSearchParams(raw)) params[key] = value
  const url = new URL(request.url)
  const ours = `${appUrl()}${url.pathname}${url.search}`
  return validTwilioSignature(config.authToken, ours, params, request.headers.get('x-twilio-signature')) ? params : null
}

export const twimlResponse = (xml: string) => new Response(xml, { status: 200, headers: { 'Content-Type': 'text/xml; charset=utf-8', 'Cache-Control': 'no-store' } })
export const notTwilio = () => new Response('Not found', { status: 404 })
