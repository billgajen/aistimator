/**
 * T-236: Microsoft Clarity session recordings on OUR marketing pages and the sign-up page only (mounted by
 * components/marketing/Clarity.tsx, which SiteNav and the sign-up page render, beside the Meta Pixel).
 *
 * The same rules as the pixel: off without NEXT_PUBLIC_CLARITY_PROJECT_ID; off when the browser sends Global
 * Privacy Control; for a visitor from the UK, the EU/EEA or Switzerland (`q_ask`) only after "Accept".
 *
 * Off the critical path: the script is added only after the page has loaded and the browser is idle, or at the
 * visitor's first scroll, tap or key, whichever comes first, and even then from an idle moment, never inside
 * the tap itself. Every form field is masked on the page (`data-clarity-mask`); the owner also sets Clarity's
 * masking to "Strict".
 */
import { consentAllowsMarketing, mustAskConsent, readConsent } from '@/lib/cookie-consent'

type ClarityFn = ((...args: unknown[]) => void) & { q?: unknown[] }
declare global {
  interface Window {
    clarity?: ClarityFn
  }
}

export const CLARITY_ID = process.env.NEXT_PUBLIC_CLARITY_PROJECT_ID?.trim() ?? ''
/** Where the tag comes from (its own script then loads the recorder from the same family of hosts) */
export const CLARITY_TAG = 'https://www.clarity.ms/tag/'
const SCRIPT_ID = 'ms-clarity'
const ID_SHAPE = /^[a-z0-9]{6,20}$/i

/** May Clarity load for this visitor? GPC and the consent cookies, as the pixel asks them */
export function clarityAllowed(id: string, gpc: boolean | undefined, cookieText?: string): boolean {
  if (!id || !ID_SHAPE.test(id) || gpc === true) return false
  return consentAllowsMarketing(mustAskConsent(cookieText), readConsent(cookieText))
}

/** Add the tag once (Clarity's own snippet), and say that analytics storage is allowed and ad storage is not */
export function loadClarity(id: string): void {
  if (typeof document === 'undefined' || !ID_SHAPE.test(id)) return
  if (document.getElementById(SCRIPT_ID)) {
    // there already (an "Accept" after a "Reject" on the same page): allowed again
    window.clarity?.('consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' })
    return
  }
  // Clarity's own queue, as its snippet makes it: calls made before the script arrives wait in `q`
  const queue: ClarityFn =
    window.clarity ??
    function clarity() {
      // eslint-disable-next-line prefer-rest-params
      ;(queue.q = queue.q ?? []).push(arguments)
    }
  window.clarity = queue
  const script = document.createElement('script')
  script.id = SCRIPT_ID
  script.async = true
  script.src = `${CLARITY_TAG}${id}`
  document.head.appendChild(script)
  window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' })
}

/** A later "Reject": Clarity stops and clears its cookies (the script itself goes with the next page load) */
export function stopClarity(): void {
  window.clarity?.('consentv2', { ad_Storage: 'denied', analytics_Storage: 'denied' })
}

type IdleWindow = Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }

/**
 * Run `work` once, after the page has loaded and the browser is idle, or after the first scroll, tap or key
 * (from an idle moment after it, not inside it). Returns a cancel.
 */
export function whenIdle(work: () => void, win: IdleWindow = window): () => void {
  let done = false
  let idleId: number | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const FIRST = ['scroll', 'pointerdown', 'keydown'] as const
  const run = () => {
    if (done) return
    done = true
    cleanup()
    work()
  }
  const soon = () => {
    if (done || idleId !== null) return
    if (win.requestIdleCallback) idleId = win.requestIdleCallback(run, { timeout: 3000 })
    else timer = setTimeout(run, 1)
  }
  const cleanup = () => {
    for (const name of FIRST) win.removeEventListener(name, soon, true)
    win.removeEventListener('load', soon)
  }
  for (const name of FIRST) win.addEventListener(name, soon, { capture: true, passive: true, once: true })
  if (win.document.readyState === 'complete') soon()
  else win.addEventListener('load', soon, { once: true })
  return () => {
    done = true
    cleanup()
    if (idleId !== null) win.cancelIdleCallback?.(idleId)
    if (timer) clearTimeout(timer)
  }
}
