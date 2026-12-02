'use client'

import { useEffect, useRef, useState, type ComponentProps, type ComponentType } from 'react'
import { ASSISTANT_NAME, assistantNotice } from '@qolumns/shared'
// A type only: nothing of the call screen or the voice engine is pulled in by this line
import type { AssistantCall } from './AssistantCall'

/**
 * T-224 (C3): the call screen, fetched only where the business has switched the assistant on.
 *
 * `AssistantCall` and the voice engine under it (lib/assistant/call-client.ts) are large, and until
 * now they were part of the first script of every customer's quote page and every request form,
 * whether or not the business uses her. This file is what those two places import instead. It
 * holds none of that code: it fetches it (one extra script) and shows it.
 *
 *   - Fetched as soon as the page is idle (`useAssistantPreload`), and again as the visitor
 *     reaches for her button, so by the time anyone presses it the call screen is the real one
 *     and a press is no slower than it was.
 *   - Until it has arrived, the estimate page shows her button exactly as the call screen draws it
 *     before a call (the same element, classes and words; a unit test holds the two together), so
 *     nothing moves when the real one takes its place.
 *   - A press made before it has arrived is never lost and never a dead button: the button says
 *     "Starting…", and the moment the call screen is there the press is carried out on the real
 *     button, so what happens next is the call screen's own doing, unchanged.
 *   - On the quote link and the website form she is opened from the start screen, straight onto
 *     her details form. If the code has not arrived yet there is nothing to show for a moment;
 *     after 400 ms the form's own "Loading..." is shown until it has.
 *   - If the script cannot be fetched (no connection), a plain line and a button to try again.
 *
 * Why not next/dynamic: it shows its waiting state for a moment even when the script is already
 * there (one frame without her button), and it has no way to carry a press over. This is a plain
 * `import()`, which splits the code just the same.
 *
 * The bot check (T-218b) is untouched: its element is created by `AssistantCall`, once, when that
 * mounts on its details form, and this file mounts `AssistantCall` once and never swaps it.
 */

type Props = ComponentProps<typeof AssistantCall>
type Call = ComponentType<Props>

let loaded: Call | null = null
let loading: Promise<Call> | null = null

/** Fetch the call screen (once; a failed fetch may be tried again) */
export function loadAssistantCall(fetchIt: () => Promise<{ AssistantCall: Call }> = () => import('./AssistantCall')): Promise<Call> {
  loading ??= fetchIt().then(
    (module) => (loaded = module.AssistantCall),
    (error: unknown) => {
      loading = null
      throw error
    }
  )
  return loading
}

/** For tests: forget what was fetched */
export function forgetAssistantCallForTesting(): void {
  loaded = null
  loading = null
}

type IdleWindow = {
  requestIdleCallback?: (run: () => void, options?: { timeout: number }) => number
  cancelIdleCallback?: (id: number) => void
  setTimeout: (run: () => void, ms: number) => number
  clearTimeout: (id: number) => void
}

/** How long the browser may put the fetch off while it is busy, and the wait where it cannot say when it is idle (Safari) */
export const IDLE_TIMEOUT_MS = 2000
export const NO_IDLE_WAIT_MS = 200

/** Run something when the browser is idle; a timer where it cannot say. Returns how to call it off. */
export function whenIdle(run: () => void, view: IdleWindow | undefined = typeof window === 'undefined' ? undefined : (window as unknown as IdleWindow)): () => void {
  if (!view) return () => undefined
  if (typeof view.requestIdleCallback === 'function') {
    const id = view.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS })
    return () => view.cancelIdleCallback?.(id)
  }
  const id = view.setTimeout(run, NO_IDLE_WAIT_MS)
  return () => view.clearTimeout(id)
}

/** Start fetching the call screen once the page is idle. `on` is false for a business that has not switched her on: nothing is fetched. */
export function useAssistantPreload(on: boolean): void {
  useEffect(() => {
    if (!on) return
    return whenIdle(() => void loadAssistantCall().catch(() => undefined))
  }, [on])
}

// The call screen's own classes for its two buttons before a call (AssistantCall.tsx: `main` and `quiet`).
// Kept the same by a unit test, which also compares what the two draw.
const main = 'inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-primary px-5 text-base font-semibold text-on-primary transition hover:bg-primary-hover disabled:opacity-50'
const quiet = 'inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-field bg-white px-5 text-base font-semibold text-text-primary transition hover:bg-surface disabled:opacity-50'

const NO_CONNECTION = 'We couldn’t reach the server. Check your connection and try again.'
/** How long her details form may take to arrive before the form's "Loading..." is shown */
const WAITING_SHOWN_AFTER_MS = 400

type Pressed = 'talk-to-assistant' | 'request-call-back'

export function LazyAssistantCall(props: Props) {
  const [Call, setCall] = useState<Call | null>(() => loaded)
  const [pressed, setPressed] = useState<Pressed | null>(null)
  const [failed, setFailed] = useState(false)
  /** Where the real call screen will be drawn: the element the stand-in button sits in */
  const holder = useRef<HTMLElement | null>(null)
  /** The keyboard is on the stand-in button: it is put on the real one when that takes its place */
  const focused = useRef(false)

  /** Asked for by the visitor (a press, "Try again"): a fetch that fails is said */
  const fetchNow = () => {
    setFailed(false)
    loadAssistantCall().then(
      (call) => setCall(() => call),
      () => {
        // never a dead button: the press is given up, the button can be pressed again, and a line says why
        setPressed(null)
        setFailed(true)
      }
    )
  }
  /** Fetched ahead (the pointer or the keyboard reaches her button): a failure says nothing, the press will ask again */
  const fetchAhead = () => {
    loadAssistantCall().then(
      (call) => setCall(() => call),
      () => undefined
    )
  }

  // Fetched as soon as the page is idle (at once when she is opened straight onto her form: the visitor has already asked for her)
  useEffect(() => {
    if (Call) return
    let on = true
    const go = () => {
      loadAssistantCall().then(
        (call) => on && setCall(() => call),
        // fetched ahead and failed: nothing is said (a press asks again). Opened onto her form: the visitor is waiting, so it is.
        () => on && props.opened && setFailed(true)
      )
    }
    if (props.opened) {
      go()
      return () => {
        on = false
      }
    }
    const off = whenIdle(go)
    return () => {
      on = false
      off()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when this mounts
  }, [])

  // The real call screen has just taken the stand-in's place. A press made before it arrived is carried out on
  // the real button; a keyboard that was on the stand-in button is put on the real one.
  useEffect(() => {
    if (!Call) return
    const real = holder.current?.querySelector<HTMLButtonElement>('[data-testid="talk-to-assistant"], [data-testid="request-call-back"]')
    if (pressed) {
      holder.current?.querySelector<HTMLButtonElement>(`[data-testid="${pressed}"]`)?.click()
      setPressed(null)
    } else if (focused.current) real?.focus({ preventScroll: true })
    focused.current = false
  }, [Call, pressed])

  if (Call) return <Call {...props} />

  // ---------- opened straight onto her details form: nothing of hers can be drawn until her code is here ----------
  if (props.opened && props.place.type === 'business' && props.available) {
    return <Waiting failed={failed} onRetry={fetchNow} />
  }

  // ---------- her button, as the call screen draws it before a call ----------
  const press = (which: Pressed) => () => {
    setPressed(which)
    fetchNow()
  }
  // reaching for the button fetches her at once, if the idle moment has not come yet
  const reach = {
    onPointerEnter: fetchAhead,
    onFocus: () => {
      focused.current = true
      fetchAhead()
    },
    onBlur: () => {
      focused.current = false
    },
  }
  return (
    <div
      data-testid="assistant"
      data-stage="idle"
      ref={(element) => {
        if (element) holder.current = element.parentElement
      }}
    >
      {props.available ? (
        <button type="button" className={`${main} w-full sm:w-auto`} disabled={pressed !== null} onClick={press('talk-to-assistant')} {...reach} data-testid="talk-to-assistant">
          <PhoneMark />
          {pressed !== null ? 'Starting…' : `Talk to ${ASSISTANT_NAME}`}
        </button>
      ) : (
        <button type="button" className={`${quiet} w-full sm:w-auto`} onClick={press('request-call-back')} {...reach} data-testid="request-call-back">
          Request a call-back
        </button>
      )}
      {props.available && <p className="mt-2 text-xs text-text-muted" data-testid="assistant-notice">{assistantNotice(props.businessName)}</p>}
      {failed && <p role="alert" className="mt-2 text-sm font-semibold text-danger" data-testid="assistant-not-loaded">{NO_CONNECTION}</p>}
    </div>
  )
}

/** The form's own "Loading..." (EstimateWidget's LoadingState), shown only when her form is slow to arrive */
function Waiting({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), WAITING_SHOWN_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  if (failed) {
    return (
      <div data-testid="assistant-not-loaded">
        <p role="alert" className="text-sm font-semibold text-danger">{NO_CONNECTION}</p>
        <button type="button" className={`${quiet} mt-4`} onClick={onRetry}>Try again</button>
      </div>
    )
  }
  if (!shown) return null
  return (
    <div className="flex flex-col items-center justify-center py-12" role="status" data-testid="assistant-loading">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mb-4"></div>
      <p className="text-text-muted text-sm">Loading...</p>
    </div>
  )
}

function PhoneMark() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106a1.125 1.125 0 00-1.173.417l-.97 1.293a1.125 1.125 0 01-1.21.38 12.035 12.035 0 01-7.143-7.143 1.125 1.125 0 01.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
    </svg>
  )
}
