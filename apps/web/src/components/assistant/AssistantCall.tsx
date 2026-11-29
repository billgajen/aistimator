'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ASSISTANT_NAME, assistantNotice, formatMoney } from '@qolumns/shared'
import { useTurnstile } from '@/components/embed/useTurnstile'
import { CALL_ROUTES, VoiceCall, deviceId, type CallStart } from '@/lib/assistant/call-client'
import { DEMO_WORDS } from '@/lib/assistant/demo-words'
import { CHECK_ASK_MESSAGE, CHECK_NOT_RUN_MESSAGE, HUMAN_CHECK_MESSAGE } from '@/lib/assistant/human-check'
import type { CallResults } from '@/lib/assistant/results'
import type { CallCard } from '@/lib/assistant/tools'

/**
 * T-214: a call with a business's assistant. ONE component, for every place a call starts: the
 * customer's estimate page (she already knows the customer and the estimate, so no details form),
 * the quote link and the website form (T-215 places it there: a details form held to the
 * business's own contact rules, and the bot check), and the owner trying her from the portal.
 *
 * - Before the call: her button, with the notice under it. Calls are transcribed, never recorded.
 * - As it connects: a soft ring until she speaks, and plain help with the microphone question.
 * - The call screen: her name, the business, a calm mark that she is speaking or listening, Mute
 *   and End. As she works, cards appear: an estimate with its lines, the free times as choices to
 *   tap (tapping one books it, the same as saying it), and a confirmation when something is booked
 *   or sent.
 * - A clear end screen.
 * - If she cannot start (no minutes, a limit, the engine, a refused microphone) there is never a
 *   dead button: a plain line and "Request a call-back".
 *
 * T-218b: the bot check's element is drawn ONCE, by the component's one return, beside whatever
 * stage is on show (`stageView` draws the stages and holds no check). It used to sit inside the
 * details form, which is gone the moment a call starts, so the check never ran and every call from
 * the quote link and the website form was refused. The check starts when the details form opens,
 * and its token is taken while that form is still on screen.
 *
 * Large and phone first; every control is the browser's own (keyboard and screen reader), what
 * happens is said in words as well as drawn, and nothing here is an alert().
 */

export type CallPlace =
  | { type: 'estimate'; quoteId: string; token: string; knownPhone?: string | null }
  | { type: 'business'; tenantKey: string; placedOn: 'quote_link' | 'widget'; needs: 'email' | 'phone' | 'both' }
  | { type: 'owner' }
  /** T-219: the website's demo call with the example business: no details are asked for, and nothing she does is real */
  | { type: 'demo' }

interface Props {
  place: CallPlace
  businessName: string
  logoUrl?: string | null
  engine: 'gemini' | 'openai'
  /** A call can start now. False: only "Request a call-back" is offered. */
  available: boolean
  turnstileSiteKey?: string | null
  /** The call has ended (the owner's page reads its minutes again) */
  onEnded?: () => void
  /** T-217: the visitor has already chosen to talk to her (the start screen): open at her details form, not at her button */
  opened?: boolean
  /** T-219: a demo call could not start (a limit, the engine, the microphone): the site shows a sample call instead */
  onUnavailable?: () => void
}

type Stage = 'idle' | 'details' | 'connecting' | 'live' | 'ended' | 'unavailable' | 'sent'

const field = 'w-full min-h-[48px] rounded-xl border border-field bg-white px-4 py-3 text-base text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2'
const main = 'inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-primary px-5 text-base font-semibold text-on-primary transition hover:bg-primary-hover disabled:opacity-50'
const quiet = 'inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-field bg-white px-5 text-base font-semibold text-text-primary transition hover:bg-surface disabled:opacity-50'

/** The visitor asked for less motion: nothing glides */
const calm = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

const MIC_HELP = 'Your browser will ask to use your microphone. Choose "Allow" so she can hear you.'
const MIC_REFUSED = 'The microphone is switched off for this page, so the call could not start. You can allow it in your browser’s address bar and try again, or ask for a call back.'
const MIC_REFUSED_DEMO = 'The microphone is switched off for this page, so the demo could not start. You can allow it in your browser’s address bar and try again.'
const NOT_NOW = "Calls aren't available right now."

export function AssistantCall({ place, businessName, logoUrl, engine, available, turnstileSiteKey, onEnded, opened = false, onUnavailable }: Props) {
  const [stage, setStage] = useState<Stage>(opened && place.type === 'business' && available ? 'details' : 'idle')
  const [results, setResults] = useState<CallResults | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [contact, setContact] = useState({ name: '', email: '', phone: '' })
  const [picking, setPicking] = useState<string | null>(null)
  /** T-219: what the customer was promised when their call-back request was passed on */
  const [promise, setPromise] = useState<string | null>(null)
  /** The press has been made and the bot check's token is being taken: the details form is still on screen */
  const [starting, setStarting] = useState(false)
  const call = useRef<VoiceCall | null>(null)
  /** Which press of "Start" is under way: a press that was given up ("Not now") is not carried on with */
  const press = useRef(0)
  const heading = useRef<HTMLHeadingElement>(null)
  /** Cloudflare has put its box on screen for the visitor to tick */
  const [asked, setAsked] = useState(false)
  /** A call from a visitor we do not know passes the bot check first: the quote link, the website form, and the site's demo */
  const checked = place.type === 'business' || place.type === 'demo'
  const demo = place.type === 'demo'
  const { containerRef: turnstileRef, getToken, warm, whyNoToken } = useTurnstile(checked ? (turnstileSiteKey ?? undefined) : undefined, setAsked)
  const unavailable = useRef(onUnavailable)
  unavailable.current = onUnavailable
  const ended = useRef(onEnded)
  ended.current = onEnded

  // A page that is closed mid-call says so on its way out, so the call is ended and counted to this moment
  useEffect(() => {
    const leave = () => call.current?.end('the page was closed')
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [])

  // T-218b: the bot check runs as soon as the details form opens, so its token is there when Start is pressed
  useEffect(() => {
    if (stage === 'details') warm()
  }, [stage, warm])

  // …and when Cloudflare asks for a tick, its box (under the card) is brought into view
  useEffect(() => {
    if (asked) turnstileRef.current?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' })
  }, [asked, turnstileRef])

  // Each new screen takes the focus at its heading, so a keyboard and a screen reader follow the call.
  // A call that starts takes the top of the screen (on a phone the button is half-way down an estimate).
  useEffect(() => {
    if (stage === 'idle') return
    heading.current?.focus({ preventScroll: true })
    if (stage === 'connecting') heading.current?.closest('[data-testid=assistant]')?.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' })
  }, [stage])

  // What she puts on the screen is brought into view as it arrives, but never by scrolling past Mute and End:
  // when the newest card does not fit, the controls go to the top of the screen and the cards follow them.
  const cardsEnd = useRef<HTMLDivElement>(null)
  const controls = useRef<HTMLDivElement>(null)
  const cardCount = results?.cards?.length ?? 0
  useEffect(() => {
    const newest = cardsEnd.current?.lastElementChild
    if (cardCount === 0 || !newest || !controls.current) return
    const fits = newest.getBoundingClientRect().bottom <= window.innerHeight && controls.current.getBoundingClientRect().top >= 0
    if (!fits) controls.current.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' })
  }, [cardCount])

  const start = useCallback(async () => {
    setMessage(null)
    setFields({})
    const mine = ++press.current
    const next = new VoiceCall(
      engine,
      () => {
        const now = next.results
        setResults({ ...now })
        if (now.status === 'live') setStage((s) => (s === 'connecting' ? 'live' : s))
        if (now.status === 'ended') {
          setStage((s) => (s === 'live' ? 'ended' : s))
          ended.current?.()
        }
      },
      navigator.userAgent,
      CALL_ROUTES
    )
    call.current = next
    // The microphone is asked for from the press itself (a browser allows it only then)…
    const preparing = next.prepare()
    // …and the bot check's token is taken BEFORE the details form is left (T-218b). It is usually there already
    // (it was started when the form opened); one more try is made when the check could not load or timed out.
    let turnstileToken: string | null = null
    if (place.type === 'business' || place.type === 'demo') {
      setStarting(true)
      turnstileToken = await getToken(2)
      setStarting(false)
      if (press.current !== mine) return // given up while it was being taken
    }
    setStage('connecting')
    const ready = await preparing
    if (press.current !== mine) return
    if (!ready) {
      // the microphone was refused, or this browser has no audio: never a dead end
      const mic = /microphone/.test(next.results.endedBecause ?? '')
      setMessage(place.type === 'demo' ? (mic ? MIC_REFUSED_DEMO : 'The demo could not start in this browser.') : mic ? MIC_REFUSED : 'The call could not start in this browser. You can ask for a call back instead.')
      setStage('unavailable')
      if (place.type === 'demo') unavailable.current?.()
      return
    }
    try {
      const body =
        place.type === 'estimate'
          ? { quoteId: place.quoteId, token: place.token }
          : place.type === 'business'
            ? { tenantKey: place.tenantKey, placedOn: place.placedOn, contact, turnstileToken, ...(turnstileToken ? {} : { checkNote: whyNoToken() }) }
            : place.type === 'demo'
              ? { turnstileToken, ...(turnstileToken ? {} : { checkNote: whyNoToken() }) }
              : { ownerTest: true }
      const response = await fetch(place.type === 'demo' ? '/api/public/assistant/demo' : '/api/public/assistant/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, deviceId: deviceId(), sdp: ready.sdp }) })
      const json = (await response.json().catch(() => null)) as (CallStart & { error?: { code?: string; message?: string }; fields?: Record<string, string>; callBack?: boolean }) | null
      if (!response.ok || !json?.session) {
        next.end('the call could not be started')
        if (json?.fields) {
          setFields(json.fields)
          setStage('details')
          return
        }
        const code = json?.error?.code
        // Only Cloudflare's own "no" is told to the visitor as a failed human check: from its server, or in this
        // browser. A check that could not run is nobody's failure: a plain line, and the call-back form.
        const saidNo = code === 'HUMAN_CHECK' || (code === 'HUMAN_CHECK_NOT_RUN' && whyNoToken() === 'challenge-failed')
        // T-219: the demo says its own words (a busy day, a visitor's limit), and the site then shows a sample call
        setMessage(saidNo ? HUMAN_CHECK_MESSAGE : place.type === 'demo' ? (json?.error?.message ?? DEMO_WORDS.notNow) : code === 'HUMAN_CHECK_NOT_RUN' ? CHECK_NOT_RUN_MESSAGE : code === 'NO_TEST_MINUTES' ? (json?.error?.message ?? NOT_NOW) : NOT_NOW)
        setStage('unavailable')
        if (place.type === 'demo') unavailable.current?.()
        return
      }
      next.connect({ ...json, typical: json.typical ?? [], instruction: '' })
    } catch {
      next.end('the call could not be started')
      setMessage('We couldn’t reach the server. Check your connection and try again.')
      setStage('unavailable')
      if (place.type === 'demo') unavailable.current?.()
    }
  }, [engine, place, contact, getToken, whyNoToken])

  const cards = results?.cards ?? []
  const shown: CallCard[] = cards.slice(-3).map((c) => c.card)
  const done = cards.map((c) => c.card).filter((c): c is Extract<CallCard, { type: 'done' }> => c.type === 'done')
  const canAskBack = place.type !== 'owner' && place.type !== 'demo'
  const box = 'rounded-2xl border border-border bg-white p-5 sm:p-6'

  const stageView = () => {
  // ---------- before a call ----------
  if (stage === 'idle') {
    return (
      <div data-testid="assistant" data-stage="idle">
        {available ? (
          <button
            type="button"
            className={`${main} w-full sm:w-auto`}
            disabled={starting}
            onClick={() => (place.type === 'business' ? setStage('details') : void start())}
            // the demo has no details form to open first: its bot check starts as the visitor reaches for the button
            onPointerEnter={demo ? warm : undefined}
            onFocus={demo ? warm : undefined}
            data-testid="talk-to-assistant"
          >
            <PhoneMark />
            {starting ? 'Starting…' : `Talk to ${ASSISTANT_NAME}`}
          </button>
        ) : place.type === 'owner' ? (
          <p className="rounded-xl bg-surface px-4 py-3 text-sm text-text-secondary" data-testid="no-test-minutes">You have used this month&rsquo;s test minutes. They start again next month.</p>
        ) : (
          <button type="button" className={`${quiet} w-full sm:w-auto`} onClick={() => setStage('unavailable')} data-testid="request-call-back">
            Request a call-back
          </button>
        )}
        {available && <p className="mt-2 text-xs text-text-muted" data-testid="assistant-notice">{demo ? DEMO_WORDS.notice : assistantNotice(businessName)}</p>}
        {demo && asked && <p role="status" className="mt-3 rounded-xl bg-surface px-4 py-3 text-sm font-semibold text-text-primary" data-testid="human-check-ask">{starting ? CHECK_ASK_MESSAGE.starting : CHECK_ASK_MESSAGE.before}</p>}
      </div>
    )
  }

  // ---------- the details form (a visitor we do not know yet) ----------
  if (stage === 'details' && place.type === 'business') {
    return (
      <form
        className={box}
        data-testid="assistant"
        data-stage="details"
        onSubmit={(e) => {
          e.preventDefault()
          void start()
        }}
      >
        <h2 ref={heading} tabIndex={-1} className="font-display text-lg font-bold text-text-primary focus:outline-none">Before you talk to {ASSISTANT_NAME}</h2>
        <p className="mt-1 text-sm text-text-secondary">So {businessName} can follow up.</p>
        <div className="mt-4 space-y-4">
          <Field id="call-name" label="Your name" required value={contact.name} error={fields.name} autoComplete="name" onChange={(name) => setContact({ ...contact, name })} />
          <Field id="call-email" label="Email" type="email" required={place.needs !== 'phone'} value={contact.email} error={fields.email} autoComplete="email" onChange={(email) => setContact({ ...contact, email })} />
          <Field id="call-phone" label="Phone" type="tel" required={place.needs !== 'email'} value={contact.phone} error={fields.phone} autoComplete="tel" onChange={(phone) => setContact({ ...contact, phone })} />
        </div>
        <p className="mt-4 text-xs text-text-muted" data-testid="assistant-notice">{assistantNotice(businessName)}</p>
        <p className="mt-1 text-xs text-text-muted">{MIC_HELP}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="submit" className={main} disabled={starting} data-testid="start-call"><PhoneMark />{starting ? 'Starting…' : 'Start the call'}</button>
          <button
            type="button"
            className={quiet}
            onClick={() => {
              // a press under way is given up: its microphone is closed and it goes no further
              press.current += 1
              call.current?.end('ended before it connected')
              setStarting(false)
              setStage('idle')
            }}
          >
            Not now
          </button>
        </div>
        {/* Cloudflare's box is under this card and says little: what to do with it is said here, in words */}
        {asked && <p role="status" className="mt-4 rounded-xl bg-surface px-4 py-3 text-sm font-semibold text-text-primary" data-testid="human-check-ask">{starting ? CHECK_ASK_MESSAGE.starting : CHECK_ASK_MESSAGE.before}</p>}
      </form>
    )
  }

  // ---------- she cannot start: never a dead button ----------
  if (stage === 'unavailable' || stage === 'sent') {
    return (
      <div className={box} data-testid="assistant" data-stage={stage}>
        {stage === 'sent' ? (
          <div role="status">
            <h2 ref={heading} tabIndex={-1} className="font-display text-lg font-bold text-text-primary focus:outline-none">Thanks. {businessName} will call you back</h2>
            {/* T-219: what happens next, specifically: the promise the business was given to keep */}
            <p className="mt-1 text-sm text-text-secondary" data-testid="call-back-promise">{promise ?? 'They have your details and what you told them.'}</p>
          </div>
        ) : (
          <>
            <h2 ref={heading} tabIndex={-1} className="font-display text-lg font-bold text-text-primary focus:outline-none">{canAskBack ? 'Request a call-back' : 'The call could not start'}</h2>
            <p className="mt-1 text-sm text-text-secondary" data-testid="assistant-message">{message ?? (canAskBack ? `${businessName} will call you back.` : NOT_NOW)}</p>
            {canAskBack ? (
              <CallBackForm place={place} businessName={businessName} contact={contact} turnstileToken={getToken} onSent={(told) => { setPromise(told ?? null); setStage('sent') }} onBack={available ? () => setStage('idle') : undefined} />
            ) : (
              <button type="button" className={`${quiet} mt-4`} onClick={() => setStage('idle')}>Back</button>
            )}
          </>
        )}
      </div>
    )
  }

  // ---------- connecting, the call, and its end ----------
  const live = stage === 'live'
  const speaking = live && results?.speaking === true
  return (
    <section className={`${box} scroll-mt-4`} aria-label={`Call with ${ASSISTANT_NAME}`} data-testid="assistant" data-stage={stage}>
      <div className="flex items-center gap-4">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-mint">
          {logoUrl ? <img src={logoUrl} alt="" className="h-full w-full object-contain p-1.5" /> : <span className="font-display text-xl font-bold text-primary" aria-hidden="true">{ASSISTANT_NAME.charAt(0)}</span>}
        </span>
        <div className="min-w-0 flex-1">
          <h2 ref={heading} tabIndex={-1} className="font-display text-xl font-bold text-text-primary focus:outline-none">{ASSISTANT_NAME}</h2>
          <p className="truncate text-sm text-text-secondary">{businessName}&apos;s AI assistant</p>
        </div>
        {live && <span className="figure shrink-0 text-sm text-text-muted" aria-label="Length of the call" data-testid="call-clock">{clock(results?.seconds ?? 0)}</span>}
      </div>

      {stage === 'connecting' && (
        <div className="mt-5" role="status" data-testid="call-connecting">
          <p className="text-base font-semibold text-text-primary">Calling {ASSISTANT_NAME}…</p>
          <p className="mt-1 text-sm text-text-secondary">{MIC_HELP}</p>
          <button type="button" className={`${quiet} mt-4`} onClick={() => { press.current += 1; call.current?.end('ended before it connected'); setStage('idle') }}>Cancel</button>
        </div>
      )}

      {live && (
        <>
          <div className="mt-5 flex items-center gap-3" role="status" aria-live="polite" data-testid="call-state">
            <span className="voice-bars flex h-8 items-center gap-1" data-speaking={speaking ? 'true' : 'false'} aria-hidden="true">
              <span className="voice-bar block h-8 w-1.5 rounded-full bg-primary" />
              <span className="voice-bar block h-8 w-1.5 rounded-full bg-primary" />
              <span className="voice-bar block h-8 w-1.5 rounded-full bg-primary" />
            </span>
            <span className="text-sm font-semibold text-text-primary">{results?.muted ? 'You are muted' : speaking ? `${ASSISTANT_NAME} is speaking` : 'Listening'}</span>
          </div>

          {/* Mute and End come before the cards, and the screen never scrolls past them to show a card:
              in reach on a phone however much she puts on the screen */}
          <div className="mt-4 grid scroll-mt-3 grid-cols-2 gap-3" data-testid="call-controls" ref={controls}>
            <button type="button" className={quiet} aria-pressed={results?.muted === true} onClick={() => call.current?.setMuted(!results?.muted)} data-testid="call-mute">
              {results?.muted ? 'Unmute' : 'Mute'}
            </button>
            <button type="button" className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-danger px-5 text-base font-semibold text-white transition hover:opacity-90" onClick={() => call.current?.end()} data-testid="call-end">
              End call
            </button>
          </div>

          {shown.length > 0 && (
            <div className="mt-5 space-y-3" aria-live="polite" data-testid="call-cards" ref={cardsEnd}>
              {shown.map((card, i) => (
                <Card
                  key={`${card.type}-${cards.length - shown.length + i}`}
                  card={card}
                  locale={typeof navigator === 'undefined' ? 'en-US' : navigator.language}
                  picking={picking}
                  onPick={async (slot, kind) => {
                    setPicking(slot)
                    await call.current?.pick(slot, kind)
                    setPicking(null)
                  }}
                />
              ))}
            </div>
          )}

          <p className="mt-3 text-xs text-text-muted">{assistantNotice(businessName)}</p>
        </>
      )}

      {stage === 'ended' && (
        <div className="mt-5" role="status" data-testid="call-ended">
          <p className="text-base font-semibold text-text-primary">The call has ended</p>
          <p className="mt-1 text-sm text-text-secondary">
            {place.type === 'owner' ? 'Your notes of this call are on this page, and in your email.' : place.type === 'demo' ? DEMO_WORDS.ended : `${businessName} has the notes of your call and will follow up.`}
          </p>
          {done.length > 0 && (
            <ul className="mt-4 space-y-2">
              {done.map((card, i) => (
                <li key={i} className="flex gap-3 rounded-xl bg-mint px-4 py-3 text-sm">
                  <span className="font-semibold text-secondary" aria-hidden="true">✓</span>
                  <span><span className="block font-semibold text-text-primary">{card.title}</span><span className="block text-text-secondary">{card.text}</span></span>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className={`${quiet} mt-4`} onClick={() => { setResults(null); setStage('idle') }}>Close</button>
        </div>
      )}
    </section>
  )
  }

  // The component's ONE return. The bot check's element is here, beside the stage and never inside one, so it
  // is on the page from the first screen to the last: getToken() always has it, whatever the call has moved on to.
  // (Cloudflare draws in it only when it asks the visitor for a tap; otherwise it takes no room.)
  return (
    <>
      {stageView()}
      {checked && <div ref={turnstileRef} className="flex justify-center empty:hidden [&:not(:empty)]:mt-3" data-testid="human-check" />}
    </>
  )
}

function PhoneMark() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106a1.125 1.125 0 00-1.173.417l-.97 1.293a1.125 1.125 0 01-1.21.38 12.035 12.035 0 01-7.143-7.143 1.125 1.125 0 01.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
    </svg>
  )
}

function Field({ id, label, value, onChange, error, required, type = 'text', autoComplete }: { id: string; label: string; value: string; onChange: (value: string) => void; error?: string; required?: boolean; type?: string; autoComplete?: string }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-semibold text-text-primary">
        {label} <span className="font-normal text-text-muted">{required ? '(required)' : '(optional)'}</span>
      </label>
      <input id={id} type={type} value={value} autoComplete={autoComplete} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} className={field} />
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  )
}

/** What appears on the call screen as she works */
function Card({ card, locale, picking, onPick }: { card: CallCard; locale: string; picking: string | null; onPick: (slot: string, kind: string) => void }) {
  if (card.type === 'estimate') {
    return (
      <div className="rounded-xl border border-border bg-background p-4 animate-fade-in-up" data-testid="card-estimate">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">Estimate</p>
        <p className="mt-1 text-base font-semibold text-text-primary">{card.service}</p>
        <ul className="mt-3 space-y-1.5 text-sm">
          {card.lines.map((line, i) => (
            <li key={i} className="flex justify-between gap-4">
              <span className="min-w-0 text-text-secondary">{line.label}</span>
              <span className="figure shrink-0 text-text-primary">{formatMoney(line.amount, card.currency, locale)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 flex items-baseline justify-between gap-4 border-t border-border pt-3">
          <span className="text-sm font-semibold text-text-primary">Total</span>
          <span className="figure text-2xl text-text-primary" data-testid="card-total">{formatMoney(card.total, card.currency, locale)}</span>
        </p>
        <p className="mt-1 text-xs text-text-muted">{card.note}</p>
      </div>
    )
  }
  if (card.type === 'times') {
    return (
      <div className="rounded-xl border border-border bg-background p-4 animate-fade-in-up" data-testid="card-times">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">{card.kind === 'visit' ? 'Free times for a visit' : 'Free times for a call back'}</p>
        <p className="mt-1 text-sm text-text-secondary">Tap one to book it, or tell {ASSISTANT_NAME} which you would like.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {card.slots.map((slot) => (
            <button key={slot.id} type="button" disabled={picking !== null} onClick={() => onPick(slot.id, card.kind)} className="min-h-[48px] rounded-xl border border-field bg-white px-4 py-3 text-left text-sm font-semibold text-text-primary transition hover:bg-mint disabled:opacity-50" data-testid="card-time">
              {picking === slot.id ? 'Booking…' : slot.when}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-text-muted">Times are in {card.zone}.</p>
      </div>
    )
  }
  return (
    <div className="flex gap-3 rounded-xl border border-secondary-line bg-mint p-4 animate-fade-in-up" data-testid="card-done">
      <span className="font-semibold text-secondary" aria-hidden="true">✓</span>
      <span className="min-w-0 text-sm"><span className="block font-semibold text-text-primary">{card.title}</span><span className="block text-text-secondary">{card.text}</span></span>
    </div>
  )
}

/** "Request a call-back": what a customer is offered when a call cannot start */
function CallBackForm({ place, businessName, contact, turnstileToken, onSent, onBack }: { place: CallPlace; businessName: string; contact: { name: string; email: string; phone: string }; turnstileToken: () => Promise<string | null>; onSent: (promise?: string) => void; onBack?: () => void }) {
  const known = place.type === 'estimate'
  const [name, setName] = useState(contact.name)
  const [phone, setPhone] = useState(place.type === 'estimate' ? (place.knownPhone ?? '') : contact.phone)
  const [email, setEmail] = useState(contact.email)
  const [reason, setReason] = useState('')
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fields, setFields] = useState<Record<string, string>>({})

  async function send() {
    setBusy(true)
    setError(null)
    setFields({})
    try {
      const where = place.type === 'estimate' ? { quoteId: place.quoteId, token: place.token } : place.type === 'business' ? { tenantKey: place.tenantKey, placedOn: place.placedOn, contact: { name, email, phone }, turnstileToken: await turnstileToken() } : {}
      const response = await fetch('/api/public/assistant/call-back', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...where, phone, reason, when }) })
      const json = (await response.json().catch(() => null)) as { promise?: string; error?: { message?: string }; fields?: Record<string, string> } | null
      if (response.ok) return onSent(json?.promise)
      setFields(json?.fields ?? {})
      setError(json?.error?.message ?? 'We couldn’t send that just now. Please try again.')
    } catch {
      setError('We couldn’t reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="mt-4 space-y-4"
      data-testid="call-back-form"
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      {!known && <Field id="back-name" label="Your name" required value={name} error={fields.name} autoComplete="name" onChange={setName} />}
      <Field id="back-phone" label="Phone number to call" type="tel" required={!known} value={phone} error={fields.phone} autoComplete="tel" onChange={setPhone} />
      {!known && <Field id="back-email" label="Email" type="email" value={email} error={fields.email} autoComplete="email" onChange={setEmail} />}
      <div>
        <label htmlFor="back-reason" className="mb-1.5 block text-[13px] font-semibold text-text-primary">What is it about? <span className="font-normal text-text-muted">(optional)</span></label>
        <textarea id="back-reason" rows={3} maxLength={600} value={reason} onChange={(e) => setReason(e.target.value)} className={field} />
      </div>
      <Field id="back-when" label="Best time to call" value={when} onChange={setWhen} />
      {error && <p role="alert" className="text-sm font-semibold text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={main} data-testid="send-call-back">{busy ? 'Sending…' : `Ask ${businessName} to call me`}</button>
        {onBack && <button type="button" className={quiet} onClick={onBack}>Back</button>}
      </div>
    </form>
  )
}
