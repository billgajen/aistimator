'use client'

import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { ASSISTANT_NAME, type CalendarWindow, type QuoteTimesResponse } from '@qolumns/shared'
import { LazyAssistantCall, useAssistantPreload } from '@/components/assistant/LazyAssistantCall'
import { TimePicker } from '@/components/calendar/TimePicker'
import { CALENDAR } from '@/lib/calendar/availability'
import { checkContact, contactRequirementOf } from '@/lib/contact-rules'
import { ASK_ANSWER, ASK_WORDS, START_LINE, START_WORDS, type StartChoice, type StartPick, type StartScreen as StartData } from '@/lib/start-screen'
import { START_LAYOUT, START_PRESENCE, startLayout } from './start-layout'
import { RequiredMark, StepHeadingLevel, StepTitle } from './StepTitle'

/**
 * T-217, T-218: the start screen of the quote link and the website form, and the three things it
 * leads to besides the form itself. ONE component for the quote link, a business's own address and
 * the form inside a business's page (it sizes to its frame like the form does).
 *
 *   - The business's logo and name at the top, then one line in its voice, then LARGE choices:
 *     cards that fill the width, each at least 96 px tall with a 40 px mark, a bold 20 px title
 *     and one line. "Get an instant estimate" is always first and is the one filled in the
 *     business's colour; the others are outlined. From 640 px they sit in a centred column no
 *     wider than 560 px (start-layout.ts holds the classes, lib/start-screen.ts the rule).
 *   - Under the choices, when the business has sent a quote, the small link "Already have a
 *     quote?" (it never counts as a choice and never makes a screen by itself).
 *   - The browser's own buttons and fields (so a keyboard and a screen reader work as they are),
 *     one short entrance on arrival and nothing else that moves (the global reduced-motion rule
 *     stills that too).
 *   - Each thing it leads to has "Back"; the form keeps what was typed in it.
 *
 * A business with only the form, and no quote sent yet, never renders any of this.
 */

export type StartView = 'start' | 'form' | 'talk' | 'visit' | 'ask'

/** A sub-view's own word in the address history: a choice other than the estimate, or the link */
export const viewOf = (pick: StartPick): StartView => (pick === 'estimate' ? 'form' : pick)

interface Business {
  tenantKey: string
  name: string
  logoUrl?: string | null
  tagline?: string | null
  contactRequirement?: string
  phoneExample?: string
  services: Array<{ id: string; name: string }>
}

const field = (hasError = false) =>
  `w-full min-h-[48px] px-4 py-3 text-base bg-white border rounded-xl placeholder:text-text-muted focus:outline-none focus:ring-2 transition ${hasError ? 'border-danger focus:border-danger' : 'border-field focus:border-primary'}`
const labelClass = 'block text-[13px] font-semibold text-text-primary mb-1.5'
const primary = 'flex-1 min-h-[48px] px-4 py-3.5 text-[15px] font-display font-bold bg-primary text-on-primary rounded-xl hover:bg-primary-hover active:scale-[0.995] disabled:opacity-50 transition'
const quiet = 'min-h-[48px] px-5 py-3 text-sm font-semibold text-text-secondary bg-surface border border-field rounded-xl transition disabled:opacity-50'

/** The mark of each choice: drawn, never a picture file, and hidden from a screen reader (the title says it) */
function Mark({ choice }: { choice: StartChoice }) {
  const paths: Record<StartChoice, React.ReactNode> = {
    estimate: (
      <>
        <path d="M7 3.5h7.5L19 8v12.5H7z" />
        <path d="M14.5 3.5V8H19" />
        <path d="M10 12.5h6M10 16h6" />
      </>
    ),
    talk: (
      <>
        <rect x="9" y="3.5" width="6" height="11" rx="3" />
        <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" />
      </>
    ),
    visit: (
      <>
        <rect x="4" y="5.5" width="16" height="15" rx="2" />
        <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
      </>
    ),
  }
  return (
    <svg viewBox="0 0 24 24" className={START_LAYOUT.mark} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[choice]}
    </svg>
  )
}

/** The business's name at the top: the page's heading on the quote link, one level down inside a business's own page */
function StartHead({ business, hosted }: { business: Business; hosted: boolean }) {
  const Tag = hosted ? 'h1' : 'h2'
  return (
    <div className="flex items-start justify-between gap-4 px-4 pt-5 sm:px-6 sm:pt-6">
      <div className="min-w-0">
        <Tag className="font-display text-lg font-bold leading-tight text-text-primary" data-testid="start-heading">{business.name}</Tag>
        {business.tagline && <p className="mt-0.5 text-xs text-text-muted">{business.tagline}</p>}
      </div>
      {business.logoUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- signed R2 URL
        <img src={business.logoUrl} alt="" className="h-9 max-w-[120px] object-contain object-right" />
      )}
    </div>
  )
}

function BackLink({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" onClick={onBack} className="-ml-1 mb-3 inline-flex min-h-[44px] items-center gap-1 px-1 text-sm font-semibold text-text-secondary underline underline-offset-2" data-testid="start-back">
      <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true"><path d="M7.5 3 4.5 6l3 3" strokeLinecap="round" strokeLinejoin="round" /></svg>
      Back
    </button>
  )
}

/** The top of the start screen: the business's logo, its name (the page's heading on the quote link), and one line in its voice */
function StartTop({ business, hosted }: { business: Business; hosted: boolean }) {
  const Tag = hosted ? 'h1' : 'h2'
  return (
    <div className="text-center" data-testid="start-top">
      {business.logoUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- signed R2 URL
        <img src={business.logoUrl} alt="" className={hosted ? START_PRESENCE.logoHosted : START_PRESENCE.logo} data-testid="start-logo" />
      )}
      <Tag className={hosted ? START_PRESENCE.nameHosted : START_PRESENCE.name} data-testid="start-heading">{business.name}</Tag>
      {business.tagline && <p className="mt-1 text-sm text-text-muted">{business.tagline}</p>}
      <p id="start-line" className={hosted ? START_PRESENCE.lineHosted : START_PRESENCE.line} data-testid="start-line">{START_LINE}</p>
    </div>
  )
}

/** The choices themselves (also drawn, as they are, on the public site: components/marketing/screens/LaunchScreens.tsx) */
export function Choices({ start, onChoose }: { start: Pick<StartData, 'choices'>; onChoose: (choice: StartChoice) => void }) {
  return (
    // one calm entrance, once, on arrival (stilled by the global reduced-motion rule)
    <ul className={`animate-fade-in-up ${startLayout(start.choices.length).list}`} data-testid="start-choices" aria-labelledby="start-line">
      {start.choices.map((choice) => {
        const first = choice === 'estimate'
        return (
          <li key={choice}>
            <button type="button" onClick={() => onChoose(choice)} className={`h-full ${START_LAYOUT.card} ${first ? START_LAYOUT.cardFirst : START_LAYOUT.cardOther}`} data-testid="start-choice" data-choice={choice}>
              <span className={first ? '' : 'text-primary'}><Mark choice={choice} /></span>
              <span className="min-w-0 flex-1">
                <span className={START_LAYOUT.title} data-testid="start-choice-title">{START_WORDS[choice].title(ASSISTANT_NAME)}</span>
                <span className={`${START_LAYOUT.line} ${first ? 'opacity-90' : 'text-text-secondary'}`}>{START_WORDS[choice].line}</span>
              </span>
              <svg viewBox="0 0 12 12" className={`h-4 w-4 shrink-0 ${first ? 'opacity-80' : 'text-text-muted'}`} fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true"><path d="M4.5 3 7.5 6l-3 3" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * T-218: "Already have a quote?", a small link under the choices and under the form. It opens the
 * same email flow "Ask about my quote" always had. It is never a choice.
 */
export function AskLink({ onAsk, className = '' }: { onAsk: () => void; className?: string }) {
  return (
    <p className={`text-center ${className}`}>
      <button type="button" onClick={onAsk} className="inline-flex min-h-[44px] items-center px-2 text-sm font-semibold text-text-secondary underline underline-offset-2 hover:text-text-primary" data-testid="ask-link">
        {ASK_WORDS.link}
      </button>
    </p>
  )
}

/** "Ask about my quote": an email address in, the same answer out whatever was found */
function AskQuote({ business, onBack, getToken, honeypot }: { business: Business; onBack: () => void; getToken: () => Promise<string | null>; honeypot: string }) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [answer, setAnswer] = useState<string | null>(null)
  const done = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (answer) done.current?.focus()
  }, [answer])
  const send = async () => {
    setError(null)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Please enter the email address your quote was sent to.')
    setBusy(true)
    try {
      const res = await fetch('/api/public/ask-quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantKey: business.tenantKey, email: email.trim(), turnstileToken: (await getToken()) ?? undefined, website: honeypot }) })
      const json = (await res.json().catch(() => null)) as { message?: string; error?: { message?: string } } | null
      if (!res.ok) setError(json?.error?.message ?? 'That could not be sent just now. Please try again in a minute.')
      else setAnswer(json?.message ?? ASK_ANSWER)
    } catch {
      setError('We could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="p-4 sm:p-6" data-testid="ask-quote">
      <BackLink onBack={onBack} />
      <StepTitle className="mb-2">{ASK_WORDS.title}</StepTitle>
      {answer ? (
        <>
          <p ref={done} tabIndex={-1} role="status" className="rounded-xl bg-mint px-4 py-3 text-sm text-text-primary focus:outline-none" data-testid="ask-answer">{answer}</p>
          <p className="mt-3 text-sm text-text-secondary">Nothing arrived? Check the address is the one your quote was sent to, or contact {business.name}.</p>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
          noValidate
        >
          <p className="mb-4 text-sm text-text-secondary">Type the email address your quote was sent to. We will email you its link.</p>
          <label htmlFor="ask-email" className={labelClass}>Your email<RequiredMark /></label>
          <input id="ask-email" type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? 'ask-error' : undefined} className={field(Boolean(error))} />
          {error && <p id="ask-error" role="alert" className="mt-1 text-xs text-danger">{error}</p>}
          <div className="mt-6 flex gap-3">
            <button type="submit" disabled={busy} className={primary} data-testid="ask-send">{busy ? 'Sending…' : 'Email me my quote'}</button>
          </div>
        </form>
      )}
    </div>
  )
}

interface BookedVisit {
  day: string
  arriving: string
  about: string | null
  email: string
}

/** Book a visit without an estimate: what it is about, who and where, then a time from the business's free times */
function VisitFlow({ business, minutes, onBack, getToken, honeypot }: { business: Business; minutes: number; onBack: () => void; getToken: () => Promise<string | null>; honeypot: string }) {
  const [stage, setStage] = useState<'about' | 'details' | 'time' | 'done'>('about')
  const [serviceId, setServiceId] = useState(business.services.length === 1 ? business.services[0]!.id : '')
  const [note, setNote] = useState('')
  const [contact, setContact] = useState({ name: '', email: '', phone: '' })
  const [address, setAddress] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  /** A field's message goes as soon as the field is typed in again */
  const mended = (key: string) => setErrors((now) => (key in now ? Object.fromEntries(Object.entries(now).filter(([k]) => k !== key)) : now))
  const [times, setTimes] = useState<(QuoteTimesResponse & { minutes?: number }) | null>(null)
  const [timesFailed, setTimesFailed] = useState(false)
  const [picked, setPicked] = useState<CalendarWindow | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [booked, setBooked] = useState<BookedVisit | null>(null)
  const top = useRef<HTMLDivElement>(null)
  const Heading = useContext(StepHeadingLevel)

  // each screen of the flow takes the focus at its heading, so a keyboard and a screen reader follow
  useEffect(() => {
    top.current?.querySelector<HTMLElement>('[data-testid=step-title]')?.focus({ preventScroll: true })
  }, [stage])

  const loadTimes = useCallback(() => {
    setTimesFailed(false)
    setTimes(null)
    fetch(`/api/public/visits?tenantKey=${encodeURIComponent(business.tenantKey)}`)
      .then((res) => (res.ok ? (res.json() as Promise<QuoteTimesResponse>) : Promise.reject(new Error('failed'))))
      .then(setTimes)
      .catch(() => setTimesFailed(true))
  }, [business.tenantKey])

  const toDetails = () => {
    if (note.length > CALENDAR.visitNoteLimit) return setErrors({ note: `Please keep this to ${CALENDAR.visitNoteLimit} characters.` })
    setErrors({})
    setStage('details')
  }
  const toTime = () => {
    const check = checkContact({ name: contact.name, email: contact.email, phone: contact.phone }, 'both')
    const found: Record<string, string> = { ...check.errors }
    if (address.trim().length < 5) found.address = 'Please enter the address we should come to.'
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setStage('time')
    if (!times) loadTimes()
  }
  const book = async () => {
    if (!picked) return setProblem('Please pick a time.')
    setBusy(true)
    setProblem(null)
    try {
      const res = await fetch('/api/public/visits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantKey: business.tenantKey, serviceId: serviceId || undefined, note, ...contact, address, window: { start: picked.start, end: picked.end }, turnstileToken: (await getToken()) ?? undefined, website: honeypot }),
      })
      const json = (await res.json().catch(() => null)) as { booking?: { day: string; arriving: string; about: string | null } | null; email?: string; error?: { code?: string; message?: string; fields?: Record<string, string> } } | null
      if (!res.ok || !json?.booking) {
        if (json?.error?.fields) {
          // something in the details: back to them, with what is wrong said beside it
          setErrors(json.error.fields)
          setStage(json.error.fields.note ? 'about' : json.error.fields.window ? 'time' : 'details')
        }
        if (json?.error?.code === 'TIME_TAKEN') {
          setPicked(null)
          loadTimes()
        }
        setProblem(json?.error?.message ?? 'We could not book the visit just now. Please try again.')
        return
      }
      setBooked({ day: json.booking.day, arriving: json.booking.arriving, about: json.booking.about, email: json.email ?? contact.email })
      setStage('done')
    } catch {
      setProblem('We could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const stepLine = (n: number) => <p className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">Step <span className="figure">{n}</span> of <span className="figure">3</span></p>
  const title = (text: string) => <Heading tabIndex={-1} className="mb-4 font-display text-xl font-bold text-text-primary focus:outline-none" data-testid="step-title">{text}</Heading>

  return (
    <div ref={top} className="p-4 sm:p-6" data-testid="visit-flow" data-stage={stage}>
      {stage === 'about' && (
        <>
          <BackLink onBack={onBack} />
          {stepLine(1)}
          {title('What would you like us to look at?')}
          <p className="-mt-2 mb-4 text-sm text-text-secondary">We come to you for about {minutes} minutes. You pick the time on the last step.</p>
          {business.services.length > 1 && (
            <fieldset className="mb-4">
              <legend className={labelClass}>What is it about? <span className="font-normal text-text-muted">(optional)</span></legend>
              {/* a few choices are rows to tap; a longer list is the browser's own picker */}
              {business.services.length <= 5 ? (
                <div className="space-y-2" data-testid="visit-services">
                  {business.services.map((service) => (
                    <label key={service.id} className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border border-field bg-white px-4 text-base text-text-primary has-[:checked]:border-primary has-[:checked]:bg-mint">
                      <input type="radio" name="visit-service" checked={serviceId === service.id} onChange={() => setServiceId(service.id)} className="h-4 w-4 accent-[var(--color-primary)]" />
                      {service.name}
                    </label>
                  ))}
                </div>
              ) : (
                <select aria-label="What is it about?" value={serviceId} onChange={(e) => setServiceId(e.target.value)} className={field()}>
                  <option value="">Choose…</option>
                  {business.services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
                </select>
              )}
            </fieldset>
          )}
          <label htmlFor="visit-note" className={labelClass}>Anything we should know <span className="font-normal text-text-muted">(optional)</span></label>
          <textarea id="visit-note" rows={3} maxLength={CALENDAR.visitNoteLimit} value={note} onChange={(e) => { setNote(e.target.value); mended('note') }} className={field(Boolean(errors.note))} />
          {errors.note && <p role="alert" className="mt-1 text-xs text-danger">{errors.note}</p>}
          <div className="mt-6 flex gap-3">
            <button type="button" onClick={toDetails} className={primary} data-testid="visit-next">Continue</button>
          </div>
        </>
      )}

      {stage === 'details' && (
        <>
          {stepLine(2)}
          {title('Who and where?')}
          <div className="space-y-4">
            <div>
              <label htmlFor="visit-name" className={labelClass}>Your name<RequiredMark /></label>
              <input id="visit-name" type="text" autoComplete="name" value={contact.name} onChange={(e) => { setContact({ ...contact, name: e.target.value }); mended('name') }} className={field(Boolean(errors.name))} />
              {errors.name && <p role="alert" className="mt-1 text-xs text-danger">{errors.name}</p>}
            </div>
            <div>
              <label htmlFor="visit-email" className={labelClass}>Email<RequiredMark /></label>
              <input id="visit-email" type="email" inputMode="email" autoComplete="email" value={contact.email} onChange={(e) => { setContact({ ...contact, email: e.target.value }); mended('email') }} className={field(Boolean(errors.email))} />
              {errors.email ? <p role="alert" className="mt-1 text-xs text-danger">{errors.email}</p> : <p className="mt-1 text-xs text-text-muted">Your confirmation goes here, with a link to change or cancel.</p>}
            </div>
            <div>
              <label htmlFor="visit-phone" className={labelClass}>Phone<RequiredMark /></label>
              <input id="visit-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder={business.phoneExample} value={contact.phone} onChange={(e) => { setContact({ ...contact, phone: e.target.value }); mended('phone') }} className={field(Boolean(errors.phone))} />
              {errors.phone && <p role="alert" className="mt-1 text-xs text-danger">{errors.phone}</p>}
            </div>
            <div>
              <label htmlFor="visit-address" className={labelClass}>Address we should come to<RequiredMark /></label>
              <textarea id="visit-address" rows={2} autoComplete="street-address" value={address} onChange={(e) => { setAddress(e.target.value); mended('address') }} className={field(Boolean(errors.address))} />
              {errors.address && <p role="alert" className="mt-1 text-xs text-danger">{errors.address}</p>}
            </div>
          </div>
          <div className="mt-6 flex gap-3">
            <button type="button" onClick={() => setStage('about')} className={quiet}>Back</button>
            <button type="button" onClick={toTime} className={primary} data-testid="visit-next">Continue</button>
          </div>
        </>
      )}

      {stage === 'time' && (
        <>
          {stepLine(3)}
          {title('Pick a time')}
          {timesFailed ? (
            <p role="alert" className="rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger">
              We could not load the free times. <button type="button" className="font-semibold underline underline-offset-2" onClick={loadTimes}>Try again</button>
            </p>
          ) : !times ? (
            <p role="status" className="text-sm text-text-secondary">Finding free times…</p>
          ) : times.days.length === 0 ? (
            <p className="rounded-xl bg-surface px-4 py-3 text-sm text-text-primary" data-testid="visit-no-times">{business.name} has no free times to book just now. Please contact them to arrange a visit.</p>
          ) : (
            <TimePicker times={times} value={picked} onChange={setPicked} legend="When should we come?" />
          )}
          {problem && <p role="alert" className="mt-3 rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger" data-testid="visit-problem">{problem}</p>}
          <div className="mt-6 flex gap-3">
            <button type="button" onClick={() => setStage('details')} disabled={busy} className={quiet}>Back</button>
            <button type="button" onClick={book} disabled={busy || !picked} className={primary} data-testid="visit-book">{busy ? 'Booking…' : 'Book this visit'}</button>
          </div>
        </>
      )}

      {stage === 'done' && booked && (
        <div className="animate-fade-in-up" data-testid="visit-done">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-text-muted">Visit booked</p>
          {title('Your visit is booked')}
          <div className="rounded-xl bg-mint px-4 py-4">
            <p className="font-display text-lg font-bold text-text-primary">{booked.day}</p>
            <p className="text-base text-text-primary">Arriving {booked.arriving}{booked.about ? <span className="text-text-secondary">, {booked.about}</span> : null}</p>
          </div>
          <p className="mt-4 text-sm text-text-secondary">We have emailed your confirmation, with a calendar file and a link to change or cancel, to:</p>
          <p className="mt-1 text-sm font-semibold text-text-primary [overflow-wrap:anywhere]" data-testid="visit-done-email">{booked.email}</p>
          <p className="mt-2 text-sm text-text-secondary">{business.name} will see you then.</p>
        </div>
      )}
    </div>
  )
}

export interface StartAreaProps {
  view: Exclude<StartView, 'form'>
  start: StartData
  business: Business
  /** The quote link page (the business's name is the page's heading) rather than a frame in a business's own page */
  hosted: boolean
  turnstileSiteKey?: string | null
  honeypot: string
  getToken: () => Promise<string | null>
  onChoose: (pick: StartPick) => void
  onBack: () => void
}

/** What is drawn in place of the form: the choices (large, on the page itself), or the one that was picked (in the form's card) */
export function StartArea({ view, start, business, hosted, turnstileSiteKey, honeypot, getToken, onChoose, onBack }: StartAreaProps) {
  // T-224 (C3): the call screen and the voice engine are no longer part of the form's first script. Where the
  // business has the assistant on, they are fetched as soon as the page is idle, so they are there before
  // "Talk to her" can be pressed; where it has not, they are never fetched.
  useAssistantPreload(Boolean(start.assistant))
  return (
    <div data-testid="start-area" data-view={view}>
      {view === 'start' ? (
        <div className={`px-4 pb-6 pt-8 sm:px-0 sm:pb-2 sm:pt-0 ${startLayout(start.choices.length).width}`}>
          <StartTop business={business} hosted={hosted} />
          <div className="mt-6 sm:mt-8">
            <Choices start={start} onChoose={onChoose} />
          </div>
          {start.ask && <AskLink onAsk={() => onChoose('ask')} className="mt-4" />}
        </div>
      ) : (
        <StartHead business={business} hosted={hosted} />
      )}
      {view === 'ask' && <AskQuote business={business} onBack={onBack} getToken={getToken} honeypot={honeypot} />}
      {view === 'visit' && <VisitFlow business={business} minutes={start.visit?.minutes ?? CALENDAR.defaultVisitMinutes} onBack={onBack} getToken={getToken} honeypot={honeypot} />}
      {view === 'talk' && (
        <div className="p-4 sm:p-6" data-testid="start-talk">
          <BackLink onBack={onBack} />
          <LazyAssistantCall
            place={{ type: 'business', tenantKey: business.tenantKey, placedOn: hosted ? 'quote_link' : 'widget', needs: contactRequirementOf(business.contactRequirement) }}
            businessName={business.name}
            logoUrl={business.logoUrl}
            engine={start.assistant?.engine ?? 'gemini'}
            available
            turnstileSiteKey={turnstileSiteKey}
            opened
          />
        </div>
      )}
    </div>
  )
}
