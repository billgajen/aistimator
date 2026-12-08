'use client'

/**
 * T-239: in the dashboard, the pixel's half of a new account's CompleteRegistration (lib/meta-registered.ts). For
 * everyone else it reads one cookie and stops: no script, no request. When the cookie is there: it is deleted first
 * (a failure never fires twice); then, only if this browser may run the pixel (its id set, no Global Privacy
 * Control, consent where it is asked), Meta's script is added with automatic events off and no PageView (the
 * dashboard is never tracked), and ONE CompleteRegistration goes with the server's event id.
 */
import { useEffect } from 'react'
import { consentAllowsMarketing, mustAskConsent, readConsent } from '@/lib/cookie-consent'
import { REGISTERED_COOKIE, registeredEventId } from '@/lib/meta-registered'

const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID
const PIXEL_SCRIPT = 'https://connect.facebook.net/en_US/fbevents.js'

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...args: unknown[]) => void; queue?: unknown[][]; loaded?: boolean; version?: string; push?: unknown }

/** Meta's snippet, as a function: the queue first, then the script */
function pixelEvent(pixelId: string, eventId: string): void {
  const w = window as unknown as { fbq?: Fbq; _fbq?: Fbq }
  if (!w.fbq) {
    const queue: unknown[][] = []
    const fbq: Fbq = (...args: unknown[]) => {
      if (fbq.callMethod) fbq.callMethod(...args)
      else queue.push(args)
    }
    fbq.queue = queue
    fbq.push = fbq
    fbq.loaded = true
    fbq.version = '2.0'
    w.fbq = fbq
    if (!w._fbq) w._fbq = fbq
    const script = document.createElement('script')
    script.async = true
    script.src = PIXEL_SCRIPT
    document.head.appendChild(script)
  }
  const fbq = w.fbq!
  fbq('set', 'autoConfig', false, pixelId)
  fbq('init', pixelId)
  fbq('track', 'CompleteRegistration', {}, { eventID: eventId })
}

export function MetaRegistered() {
  useEffect(() => {
    const eventId = registeredEventId(document.cookie)
    if (!eventId) return
    document.cookie = `${REGISTERED_COOKIE}=; Path=/; Max-Age=0`
    if (!PIXEL_ID || navigator.globalPrivacyControl === true || !consentAllowsMarketing(mustAskConsent(), readConsent())) return
    pixelEvent(PIXEL_ID, eventId)
  }, [])
  return null
}
