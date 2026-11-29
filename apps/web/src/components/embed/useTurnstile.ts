'use client'

import { useCallback, useRef } from 'react'
import { cloudflareSaidNo, worthAnotherTry, type NoTokenReason } from '@/lib/turnstile-why'

/**
 * Invisible-by-default Cloudflare Turnstile integration for the embed widget.
 *
 * Render the returned container div where a challenge may appear (it stays
 * empty for legitimate visitors — appearance is interaction-only). getToken()
 * resolves with a fresh single-use token, or null when Turnstile is not
 * configured, blocked, slow or unreachable. A request sent with no token goes
 * ahead on the server (lib/turnstile.ts, AD-060).
 *
 * T-178: the form never waits on Cloudflare for long. The script is given 4
 * seconds to load (it used to be waited for with no limit, so a blocked or
 * stalled script left the customer on "Sending…" for ever), and a token 8
 * seconds to arrive. The one exception is a challenge the person has been
 * asked to answer: while it is on screen they get 90 seconds.
 *
 * T-218b: THE CONTAINER MUST BE ON THE PAGE WHEN getToken() IS CALLED. Draw it outside whatever
 * is swapped as a flow moves on (a stage, a step, a spinner): the call component kept it inside
 * its details form, the form was gone by the time the token was asked for, and no check ever ran.
 * Three things came of that:
 *   - whyNoToken() says why the last getToken() gave null (a word from lib/turnstile-why.ts);
 *   - warm() runs the check ahead of the press that needs it, so the token is already there;
 *   - onAsked tells the page when Cloudflare has put a box on screen for the person to tick, so
 *     the page can say so in words (the box is Cloudflare's and says little);
 *   - getToken(2) tries once more when the check could not load or timed out (never when
 *     Cloudflare itself said no), and a script that failed to load is asked for again.
 */

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string
  execute: (id: string) => void
  reset: (id: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
/** How long the script may take to load before the request is sent without a token */
export const SCRIPT_TIMEOUT_MS = 4_000
/** How long a token may take when nothing is asked of the person */
export const TOKEN_TIMEOUT_MS = 8_000
/** How long the person has once Cloudflare shows them a challenge to answer */
export const CHALLENGE_TIMEOUT_MS = 90_000
/** How long a token got ahead of time is kept. Cloudflare's own limit is 300 seconds; this is counted from before the check ran. */
export const TOKEN_FRESH_MS = 240_000

let scriptPromise: Promise<TurnstileApi | null> | null = null

function loadTurnstile(): Promise<TurnstileApi | null> {
  if (typeof window === 'undefined') return Promise.resolve(null)
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (!scriptPromise) {
    const loading = new Promise<TurnstileApi | null>((resolve) => {
      const script = document.createElement('script')
      script.src = SCRIPT_SRC
      script.async = true
      // T-218b: a load that failed is not remembered: the next call asks for the script again
      const failed = () => {
        if (scriptPromise === loading) scriptPromise = null
        script.remove()
        resolve(window.turnstile ?? null)
      }
      // a script that is blocked without an error, or stalls, must not hold the form
      const timer = setTimeout(failed, SCRIPT_TIMEOUT_MS)
      script.onload = () => {
        clearTimeout(timer)
        if (window.turnstile) resolve(window.turnstile)
        else failed()
      }
      script.onerror = () => {
        clearTimeout(timer)
        failed()
      }
      document.head.appendChild(script)
    })
    scriptPromise = loading
  }
  return scriptPromise
}

export function useTurnstile(
  siteKey: string | undefined,
  /** T-218b: told true when Cloudflare puts a box on screen for the person to tick, and false when that run is over */
  onAsked?: (asked: boolean) => void
) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const widgetIdRef = useRef<string | null>(null)
  // The widget's callbacks are bound once at render time, so they must
  // dispatch through this ref to reach whichever getToken call is in flight.
  const pendingRef = useRef<((token: string | null, why?: NoTokenReason) => void) | null>(null)
  // Called when Cloudflare puts a challenge on screen: the call in flight is given longer
  const challengeRef = useRef<(() => void) | null>(null)
  const onAskedRef = useRef(onAsked)
  onAskedRef.current = onAsked
  // T-218b: why the last run gave no token, and a run made ahead of the press that will need it
  const whyRef = useRef<NoTokenReason | null>(null)
  const aheadRef = useRef<{ token: Promise<string | null>; at: number } | null>(null)

  /** One run of the check: a token, or null with the reason in whyRef */
  const run = useCallback(async (): Promise<string | null> => {
    const none = (why: NoTokenReason) => {
      whyRef.current = why
      return null
    }
    if (!siteKey) return none('not-set-up')
    if (!containerRef.current) return none('no-container')
    const turnstile = await loadTurnstile()
    if (!turnstile) return none('no-script')
    if (!containerRef.current) return none('no-container')

    return new Promise<string | null>((resolve) => {
      // A newer call supersedes any in-flight one
      pendingRef.current?.(null, 'error')

      let done = false
      let asked = false
      const finish = (token: string | null, why: NoTokenReason = 'error') => {
        if (done) return
        done = true
        clearTimeout(timer)
        if (asked) onAskedRef.current?.(false)
        if (pendingRef.current === finish) pendingRef.current = null
        whyRef.current = token ? null : why
        resolve(token)
      }
      let timer = setTimeout(() => finish(null, 'timeout'), TOKEN_TIMEOUT_MS)
      pendingRef.current = finish
      challengeRef.current = () => {
        if (done) return
        clearTimeout(timer)
        timer = setTimeout(() => finish(null, 'timeout'), CHALLENGE_TIMEOUT_MS)
        asked = true
        onAskedRef.current?.(true)
      }

      try {
        if (widgetIdRef.current === null) {
          widgetIdRef.current = turnstile.render(containerRef.current as HTMLElement, {
            sitekey: siteKey,
            execution: 'execute',
            appearance: 'interaction-only',
            callback: (token: string) => pendingRef.current?.(token),
            // Cloudflare's 300 and 600 codes are its own "this visitor failed the challenge"; every other code is not the visitor's doing
            'error-callback': (code?: unknown) => pendingRef.current?.(null, cloudflareSaidNo(code) ? 'challenge-failed' : 'error'),
            'timeout-callback': () => pendingRef.current?.(null, 'timeout'),
            'unsupported-callback': () => pendingRef.current?.(null, 'error'),
            'before-interactive-callback': () => challengeRef.current?.(),
          })
        } else {
          // Tokens are single-use: reset before re-executing
          turnstile.reset(widgetIdRef.current)
        }
        turnstile.execute(widgetIdRef.current)
      } catch {
        finish(null, 'error')
      }
    })
  }, [siteKey])

  /**
   * Run the check now, ahead of the press that will need its token (call it when the form that
   * leads to that press opens). getToken() then has the token already, or nearly.
   */
  const warm = useCallback(() => {
    if (!siteKey) return
    const held = aheadRef.current
    if (held && Date.now() - held.at < TOKEN_FRESH_MS) return
    const mine = { token: run(), at: Date.now() }
    aheadRef.current = mine
  }, [siteKey, run])

  /**
   * A fresh single-use token, or null. `tries` is how many runs it may take: a caller that cannot
   * go ahead without a token (a call) asks for 2, and the second is made only when the first could
   * not load or timed out. A run made ahead by warm() counts as the first.
   */
  const getToken = useCallback(
    async (tries: number = 1): Promise<string | null> => {
      const held = aheadRef.current
      aheadRef.current = null // a token is used once
      let token: string | null = null
      let made = 0
      if (held && Date.now() - held.at < TOKEN_FRESH_MS) {
        token = await held.token
        made = 1
      }
      while (!token && made < tries && (made === 0 || worthAnotherTry(whyRef.current))) {
        token = await run()
        made += 1
      }
      return token
    },
    [run]
  )

  /** Why the last getToken() gave null (null after a token) */
  const whyNoToken = useCallback((): NoTokenReason | null => whyRef.current, [])

  return { containerRef, getToken, warm, whyNoToken }
}
