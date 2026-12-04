'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ASSISTANT_CALL_STATUSES, ASSISTANT_CALL_STATUS_WORDS, ASSISTANT_NAME, HANDOVER_STATUSES, type AssistantCallStatus, type HandoverUrgency } from '@qolumns/shared'
import type { PortalCall } from '@/lib/assistant/portal'
import type { CallNotesDoc } from '@/lib/assistant/notes'
import { NeedsYouDot } from '@/components/quotes/NeedsYouDot'
import { card, h2, lengthOf, main, quiet, type PageState } from './parts'

/**
 * T-214, T-216: the Calls tab. Each call with who called, how long it was and what came of it,
 * opening to its notes and transcript. Each has a STATUS the business keeps: New, Called back,
 * Estimate sent, Booked, Done. It starts as the call's own (Estimate sent or Booked when she did
 * that; otherwise New) and the business changes it in one tap, on the call or in the list.
 * New calls come first, and the list can be narrowed to one status. Opening a call changes nothing.
 *
 * T-219: a call where she PASSED SOMETHING ON says so on its row: how urgent it is, and what to do
 * in one line ("Call Megan back about the boiler, today"). Opened, it shows the handover first:
 * what they want, what she already did, and what she told them would happen. Its status is one of
 * three (New, Called back, Done), and it stays New until the business says otherwise.
 */

/** T-229: the mark of a phone call (the words are for a screen reader: the mark is never the only sign, the number is shown too) */
function PhoneGlyph() {
  return (
    <svg className="h-4 w-4 shrink-0 text-text-secondary" fill="none" viewBox="0 0 24 24" stroke="currentColor" role="img" aria-label="Phone call" data-testid="call-phone">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
    </svg>
  )
}

interface CallDetail extends PortalCall {
  when: string
  contact: { name?: string; email?: string | null; phone?: string | null } | null
  notes: CallNotesDoc | null
  events: Array<{ kind: string; text: string }>
  transcript: Array<{ who: 'caller' | 'her'; text: string }>
  /** T-215: how she was set when this call started, in words */
  setup?: string[]
  /** T-217: the email with these notes did not go */
  notesEmail?: { state: 'refused' | 'failed'; words: string } | null
}

/** New needs the business (the strong yellow, with its mark); the others are settled, each in its own quiet tone */
const STATUS_TONE: Record<AssistantCallStatus, string> = {
  new: 'bg-accent text-on-accent',
  called_back: 'bg-mist text-text-secondary',
  estimate_sent: 'bg-mist text-text-secondary',
  booked: 'bg-secondary-light text-secondary',
  done: 'border border-border bg-surface text-text-muted',
}

/** T-219: how urgent a handover is. Urgent is the one alarm on the page; the others are quiet. */
const URGENCY_TONE: Record<HandoverUrgency, string> = {
  urgent: 'border border-danger-line bg-danger-light text-danger',
  today: 'bg-mist text-text-primary',
  when_convenient: 'border border-border bg-surface text-text-muted',
}

/** The statuses a call can be given: three for something that was passed on (and whatever it already is), all five otherwise */
const statusesFor = (call: Pick<PortalCall, 'handover' | 'status'>): readonly AssistantCallStatus[] =>
  call.handover ? ASSISTANT_CALL_STATUSES.filter((status) => (HANDOVER_STATUSES as readonly string[]).includes(status) || status === call.status) : ASSISTANT_CALL_STATUSES

/** One tap: the statuses as a row of choices, the current one marked */
function StatusChoices({ call, onChange, busy }: { call: PortalCall; onChange: (status: AssistantCallStatus) => void; busy: boolean }) {
  return (
    <fieldset disabled={busy} data-testid="status-choices">
      <legend className="text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">Status</legend>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {statusesFor(call).map((status) => (
          <button
            key={status}
            type="button"
            aria-pressed={call.status === status}
            onClick={() => call.status !== status && onChange(status)}
            className={`inline-flex min-h-[44px] items-center rounded-lg border px-3 text-sm font-semibold transition-colors ${call.status === status ? 'border-primary bg-mint text-text-primary' : 'border-field bg-white text-text-secondary hover:bg-surface'}`}
            data-status={status}
          >
            {ASSISTANT_CALL_STATUS_WORDS[status]}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

export function AssistantCalls({ state }: { state: PageState }) {
  const page = state.page!
  // New first, as the page was loaded. A call whose status is changed keeps its place until the page is next
  // loaded: one that jumped away as it was marked would be lost to the person who marked it.
  const calls = page.calls
  const [filter, setFilter] = useState<AssistantCallStatus | 'all'>('all')
  const [open, setOpen] = useState<CallDetail | null>(null)
  const [busy, setBusy] = useState(false)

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

  const setStatus = useCallback(
    async (call: PortalCall, status: AssistantCallStatus) => {
      setBusy(true)
      const res = await fetch(`/api/assistant/calls/${call.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }).catch(() => null)
      const json = res ? ((await res.json().catch(() => null)) as (PortalCall & { error?: { message?: string } }) | null) : null
      setBusy(false)
      if (!res?.ok || !json?.id) return state.say(null, json?.error?.message ?? 'That could not be saved. Please try again.')
      state.patchCall(json.id, { status: json.status, statusWord: json.statusWord })
      setOpen((now) => (now && now.id === json.id ? { ...now, status: json.status, statusWord: json.statusWord } : now))
      state.say(`Marked as ${ASSISTANT_CALL_STATUS_WORDS[status].toLowerCase()}.`)
      // the menu's count of New follows
      window.dispatchEvent(new Event('assistant-calls-changed'))
    },
    [state]
  )

  const counts = Object.fromEntries(ASSISTANT_CALL_STATUSES.map((status) => [status, calls.filter((c) => !c.live && c.status === status).length])) as Record<AssistantCallStatus, number>
  const shown = filter === 'all' ? calls : calls.filter((c) => !c.live && c.status === filter)

  return (
    <section className={card} aria-labelledby="as-calls" data-testid="assistant-calls">
      <h2 id="as-calls" className={h2}>Calls</h2>
      <p className="mt-1 text-sm text-text-secondary">Calls are transcribed, never recorded. Notes and transcripts are deleted after {page.limits.keepDays} days.</p>
      {calls.length === 0 ? (
        <p className="mt-4 rounded-xl bg-surface px-4 py-3 text-sm text-text-secondary" data-testid="calls-empty">No calls yet. Each call appears here with who called, how long it was and what came of it, and opens to its notes and transcript.</p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Show calls by status" data-testid="status-filter">
            {(['all', ...ASSISTANT_CALL_STATUSES] as const).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors ${filter === key ? 'border-primary bg-mint text-text-primary' : 'border-field bg-white text-text-secondary hover:bg-surface'}`}
                data-filter={key}
              >
                {key === 'all' ? 'All' : ASSISTANT_CALL_STATUS_WORDS[key]}
                <span className="figure text-xs text-text-muted">{key === 'all' ? calls.length : counts[key]}</span>
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="mt-4 rounded-xl bg-surface px-4 py-3 text-sm text-text-secondary" data-testid="calls-none-shown">No calls with this status.</p>
          ) : (
            <ul className="mt-4 divide-y divide-border rounded-xl border border-border" data-testid="calls">
              {shown.map((c) => (
                <li key={c.id}>
                  {/* The row opens the call; its status is changed beside it, without opening it. On a phone: who and what
                      came of it, with when and how long under them, and the status to the right. Wider: one line. */}
                  <div className="flex items-center gap-2 pr-3">
                    <button type="button" className="grid min-h-[44px] min-w-0 flex-1 grid-cols-1 items-center gap-x-4 gap-y-0.5 px-4 py-3 text-left hover:bg-surface sm:grid-cols-[8rem_minmax(0,1fr)_auto]" aria-expanded={open?.id === c.id} onClick={() => (open?.id === c.id ? setOpen(null) : openCall(c.id))} data-testid="call-row">
                      {/* when, and (on a phone) how long: each kept whole, so a narrow row breaks between them and never inside one */}
                      <span className="figure order-2 text-xs text-text-muted sm:order-1"><span className="inline-block">{new Date(c.startedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span> <span className="inline-block sm:hidden">· {c.kind === 'call_back_form' ? (c.phone ? 'a message' : 'the form') : lengthOf(c.seconds)}</span></span>
                      <span className="order-1 min-w-0 sm:order-2">
                        {/* T-229: a call on the Murph number: a phone mark, and the number it came from */}
                        <span className="flex min-w-0 items-center gap-1.5">
                          {c.phone && <PhoneGlyph />}
                          <span className="block truncate text-sm font-semibold text-text-primary">{c.caller}</span>
                        </span>
                        {c.handover && !c.live ? (
                          /* what was passed on: how urgent, and what to do, in one line */
                          <span className="mt-0.5 flex min-w-0 items-center gap-2" data-testid="call-handover" data-urgency={c.handover.urgency}>
                            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${URGENCY_TONE[c.handover.urgency]}`}>{c.handover.urgencyWord}</span>
                            <span className="min-w-0 truncate text-xs font-semibold text-text-primary">{c.handover.action}</span>
                          </span>
                        ) : (
                          <span className="block truncate text-xs text-text-secondary" data-testid="call-outcome">{c.outcomeWord}</span>
                        )}
                      </span>
                      <span className="figure order-3 hidden text-right text-xs text-text-muted sm:block">{c.kind === 'call_back_form' ? (c.phone ? 'a message' : 'the form') : lengthOf(c.seconds)}</span>
                    </button>
                    {c.live ? (
                      <span className="shrink-0 rounded-full bg-mist px-2.5 py-0.5 text-xs font-semibold text-text-secondary">On the call now</span>
                    ) : (
                      /* A small pill that says the status, with the browser's own list laid over a 44 px area of it: the
                         yellow of "New" stays a mark, not a block, and the control is still a full tap target. */
                      <span className="relative inline-flex min-h-[44px] shrink-0 items-center">
                        <label htmlFor={`st-${c.id}`} className="sr-only">Status of the call from {c.caller}</label>
                        <select id={`st-${c.id}`} value={c.status} disabled={busy} onChange={(e) => setStatus(c, e.target.value as AssistantCallStatus)} className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0" data-testid="call-status" data-status={c.status}>
                          {statusesFor(c).map((status) => <option key={status} value={status}>{ASSISTANT_CALL_STATUS_WORDS[status]}</option>)}
                        </select>
                        <span aria-hidden="true" className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2 ${STATUS_TONE[c.status]}`}>
                          {c.status === 'new' && <NeedsYouDot />}
                          {ASSISTANT_CALL_STATUS_WORDS[c.status]}
                          <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={1.5}><path d="M3 4.5 6 7.5 9 4.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                        </span>
                      </span>
                    )}
                  </div>
                  {open?.id === c.id && <CallNotes detail={open} busy={busy} onStatus={(status) => setStatus(c, status)} />}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

function CallNotes({ detail, busy, onStatus }: { detail: CallDetail; busy: boolean; onStatus: (status: AssistantCallStatus) => void }) {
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
      {/* T-217: an email the email service refused is never shown as sent: the call says what happened */}
      {detail.notesEmail && <p role="note" className="mt-3 rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger" data-testid="notes-email-problem">{detail.notesEmail.words}</p>}
      {/* T-219: what she passed on comes first: what to do, what they want, what she did, what she told them */}
      {detail.handover && (
        <div className="mt-3 rounded-xl border border-border bg-white px-4 py-3" data-testid="handover" data-urgency={detail.handover.urgency}>
          <p className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">
            Passed to you
            <span className={`rounded-full px-2 py-0.5 text-[11px] normal-case tracking-normal ${URGENCY_TONE[detail.handover.urgency]}`}>{detail.handover.urgencyWord}</span>
            <span className="normal-case tracking-normal text-text-secondary">{detail.handover.kindWord}</span>
          </p>
          <p className="mt-1.5 text-base font-semibold text-text-primary" data-testid="handover-action">{detail.handover.action}</p>
          <p className="mt-1 text-sm text-text-primary" data-testid="handover-wants"><span className="font-semibold">They want:</span> {detail.handover.wants}</p>
          {part('Also from this call', detail.handover.also)}
          {part(`What ${ASSISTANT_NAME} already did`, detail.handover.did)}
          <p className="mt-3 rounded-lg bg-mint px-3 py-2 text-sm text-text-primary" data-testid="handover-promise"><span className="font-semibold">She told them:</span> {detail.handover.promise}</p>
          <p className="mt-2 text-xs text-text-muted" data-testid="handover-confirmation">{detail.handover.confirmation}</p>
        </div>
      )}
      {!detail.live && <div className="mt-3"><StatusChoices call={detail} busy={busy} onChange={onStatus} /></div>}
      {notes ? (
        <>
          {/* the handover's own line is the next step when there is one: it is not said twice */}
          {!detail.handover && (
            <div className="mt-3 rounded-xl bg-mint px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-text-secondary">Next step</p>
              <p className="text-sm font-semibold text-text-primary">{notes.nextStep}</p>
            </div>
          )}
          <p className="mt-3 text-sm text-text-primary"><span className="font-semibold">They wanted:</span> {notes.wanted}</p>
          {part('The job', notes.jobDetails)}
          {part('Prices given', notes.prices)}
          {part('Booked or sent', notes.done)}
          {part('She promised', notes.promised)}
          {/* T-216: what she answered from the business's own material, each with where it came from */}
          {part('Answered from what you gave her', notes.answeredFrom)}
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
