'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ASSISTANT_NAME, ASSISTANT_PACE_WORDS, ASSISTANT_PRICE_WORDS, ESTIMATE_CALLS_WORDS, minutesLine, type AssistantPace, type AssistantPriceMode } from '@qolumns/shared'
import { WorkingHours } from '@/components/calendar/WorkingHours'
import { checkAvailability, type Availability } from '@/lib/calendar/availability'
import { playVoicePreview } from '@/lib/assistant/preview-client'
import { AssistantCall } from './AssistantCall'
import { Bar, Toggle, choice, field, h2, main, quiet, type PageState } from './parts'

/**
 * T-214 to T-216: the pieces of her settings. Each is one part of the Settings tab AND one step of
 * the guided setup, so a setting is the same control wherever it is met. Every change saves at
 * once and says so. Nothing here is yellow, and nothing animates in (the dashboard's rules).
 */

const PRICE_CHOICES: Array<{ value: AssistantPriceMode; note: string }> = [
  { value: 'full', note: 'She asks your questions and gives an estimate from your price list.' },
  { value: 'typical', note: 'She says what a job normally costs. For a proper estimate she takes the details for you.' },
  { value: 'off', note: 'She never says a price. She takes the details for you.' },
]

// T-215: how fast she speaks. Normal is already calm; slower is for callers who want more time.
const PACE_CHOICES: Array<{ value: AssistantPace; note: string }> = [
  { value: 'normal', note: 'Calm and unhurried, in short sentences.' },
  { value: 'slower', note: 'Clearly slower, with a pause after each sentence and before a price or a time.' },
]

/** What a price setting means for a call, in one clause: said beside the test call so that nobody is surprised by it */
const PRICE_MEANS: Record<AssistantPriceMode, string> = {
  full: 'she gives estimates from your price list',
  typical: "she gives typical prices only, and no estimate for a caller's own job",
  off: 'she will not say any price',
}

/** On or off, and the minutes. T-216: once she is on she stays on until the business turns her off here. */
export function StatusPart({ state }: { state: PageState }) {
  const page = state.page!
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="as-status" className={h2} data-testid="assistant-status">{page.enabled ? `${ASSISTANT_NAME} is on` : `${ASSISTANT_NAME} is off`}</h2>
          <p className="mt-1 text-sm text-text-secondary">
            {page.enabled
              ? page.minutes.left
                ? // T-226: estimate pages have her only when the business switches that on (below)
                  `Customers can call her from your website form and quote link${page.switches.estimateCalls ? ', and from their estimates' : ''}. She stays on until you switch her off.`
                : `Your minutes are used, so customers see "Request a call-back" in her place.`
              : 'Customers do not see her. Switch her on when you are ready.'}
          </p>
        </div>
        <button type="button" role="switch" aria-checked={page.enabled} className={page.enabled ? quiet : main} onClick={() => state.save({ enabled: !page.enabled }, page.enabled ? `${ASSISTANT_NAME} is off. Customers no longer see her.` : `${ASSISTANT_NAME} is on.`)} data-testid="assistant-switch">
          {page.enabled ? 'Switch her off' : 'Switch her on'}
        </button>
      </div>
      <div className="mt-5 border-t border-border pt-5">
        <Bar state={page.minutes} label={minutesLine(page.minutes)} />
        <p className="mt-2 text-xs text-text-muted">
          Web calls and phone calls share these minutes, each counted in steps of ten seconds. When the minutes run out a call under way is never cut off; after it, customers are offered a call back, and a phone caller can leave their reason and number. <Link href="/app/settings/billing" className="font-semibold text-primary underline underline-offset-2">Your plan</Link>
        </p>
      </div>
    </>
  )
}

/** Call her as a customer would, on the owner's own test minutes */
export function TryPart({ state, businessName }: { state: PageState; businessName: string }) {
  const page = state.page!
  return (
    <>
      <div>
        <AssistantCall place={{ type: 'owner' }} businessName={businessName} engine={page.engine} available={page.testMinutes.left} onEnded={() => setTimeout(state.load, 4000)} />
      </div>
      {/* T-215: a test call follows the settings. Said here, because a call made with "No prices" looks like a fault. */}
      <p className="mt-3 text-sm text-text-secondary" data-testid="test-call-settings">
        She follows your settings on this call. Prices: <span className="font-semibold text-text-primary">{ASSISTANT_PRICE_WORDS[page.switches.prices]}</span>, so {PRICE_MEANS[page.switches.prices]}. Speaking pace: <span className="font-semibold text-text-primary">{ASSISTANT_PACE_WORDS[page.pace]}</span>.
      </p>
      <p className="mt-2 text-xs text-text-muted" data-testid="test-minutes">{page.testMinutes.usedMinutes} of {page.testMinutes.limitMinutes} test minutes used this month. An estimate she sends you is a test, and these calls never use your plan&apos;s minutes.</p>
    </>
  )
}

/**
 * T-216: the working-hours part of Availability, inline, for a business with the calendar and no
 * hours saved yet. It saves to the CALENDAR (the same route its Availability page uses, with that
 * page's defaults for everything else): there is one place for a business's hours.
 */
function HoursInline({ state }: { state: PageState }) {
  const [value, setValue] = useState<Availability | null>(null)
  const [zone, setZone] = useState('')
  const [zoneSet, setZoneSet] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    fetch('/api/calendar/availability')
      .then((res) => (res.ok ? (res.json() as Promise<{ availability: Availability; timeZone: string; timeZoneSet: boolean }>) : Promise.reject(new Error('failed'))))
      .then((json) => {
        setValue(json.availability)
        setZoneSet(json.timeZoneSet)
        // the business's own zone once it has one; this device's until then
        setZone(json.timeZoneSet ? json.timeZone : Intl.DateTimeFormat().resolvedOptions().timeZone || json.timeZone)
      })
      .catch(() => setError('Your hours could not be loaded. You can set them in Calendar.'))
  }, [])
  if (!value) return error ? <p className="mt-3 text-sm text-danger" role="alert">{error}</p> : null
  const save = async () => {
    const check = checkAvailability(value)
    if (!check.ok) return setError(check.errors.week ?? 'Check your hours.')
    setBusy(true)
    setError(null)
    const res = await fetch('/api/calendar/availability', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ availability: value, timeZone: zone }) }).catch(() => null)
    const json = res ? ((await res.json().catch(() => null)) as { error?: { message?: string } } | null) : null
    setBusy(false)
    if (!res?.ok) return setError(json?.error?.message ?? 'Your hours could not be saved. Please try again.')
    state.say('Saved. She books visits and call backs inside these hours.')
    state.load()
  }
  return (
    <div className="mt-3 rounded-xl border border-border p-4" data-testid="hours-inline">
      <p className="text-sm font-semibold text-text-primary">When can she book you?</p>
      <p className="mt-1 text-sm text-text-secondary">Your working days and hours. She books visits and call backs inside them. These are your calendar&apos;s own hours: you can change them, and the rest of your availability, in <Link href="/app/calendar/availability" className="font-semibold text-primary underline underline-offset-2">Calendar</Link>.</p>
      <WorkingHours week={value.week} onChange={(week) => setValue({ ...value, week })} error={error ?? undefined} />
      {!zoneSet && <p className="mt-2 text-xs text-text-muted">Times are in your time zone, {zone.replace(/_/g, ' ')} (taken from this device). You can change it in Settings.</p>}
      <button type="button" className={`${main} mt-3`} disabled={busy} onClick={save} data-testid="save-hours">Save my hours</button>
    </div>
  )
}

/** Prices: how she answers a question about price (T-230: its own part, under "How she answers") */
export function PricesPart({ state }: { state: PageState }) {
  const page = state.page!
  const { save } = state
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-text-primary">Prices</legend>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {PRICE_CHOICES.map((c) => (
          <label key={c.value} className={choice}>
            <input type="radio" name="as-prices" checked={page.switches.prices === c.value} onChange={() => save({ prices: c.value })} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-primary)]" />
            <span className="min-w-0 text-sm"><span className="block font-semibold text-text-primary">{ASSISTANT_PRICE_WORDS[c.value]}</span><span className="block text-xs text-text-secondary">{c.note}</span></span>
          </label>
        ))}
      </div>
      <p className="mt-1 text-xs text-text-muted">A price always comes from your price list. She never takes one from your website, a document or your notes.</p>
    </fieldset>
  )
}

/** Bookings (with the hours), answering questions, general advice, calls from an estimate */
export function SwitchesPart({ state }: { state: PageState }) {
  const page = state.page!
  const { save } = state
  return (
    <div className="divide-y divide-border">
      <div>
        <Toggle id="as-bookings" checked={page.switches.bookings} onChange={(on) => save({ bookings: on })} title="Bookings" note="She books a visit or a call back into your calendar. Off, or with no calendar, she takes the time that suits them for you." />
        {/* T-216: bookings on, a calendar, and no hours saved yet: the hours are asked for here, and saved to the calendar */}
        {page.switches.bookings && page.calendar.open && !page.calendar.saved && <HoursInline state={state} />}
        {page.switches.bookings && page.calendar.open && page.calendar.saved && <p className="pb-3 pl-8 text-xs text-text-muted" data-testid="hours-saved">She books inside your working hours. <Link href="/app/calendar/availability" className="font-semibold text-primary underline underline-offset-2">Change them in Calendar</Link></p>}
      </div>
      <Toggle id="as-questions" checked={page.switches.questions} onChange={(on) => save({ questions: on })} title="Answering questions" note="She answers from your services, your terms, what you have taught her and your own answers. Off, she offers a call back for anything that is not a price or a booking." />
      <Toggle id="as-advice" checked={page.switches.advice} onChange={(on) => save({ advice: on })} title="General advice" note="A sentence or two of basic advice about the kind of work you do, always ending that you will confirm." />
      {/* T-226: off until the business switches it on */}
      <Toggle id="as-estimate-calls" checked={page.switches.estimateCalls === true} onChange={(on) => save({ estimateCalls: on })} title={ESTIMATE_CALLS_WORDS.title} note={ESTIMATE_CALLS_WORDS.note} />
    </div>
  )
}

/** What counts as urgent: she alerts the business at once for it */
export function UrgentPart({ state }: { state: PageState }) {
  const page = state.page!
  const { save } = state
  const [urgent, setUrgent] = useState(page.urgent ?? '')
  return (
    <div>
      <label htmlFor="as-urgent" className="block text-sm font-semibold text-text-primary">What counts as urgent for you <span className="font-normal text-text-muted">(optional)</span></label>
      <textarea id="as-urgent" rows={2} maxLength={page.limits.urgent} value={urgent} onChange={(e) => setUrgent(e.target.value)} className={`${field} mt-1.5`} />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" className={quiet} onClick={() => save({ urgent })}>Save</button>
        <p className="text-xs text-text-muted">For anything like it she alerts you at once, by email and on your phone, and tells the caller someone will call back.</p>
      </div>
    </div>
  )
}

/** Prices, bookings, answering questions, general advice, and what counts as urgent (the guided setup's step) */
export function DoesPart({ state }: { state: PageState }) {
  return (
    <>
      <PricesPart state={state} />
      <div className="mt-3"><SwitchesPart state={state} /></div>
      <div className="mt-3 border-t border-border pt-4"><UrgentPart state={state} /></div>
    </>
  )
}

/** Her opening line (T-230: the first thing under "How she answers") */
export function GreetingPart({ state }: { state: PageState }) {
  const page = state.page!
  const { save } = state
  const [greeting, setGreeting] = useState(page.greeting ?? '')
  return (
    <div>
      <label htmlFor="as-greeting" className="block text-sm font-semibold text-text-primary">Opening line <span className="font-normal text-text-muted">(optional, one sentence)</span></label>
      <div className="mt-1.5 flex flex-wrap gap-2">
        <input id="as-greeting" type="text" maxLength={page.limits.greeting} value={greeting} onChange={(e) => setGreeting(e.target.value)} className={`${field} min-w-0 flex-1`} />
        <button type="button" className={quiet} onClick={() => save({ greeting })}>Save</button>
      </div>
      <p className="mt-1 text-xs text-text-muted">She says it first, then that she is {ASSISTANT_NAME}, your AI assistant. Leave it empty for &quot;Hello there&quot;.</p>
    </div>
  )
}

/** Her voice, with "Hear it" */
export function VoicePart({ state }: { state: PageState }) {
  const page = state.page!
  const { save } = state
  const [playing, setPlaying] = useState<string | null>(null)
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-text-primary">Voice</legend>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2">
        {page.voices.map((voice) => (
          <li key={voice} className="flex items-center justify-between gap-3 rounded-xl border border-field bg-white px-3 py-2 has-[:checked]:border-primary has-[:checked]:bg-mint">
            <label className="flex min-h-[44px] flex-1 cursor-pointer items-center gap-2.5 text-sm font-semibold text-text-primary">
              <input type="radio" name="as-voice" checked={page.voice === voice} onChange={() => save({ voice })} className="h-4 w-4 accent-[var(--color-primary)]" />
              {voice}
            </label>
            {page.engine === 'gemini' && (
              <button
                type="button"
                className="min-h-[44px] px-2 text-sm font-semibold text-primary underline underline-offset-2 disabled:opacity-50"
                disabled={playing !== null}
                aria-label={`Hear ${voice}`}
                onClick={async () => {
                  setPlaying(voice)
                  try {
                    const res = await fetch('/api/assistant/voice-preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voice }) })
                    const json = (await res.json().catch(() => null)) as { token?: string; model?: string } | null
                    if (!res.ok || !json?.token || !json.model || !(await playVoicePreview({ token: json.token, model: json.model }))) state.say(null, 'That voice could not be played just now.')
                  } finally {
                    setPlaying(null)
                  }
                }}
              >
                {playing === voice ? 'Playing…' : 'Hear it'}
              </button>
            )}
          </li>
        ))}
      </ul>
    </fieldset>
  )
}

/** How fast she speaks */
export function PacePart({ state }: { state: PageState }) {
  const page = state.page!
  const { save } = state
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-text-primary">Speaking pace</legend>
      <div className="mt-2 grid gap-2 sm:grid-cols-2" data-testid="pace-choices">
        {PACE_CHOICES.map((c) => (
          <label key={c.value} className={choice}>
            <input type="radio" name="as-pace" checked={page.pace === c.value} onChange={() => save({ pace: c.value })} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-primary)]" />
            <span className="min-w-0 text-sm"><span className="block font-semibold text-text-primary">{ASSISTANT_PACE_WORDS[c.value]}</span><span className="block text-xs text-text-secondary">{c.note}</span></span>
          </label>
        ))}
      </div>
      <p className="mt-1 text-xs text-text-muted">It applies from the next call. Voices differ a little in speed too: use &quot;Hear it&quot; to compare them.</p>
    </fieldset>
  )
}

/** Her voice (with "Hear it"), her speaking pace, and her opening line (the guided setup's step) */
export function SoundsPart({ state }: { state: PageState }) {
  return (
    <>
      <VoicePart state={state} />
      <div className="mt-5"><PacePart state={state} /></div>
      <div className="mt-5"><GreetingPart state={state} /></div>
    </>
  )
}

/** What callers asked that she could not answer: answered once, used on every later call */
export function QuestionsPart({ state }: { state: PageState }) {
  const page = state.page!
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [adding, setAdding] = useState({ question: '', answer: '' })
  const answers = async (method: 'POST' | 'PATCH' | 'DELETE', body: Record<string, unknown>, said: string) => {
    state.say(null)
    const res = await fetch('/api/assistant/answers', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    const json = res ? ((await res.json().catch(() => null)) as { error?: { message?: string } } | null) : null
    if (!res?.ok) return state.say(null, json?.error?.message ?? 'That could not be saved. Please try again.')
    state.say(said)
    state.load()
  }
  const waiting = page.questions.filter((q) => !q.answer)
  const answered = page.questions.filter((q) => q.answer)
  return (
    <>
      {waiting.length === 0 && answered.length === 0 && <p className="mt-4 rounded-xl bg-surface px-4 py-3 text-sm text-text-secondary">No questions yet. They appear here after a call where she had to say she would get you to confirm something.</p>}
      {waiting.length > 0 && (
        <ul className="mt-4 space-y-4" data-testid="questions-waiting">
          {waiting.map((q) => (
            <li key={q.id} className="rounded-xl border border-border p-4">
              <p className="text-sm font-semibold text-text-primary">{q.question}{q.asked_count > 1 && <span className="ml-2 font-normal text-text-muted">asked {q.asked_count} times</span>}</p>
              <label htmlFor={`a-${q.id}`} className="sr-only">Your answer</label>
              <textarea id={`a-${q.id}`} rows={2} maxLength={page.limits.answer} value={drafts[q.id] ?? ''} onChange={(e) => setDrafts({ ...drafts, [q.id]: e.target.value })} placeholder="Your answer, as she should say it" className={`${field} mt-2`} />
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={main} disabled={!(drafts[q.id] ?? '').trim()} onClick={() => answers('PATCH', { id: q.id, answer: drafts[q.id] }, 'Saved. She will use it from the next call.')} data-testid="save-answer">Save answer</button>
                <button type="button" className={quiet} onClick={() => answers('DELETE', { id: q.id }, 'Removed.')}>Remove</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {answered.length > 0 && (
        <ul className="mt-4 divide-y divide-border rounded-xl border border-border" data-testid="questions-answered">
          {answered.map((q) => (
            <li key={q.id} className="p-4">
              <p className="text-sm font-semibold text-text-primary">{q.question}</p>
              {drafts[q.id] !== undefined ? (
                <>
                  <label htmlFor={`e-${q.id}`} className="sr-only">Your answer</label>
                  <textarea id={`e-${q.id}`} rows={2} maxLength={page.limits.answer} value={drafts[q.id]} onChange={(e) => setDrafts({ ...drafts, [q.id]: e.target.value })} className={`${field} mt-2`} />
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" className={main} onClick={async () => { await answers('PATCH', { id: q.id, answer: drafts[q.id] }, 'Saved.'); setDrafts(({ [q.id]: _gone, ...rest }) => rest) }}>Save</button>
                    <button type="button" className={quiet} onClick={() => setDrafts(({ [q.id]: _gone, ...rest }) => rest)}>Cancel</button>
                  </div>
                </>
              ) : (
                <>
                  <p className="mt-1 text-sm text-text-secondary">{q.answer}</p>
                  <div className="mt-1 flex gap-4">
                    <button type="button" className="min-h-[44px] text-sm font-semibold text-primary underline underline-offset-2" onClick={() => setDrafts({ ...drafts, [q.id]: q.answer ?? '' })}>Edit</button>
                    <button type="button" className="min-h-[44px] text-sm font-semibold text-text-secondary underline underline-offset-2" onClick={() => answers('DELETE', { id: q.id }, 'Removed.')}>Delete</button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <details className="mt-4">
        <summary className="min-h-[44px] cursor-pointer py-2 text-sm font-semibold text-primary underline underline-offset-2">Add a question and its answer yourself</summary>
        <div className="mt-2 space-y-2">
          <label htmlFor="add-q" className="sr-only">The question</label>
          <input id="add-q" type="text" maxLength={300} placeholder="The question" value={adding.question} onChange={(e) => setAdding({ ...adding, question: e.target.value })} className={field} />
          <label htmlFor="add-a" className="sr-only">Your answer</label>
          <textarea id="add-a" rows={2} maxLength={page.limits.answer} placeholder="Your answer, as she should say it" value={adding.answer} onChange={(e) => setAdding({ ...adding, answer: e.target.value })} className={field} />
          <button type="button" className={quiet} disabled={!adding.question.trim() || !adding.answer.trim()} onClick={async () => { await answers('POST', adding, 'Saved. She will use it from the next call.'); setAdding({ question: '', answer: '' }) }}>Add</button>
        </div>
      </details>
    </>
  )
}
