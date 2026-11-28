'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ASSISTANT_NAME, ASSISTANT_PACE_WORDS, ASSISTANT_PRICE_WORDS, minutesLine, type AssistantPace, type AssistantPriceMode, type AssistantSwitches, type MinutesState } from '@qolumns/shared'
import { playVoicePreview } from '@/lib/assistant/preview-client'
import type { PortalCall } from '@/lib/assistant/portal'
import type { CallNotesDoc } from '@/lib/assistant/notes'
import { NeedsYouDot } from '@/components/quotes/NeedsYouDot'
import { AssistantCall } from './AssistantCall'

/**
 * T-214: the Assistant page. One calm screen, read from the top: is she on and how many minutes are
 * used; try her; what she does; her voice and opening line; what counts as urgent; the questions
 * she could not answer (answered once, used on every later call); and her calls, each opening to
 * its notes and transcript. Every change saves at once and says so. No entrance animations (the
 * dashboard's rule); nothing here is yellow.
 */

interface Question {
  id: string
  question: string
  answer: string | null
  asked_count: number
}

interface Page {
  enabled: boolean
  switches: AssistantSwitches
  voice: string
  voices: string[]
  /** T-215: how fast she speaks */
  pace: AssistantPace
  greeting: string | null
  urgent: string | null
  tried: boolean
  minutes: MinutesState
  testMinutes: MinutesState
  engine: 'gemini' | 'openai'
  questions: Question[]
  calls: PortalCall[]
  limits: { greeting: number; urgent: number; answer: number; keepDays: number }
}

interface CallDetail extends PortalCall {
  when: string
  contact: { name?: string; email?: string | null; phone?: string | null } | null
  notes: CallNotesDoc | null
  events: Array<{ kind: string; text: string }>
  transcript: Array<{ who: 'caller' | 'her'; text: string }>
  /** T-215: how she was set when this call started, in words */
  setup?: string[]
}

const card = 'rounded-2xl bg-white p-5 shadow-warm-md sm:p-6'
const h2 = 'font-display text-lg font-bold text-text-primary'
const field = 'w-full min-h-[44px] rounded-lg border border-field bg-white px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2'
const quiet = 'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-field bg-white px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface disabled:opacity-50'
const main = 'inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-50'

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
  typical: 'she gives typical prices only, and no estimate for a caller\'s own job',
  off: 'she will not say any price',
}

function Bar({ state, label }: { state: MinutesState; label: string }) {
  const percent = Math.round(state.share * 100)
  return (
    <div data-testid="minutes">
      <p className="text-sm font-semibold text-text-primary">{label}</p>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface" role="progressbar" aria-valuemin={0} aria-valuemax={state.limitMinutes} aria-valuenow={state.usedMinutes} aria-label={label}>
        <div className={`h-full rounded-full ${state.level === 'limit' ? 'bg-danger' : state.level === 'warning' ? 'bg-tertiary' : 'bg-primary'}`} style={{ width: `${Math.max(percent, state.usedSeconds > 0 ? 2 : 0)}%` }} />
      </div>
    </div>
  )
}

function Toggle({ id, checked, onChange, title, note, disabled }: { id: string; checked: boolean; onChange: (on: boolean) => void; title: string; note: string; disabled?: boolean }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-3 py-3">
      <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-primary)]" />
      <span className="min-w-0 text-sm">
        <span className="block font-semibold text-text-primary">{title}</span>
        <span className="block text-text-secondary">{note}</span>
      </span>
    </label>
  )
}

const length = (seconds: number) => (seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60 ? `${seconds % 60} s` : ''}`.trim() : `${seconds} s`)

export function AssistantPanel({ businessName }: { businessName: string }) {
  const [page, setPage] = useState<Page | null>(null)
  const [failed, setFailed] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [greeting, setGreeting] = useState('')
  const [urgent, setUrgent] = useState('')
  const [playing, setPlaying] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [adding, setAdding] = useState({ question: '', answer: '' })
  const [open, setOpen] = useState<CallDetail | null>(null)

  const take = useCallback((next: Page) => {
    setPage(next)
    setGreeting(next.greeting ?? '')
    setUrgent(next.urgent ?? '')
  }, [])
  const load = useCallback(() => {
    fetch('/api/assistant')
      .then((res) => (res.ok ? (res.json() as Promise<Page>) : Promise.reject(new Error('failed'))))
      .then(take)
      .catch(() => setFailed(true))
  }, [take])
  useEffect(load, [load])

  const openCall = useCallback((id: string) => {
    fetch(`/api/assistant/calls/${id}`)
      .then((res) => (res.ok ? (res.json() as Promise<CallDetail>) : null))
      .then((detail) => detail && setOpen(detail))
      .catch(() => undefined)
  }, [])
  // an email's "Open the call" button lands here with the call named
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('call')
    if (wanted) openCall(wanted)
  }, [openCall])

  const save = useCallback(
    async (change: Record<string, unknown>, said: string) => {
      setError(null)
      setNote(null)
      try {
        const res = await fetch('/api/assistant', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) })
        const json = (await res.json().catch(() => null)) as (Page & { error?: { message?: string } }) | null
        if (!res.ok || !json?.switches) return setError(json?.error?.message ?? 'That could not be saved. Please try again.')
        take(json)
        setNote(said)
      } catch {
        setError('We could not reach the server. Check your connection and try again.')
      }
    },
    [take]
  )

  const answers = useCallback(
    async (method: 'POST' | 'PATCH' | 'DELETE', body: Record<string, unknown>, said: string) => {
      setError(null)
      setNote(null)
      const res = await fetch('/api/assistant/answers', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
      const json = res ? ((await res.json().catch(() => null)) as { error?: { message?: string } } | null) : null
      if (!res?.ok) return setError(json?.error?.message ?? 'That could not be saved. Please try again.')
      setNote(said)
      load()
    },
    [load]
  )

  if (failed) return <p role="alert" className="rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger">This page could not be loaded. Reload to try again.</p>
  if (!page) return <p className="text-sm text-text-secondary" role="status">Loading {ASSISTANT_NAME}…</p>

  const waiting = page.questions.filter((q) => !q.answer)
  const answered = page.questions.filter((q) => q.answer)

  return (
    <div className="space-y-6" data-testid="assistant-panel">
      {(note || error) && (
        <p role={error ? 'alert' : 'status'} className={`rounded-xl px-4 py-3 text-sm font-semibold ${error ? 'border border-danger-line bg-danger-light text-danger' : 'border border-secondary-line bg-secondary-light text-secondary'}`} data-testid="assistant-saved">
          {error ?? note}
        </p>
      )}

      {/* 1. on or off, and the minutes */}
      <section className={card} aria-labelledby="as-status">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="as-status" className={h2} data-testid="assistant-status">{page.enabled ? `${ASSISTANT_NAME} is on` : `${ASSISTANT_NAME} is off`}</h2>
            <p className="mt-1 text-sm text-text-secondary">
              {page.enabled
                ? page.minutes.left
                  ? `Customers see "Talk to ${ASSISTANT_NAME}" on their estimates.`
                  : `Your minutes are used, so customers see "Request a call-back" in her place.`
                : page.tried
                  ? 'Customers do not see her. Switch her on when you are ready.'
                  : 'Customers do not see her. Try her first: call her below, then switch her on.'}
            </p>
          </div>
          <button type="button" role="switch" aria-checked={page.enabled} className={page.enabled ? quiet : main} onClick={() => save({ enabled: !page.enabled }, page.enabled ? `${ASSISTANT_NAME} is off. Customers no longer see her.` : `${ASSISTANT_NAME} is on.`)} data-testid="assistant-switch">
            {page.enabled ? 'Switch her off' : 'Switch her on'}
          </button>
        </div>
        <div className="mt-5 border-t border-border pt-5">
          <Bar state={page.minutes} label={minutesLine(page.minutes)} />
          <p className="mt-2 text-xs text-text-muted">
            A call is counted in steps of ten seconds. When the minutes run out a call under way is never cut off; after it, customers are offered a call back. <Link href="/app/settings/billing" className="font-semibold text-primary underline underline-offset-2">Your plan</Link>
          </p>
        </div>
      </section>

      {/* 2. try her */}
      <section className={card} aria-labelledby="as-try">
        <h2 id="as-try" className={h2}>Call your assistant</h2>
        <p className="mt-1 text-sm text-text-secondary">Talk to her as a customer would. An estimate she sends you is a test, and these calls use your own {page.testMinutes.limitMinutes} test minutes a month, never your plan&apos;s.</p>
        <div className="mt-4">
          <AssistantCall place={{ type: 'owner' }} businessName={businessName} engine={page.engine} available={page.testMinutes.left} onEnded={() => setTimeout(load, 4000)} />
        </div>
        {/* T-215: a test call follows the settings below. Said here, because a call made with "No prices" looks like a fault. */}
        <p className="mt-3 text-sm text-text-secondary" data-testid="test-call-settings">
          She follows your settings below on this call. Prices: <span className="font-semibold text-text-primary">{ASSISTANT_PRICE_WORDS[page.switches.prices]}</span>, so {PRICE_MEANS[page.switches.prices]}. Speaking pace: <span className="font-semibold text-text-primary">{ASSISTANT_PACE_WORDS[page.pace]}</span>.
        </p>
        <p className="mt-2 text-xs text-text-muted" data-testid="test-minutes">{page.testMinutes.usedMinutes} of {page.testMinutes.limitMinutes} test minutes used this month.</p>
      </section>

      {/* 3. what she does */}
      <section className={card} aria-labelledby="as-does">
        <h2 id="as-does" className={h2}>What she does</h2>
        <fieldset className="mt-3">
          <legend className="text-sm font-semibold text-text-primary">Prices</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {PRICE_CHOICES.map((choice) => (
              <label key={choice.value} className="flex cursor-pointer gap-2.5 rounded-xl border border-field bg-white p-3 has-[:checked]:border-primary has-[:checked]:bg-mint">
                <input type="radio" name="as-prices" checked={page.switches.prices === choice.value} onChange={() => save({ prices: choice.value }, 'Saved.')} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-primary)]" />
                <span className="min-w-0 text-sm"><span className="block font-semibold text-text-primary">{ASSISTANT_PRICE_WORDS[choice.value]}</span><span className="block text-xs text-text-secondary">{choice.note}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-3 divide-y divide-border">
          <Toggle id="as-bookings" checked={page.switches.bookings} onChange={(on) => save({ bookings: on }, 'Saved.')} title="Bookings" note="She books a visit or a call back into your calendar. Off, or with no calendar, she takes the time that suits them for you." />
          <Toggle id="as-questions" checked={page.switches.questions} onChange={(on) => save({ questions: on }, 'Saved.')} title="Answering questions" note="She answers from your services, your terms and your answers below. Off, she offers a call back for anything that is not a price or a booking." />
          <Toggle id="as-advice" checked={page.switches.advice} onChange={(on) => save({ advice: on }, 'Saved.')} title="General advice" note="A sentence or two of basic advice about the kind of work you do, always ending that you will confirm." />
        </div>
      </section>

      {/* 4. voice, greeting, urgent */}
      <section className={card} aria-labelledby="as-voice">
        <h2 id="as-voice" className={h2}>How she sounds</h2>
        <fieldset className="mt-3">
          <legend className="text-sm font-semibold text-text-primary">Voice</legend>
          <ul className="mt-2 grid gap-2 sm:grid-cols-2">
            {page.voices.map((voice) => (
              <li key={voice} className="flex items-center justify-between gap-3 rounded-xl border border-field bg-white px-3 py-2 has-[:checked]:border-primary has-[:checked]:bg-mint">
                <label className="flex min-h-[44px] flex-1 cursor-pointer items-center gap-2.5 text-sm font-semibold text-text-primary">
                  <input type="radio" name="as-voice" checked={page.voice === voice} onChange={() => save({ voice }, 'Saved.')} className="h-4 w-4 accent-[var(--color-primary)]" />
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
                        if (!res.ok || !json?.token || !json.model || !(await playVoicePreview({ token: json.token, model: json.model }))) setError('That voice could not be played just now.')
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
        {/* T-215: speaking pace */}
        <fieldset className="mt-5">
          <legend className="text-sm font-semibold text-text-primary">Speaking pace</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2" data-testid="pace-choices">
            {PACE_CHOICES.map((choice) => (
              <label key={choice.value} className="flex cursor-pointer gap-2.5 rounded-xl border border-field bg-white p-3 has-[:checked]:border-primary has-[:checked]:bg-mint">
                <input type="radio" name="as-pace" checked={page.pace === choice.value} onChange={() => save({ pace: choice.value }, 'Saved.')} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-primary)]" />
                <span className="min-w-0 text-sm"><span className="block font-semibold text-text-primary">{ASSISTANT_PACE_WORDS[choice.value]}</span><span className="block text-xs text-text-secondary">{choice.note}</span></span>
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-text-muted">It applies from the next call. Voices differ a little in speed too: use &quot;Hear it&quot; to compare them.</p>
        </fieldset>
        <div className="mt-5">
          <label htmlFor="as-greeting" className="block text-sm font-semibold text-text-primary">Opening line <span className="font-normal text-text-muted">(optional, one sentence)</span></label>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <input id="as-greeting" type="text" maxLength={page.limits.greeting} value={greeting} onChange={(e) => setGreeting(e.target.value)} className={`${field} min-w-0 flex-1`} />
            <button type="button" className={quiet} onClick={() => save({ greeting }, 'Saved.')}>Save</button>
          </div>
          <p className="mt-1 text-xs text-text-muted">She says it first, then that she is {ASSISTANT_NAME}, your AI assistant. Leave it empty for &quot;Hello there&quot;.</p>
        </div>
        <div className="mt-5">
          <label htmlFor="as-urgent" className="block text-sm font-semibold text-text-primary">What counts as urgent for you <span className="font-normal text-text-muted">(optional)</span></label>
          <textarea id="as-urgent" rows={2} maxLength={page.limits.urgent} value={urgent} onChange={(e) => setUrgent(e.target.value)} className={`${field} mt-1.5`} />
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button type="button" className={quiet} onClick={() => save({ urgent }, 'Saved.')}>Save</button>
            <p className="text-xs text-text-muted">For anything like it she alerts you at once, by email and on your phone, and tells the caller someone will call back.</p>
          </div>
        </div>
      </section>

      {/* 5. questions for you */}
      <section className={card} aria-labelledby="questions" id="questions">
        <h2 className={h2}>Questions for you</h2>
        <p className="mt-1 text-sm text-text-secondary">What callers asked that she could not answer. Answer once, and she uses your answer on every later call.</p>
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
      </section>

      {/* 6. calls */}
      <section className={card} aria-labelledby="as-calls">
        <h2 id="as-calls" className={h2}>Calls</h2>
        <p className="mt-1 text-sm text-text-secondary">Calls are transcribed, never recorded. Notes and transcripts are deleted after {page.limits.keepDays} days.</p>
        {page.calls.length === 0 ? (
          <p className="mt-4 rounded-xl bg-surface px-4 py-3 text-sm text-text-secondary" data-testid="calls-empty">No calls yet. Each call appears here with who called, how long it was and what came of it, and opens to its notes and transcript.</p>
        ) : (
          <ul className="mt-4 divide-y divide-border rounded-xl border border-border" data-testid="calls">
            {page.calls.map((c) => (
              <li key={c.id}>
                {/* On a phone: who and what came of it, then when and how long under them. Wider: one line. */}
                <button type="button" className="grid min-h-[44px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-surface sm:grid-cols-[8rem_minmax(0,1fr)_auto_auto] sm:gap-x-4" aria-expanded={open?.id === c.id} onClick={() => (open?.id === c.id ? setOpen(null) : openCall(c.id))} data-testid="call-row">
                  <span className="figure order-3 text-xs text-text-muted sm:order-1">{new Date(c.startedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
                  <span className="order-1 min-w-0 truncate text-sm font-semibold text-text-primary sm:order-2">{c.caller}</span>
                  <span className="figure order-4 text-right text-xs text-text-muted sm:order-3">{c.kind === 'call_back_form' ? 'the form' : length(c.seconds)}</span>
                  {/* "needs you": the strong yellow with its small dark marker (Docs/design/system.md, Status colours) */}
                  <span className={`order-2 inline-flex items-center gap-1.5 justify-self-end rounded-full px-2.5 py-0.5 text-xs font-semibold sm:order-4 ${c.needsAction ? 'bg-accent text-on-accent' : 'bg-mist text-text-secondary'}`}>
                    {c.needsAction && <NeedsYouDot />}
                    {c.outcomeWord}
                  </span>
                </button>
                {open?.id === c.id && <CallNotes detail={open} />}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function CallNotes({ detail }: { detail: CallDetail }) {
  const notes = detail.notes
  const part = (title: string, items: readonly string[] | undefined) =>
    items && items.length > 0 ? (
      <div className="mt-3">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">{title}</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-text-primary">{items.map((item, i) => <li key={i}>{item}</li>)}</ul>
      </div>
    ) : null
  const tel = detail.contact?.phone ? `tel:${detail.contact.phone.replace(/[^0-9+]/g, '')}` : null
  return (
    <div className="border-t border-border bg-background px-4 py-4" data-testid="call-detail">
      <p className="text-xs text-text-muted">{detail.when}{detail.contact?.phone ? ` · ${detail.contact.phone}` : ''}{detail.contact?.email ? ` · ${detail.contact.email}` : ''}</p>
      {/* T-215: how she was set when this call started: why she did or did not give a price is answered here */}
      {detail.setup && detail.setup.length > 0 && <p className="mt-1 text-xs text-text-muted" data-testid="call-setup">Her settings on this call: {detail.setup.join(' · ')}</p>}
      {notes ? (
        <>
          <div className="mt-3 rounded-xl bg-mint px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-text-secondary">Next step</p>
            <p className="text-sm font-semibold text-text-primary">{notes.nextStep}</p>
          </div>
          <p className="mt-3 text-sm text-text-primary"><span className="font-semibold">They wanted:</span> {notes.wanted}</p>
          {part('The job', notes.jobDetails)}
          {part('Prices given', notes.prices)}
          {part('Booked or sent', notes.done)}
          {part('She promised', notes.promised)}
          {part('She could not answer', notes.couldNotAnswer)}
          {part('Complaints', notes.complaints)}
        </>
      ) : (
        part('What happened', detail.events.map((e) => e.text))
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {detail.quoteId && <Link href={`/app/quotes/${detail.quoteId}`} className={main}>Open the request</Link>}
        {tel && <a href={tel} className={quiet}>Call them back</a>}
      </div>
      {detail.transcript.length > 0 && (
        <details className="mt-4">
          <summary className="min-h-[44px] cursor-pointer py-2 text-sm font-semibold text-primary underline underline-offset-2">Transcript</summary>
          <dl className="mt-2 space-y-2 text-sm" data-testid="call-transcript">
            {detail.transcript.map((line, i) => (
              <div key={i} className="grid grid-cols-[4.5rem,1fr] gap-3">
                <dt className="text-text-muted">{line.who === 'her' ? ASSISTANT_NAME : 'Caller'}</dt>
                <dd className="text-text-primary">{line.text}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </div>
  )
}
