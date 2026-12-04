'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ASSISTANT_NAME, CARRIERS, FORWARDING_MODES, PHONE_MODE_WORDS, carrierCode, forwardingOf, phoneDisplay, type PhoneMode } from '@qolumns/shared'
import type { PhoneView } from '@/lib/phone/view'
import { card, choice, field, h2, main, quiet } from './parts'

/**
 * T-229: Assistant Murph › Phone. A business in the US or Canada on Starter or Pro gets a Murph
 * number in one press, chooses which calls she takes, and is shown exactly how to send them to
 * her: the code for its phone company, the steps on an iPhone or an Android phone, and what to ask
 * an office system for. "Test it" calls its own number and says whether the call reached Murph and
 * whether the caller's number came through. Anywhere else: "Phone calls are coming next".
 */

const KEEP: PhoneMode[] = ['unanswered', 'all', 'after_hours']
const OWN: PhoneMode[] = ['ring_first', 'murph_first']

async function send(method: 'GET' | 'POST' | 'PUT', body?: unknown): Promise<{ view: PhoneView | null; error: string | null; field?: string }> {
  try {
    const response = await fetch('/api/assistant/phone', { method, ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    const json = (await response.json().catch(() => null)) as (PhoneView & { error?: { message?: string }; phone?: PhoneView; field?: string }) | null
    if (!response.ok) return { view: json?.phone ?? null, error: json?.error?.message ?? 'That did not work. Try again.', field: json?.field }
    return { view: json, error: null }
  } catch {
    return { view: null, error: 'That did not work. Check your connection and try again.' }
  }
}

function CopyNumber({ number }: { number: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className={quiet}
      onClick={() => {
        void navigator.clipboard?.writeText(phoneDisplay(number)).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        })
      }}
      data-testid="phone-copy"
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

const TEST_WORDS: Record<string, { tone: string; title: string; body: string }> = {
  waiting: { tone: 'bg-mist text-text-primary', title: 'Calling your number now…', body: "Don't answer it: let it ring until it goes to " + ASSISTANT_NAME + '. This takes up to a minute.' },
  ok: { tone: 'bg-secondary-light text-secondary', title: 'Forwarding works', body: `Calls reach ${ASSISTANT_NAME}, and the caller's number comes through.` },
  // a warning, not a failure: calls still reach her (Docs/design/system.md: a warning is tertiary; no amber tint)
  hidden: {
    tone: 'border border-tertiary-line bg-white text-tertiary',
    title: "Your phone is hiding the caller's number",
    body: `The call reached ${ASSISTANT_NAME}, but it showed your own number instead of the caller's. She will ask each caller for their number. To fix it: on an office or internet phone system, turn on "Keep original caller ID" (it may be called "Pass through caller ID") for forwarded calls. On a mobile, ask your phone company to keep the caller's number on forwarded calls. Then test again.`,
  },
  not_reached: { tone: 'bg-danger-light text-danger', title: `The test call did not reach ${ASSISTANT_NAME}`, body: 'Check that forwarding is on (the steps below), then test again. If you chose "Calls I don\'t answer", let the test call ring without answering.' },
  failed: { tone: 'bg-danger-light text-danger', title: 'The test call could not be made', body: 'Check the number your customers call, then try again in a moment.' },
}

function ForwardingSteps({ view, mode }: { view: PhoneView; mode: PhoneMode }) {
  const line = view.line!
  const kind = forwardingOf(mode)
  const carriers = CARRIERS.filter((c) => c.country === view.country)
  const [carrier, setCarrier] = useState(carriers[0]?.id ?? '')
  if (!kind) return null
  const chosen = carriers.find((c) => c.id === carrier)
  const codes = chosen ? chosen[kind] : null
  const what = kind === 'unanswered' ? 'calls you do not answer' : 'all calls'
  return (
    <div className="mt-6 border-t border-border pt-5" data-testid="phone-steps">
      <h3 className="font-display text-base font-bold text-text-primary">Send {what} to {ASSISTANT_NAME}</h3>
      <p className="mt-1 text-sm text-text-secondary">Do this once, on the phone your customers call. Your number stays the same.</p>
      <div className="mt-4 max-w-xs">
        <label htmlFor="phone-carrier" className="text-sm font-semibold text-text-primary">Your phone company</label>
        <select id="phone-carrier" className={`${field} mt-1`} value={carrier} onChange={(e) => setCarrier(e.target.value)} data-testid="phone-carrier">
          {carriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          <option value="other">Another company, or an office phone system</option>
        </select>
      </div>
      {codes ? (
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-text-primary" data-testid="phone-code">
          <li>On that phone, dial <span className="figure rounded-md bg-surface px-1.5 py-0.5 font-semibold">{carrierCode(codes.on, line.number)}</span> and press call.</li>
          <li>Wait for the beep or the message that forwarding is on, then hang up.</li>
          <li>Press Test it below.</li>
        </ol>
      ) : (
        <p className="mt-4 text-sm text-text-primary" data-testid="phone-code-other">Ask your phone company, or whoever looks after your phone system, to forward {what} to <span className="figure font-semibold">{line.display}</span>, and to keep the caller&apos;s own number on forwarded calls (&quot;original caller ID&quot;). Then press Test it below.</p>
      )}
      <details className="mt-4 text-sm text-text-primary">
        <summary className="cursor-pointer font-semibold">On an iPhone or Android phone instead</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-text-secondary">
          {kind === 'all' ? <li>iPhone: Settings › Phone › Call Forwarding, switch it on, and enter <span className="figure">{line.display}</span>.</li> : <li>iPhone: it has no setting for calls you do not answer: use your phone company&apos;s code above.</li>}
          <li>Android: Phone › Settings (⋮) › Calls or Supplementary services › Call forwarding › {kind === 'all' ? 'Always forward' : 'When unanswered, and When busy'}, and enter <span className="figure">{line.display}</span>.</li>
        </ul>
      </details>
      <details className="mt-3 text-sm text-text-primary" data-testid="phone-off">
        <summary className="cursor-pointer font-semibold">Turning {ASSISTANT_NAME} off on the phone</summary>
        <p className="mt-2 text-text-secondary">
          Turn forwarding off and your calls ring only your phone again.{' '}
          {codes ? <>Dial <span className="figure rounded-md bg-surface px-1.5 py-0.5 font-semibold">{codes.off}</span> on that phone, or switch Call Forwarding off in its settings.</> : <>Ask your phone company or phone system to stop forwarding to {line.display}.</>}
        </p>
      </details>
    </div>
  )
}

export function PhoneSettings() {
  const [view, setView] = useState<PhoneView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [numbers, setNumbers] = useState({ own: '', ring: '' })
  const [fieldError, setFieldError] = useState<string | null>(null)

  const take = useCallback((next: PhoneView | null) => {
    if (!next) return
    setView(next)
    setNumbers({ own: next.line?.ownNumber ? phoneDisplay(next.line.ownNumber) : next.businessPhone ?? '', ring: next.line?.ringPhone ? phoneDisplay(next.line.ringPhone) : '' })
  }, [])

  useEffect(() => {
    void send('GET').then((r) => (r.view ? take(r.view) : setError(r.error)))
  }, [take])

  // a test that is waiting is asked about every few seconds until it has its result
  const waiting = view?.line?.test?.result === 'waiting'
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void send('GET').then((r) => r.view && setView(r.view)), 3000)
    return () => clearInterval(timer)
  }, [waiting])

  const act = async (method: 'POST' | 'PUT', body: Record<string, unknown>) => {
    setBusy(true)
    setError(null)
    setFieldError(null)
    const r = await send(method, body)
    setBusy(false)
    if (r.view) take(r.view)
    if (r.error) {
      if (r.field) setFieldError(r.error)
      else setError(r.error)
    }
  }

  if (!view) return <section className={card}><p className="text-sm text-text-secondary" role="status">{error ?? 'Loading…'}</p></section>

  if (view.offer === 'not_country' && !view.line) {
    return (
      <section className={card} aria-labelledby="phone-title" data-testid="phone-coming">
        <h2 id="phone-title" className={h2}>Phone calls are coming next</h2>
        <p className="mt-1 text-sm text-text-secondary">{ASSISTANT_NAME} answers phone calls for businesses in the United States and Canada first. Your country is next. Until then she answers your customers on the web: from your website, your quote link and their estimates.</p>
      </section>
    )
  }

  if (!view.line) {
    return (
      <section className={card} aria-labelledby="phone-title" data-testid="phone-get">
        <h2 id="phone-title" className={h2}>Let {ASSISTANT_NAME} answer your phone</h2>
        <p className="mt-1 text-sm text-text-secondary">You get a local number, in your area code where one is free. Keep your own number: you send the calls you choose to {ASSISTANT_NAME}, and she answers them the way she answers on the web. Phone calls use your plan&apos;s {ASSISTANT_NAME} minutes, shared with web calls.</p>
        {error && <p role="alert" className="mt-4 rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger">{error}</p>}
        <div className="mt-5">
          {view.offer === 'offered' && <button type="button" className={main} disabled={busy} onClick={() => void act('POST', { action: 'get_number' })} data-testid="phone-get-number">{busy ? 'Getting your number…' : `Get my ${ASSISTANT_NAME} number`}</button>}
          {view.offer === 'plan' && <p className="text-sm text-text-primary" data-testid="phone-plan">A {ASSISTANT_NAME} number comes with the Starter and Pro plans. <Link href="/app/settings/billing" className="font-semibold text-primary underline underline-offset-2">Choose a plan</Link></p>}
          {view.offer === 'not_set_up' && <p className="text-sm text-text-primary" data-testid="phone-not-set-up">Phone numbers are not switched on yet. They will be soon.</p>}
        </div>
      </section>
    )
  }

  const line = view.line
  const keepsOwn = (FORWARDING_MODES as readonly PhoneMode[]).includes(line.mode)
  const needsRing = line.mode === 'after_hours' || line.mode === 'ring_first'
  const test = line.test ? TEST_WORDS[line.test.result] : null

  return (
    <div className="space-y-6" data-testid="phone-line">
      <section className={card} aria-labelledby="phone-title">
        <h2 id="phone-title" className={h2}>Your {ASSISTANT_NAME} number</h2>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span className="figure text-2xl font-bold text-text-primary" data-testid="phone-number">{line.display}</span>
          <CopyNumber number={line.number} />
        </div>
        <p className="mt-2 text-sm text-text-secondary">{ASSISTANT_NAME} says she is your AI assistant and that calls are transcribed for you. No recording is kept; you get the notes and the transcript, kept for 90 days like every call.</p>
      </section>

      <section className={card} aria-labelledby="phone-which">
        <h2 id="phone-which" className={h2}>Which calls {ASSISTANT_NAME} takes</h2>
        {error && <p role="alert" className="mt-4 rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger">{error}</p>}
        <fieldset className="mt-4" disabled={busy}>
          <legend className="text-sm font-semibold text-text-primary">Keep your own number</legend>
          <div className="mt-2 grid gap-2">
            {KEEP.map((mode) => (
              <label key={mode} className={choice} data-testid={`phone-mode-${mode}`}>
                <input type="radio" name="phone-mode" className="mt-1" checked={line.mode === mode} onChange={() => void act('PUT', { mode })} />
                <span><span className="block text-sm font-semibold text-text-primary">{PHONE_MODE_WORDS[mode].label}{mode === 'unanswered' ? ' (recommended)' : ''}</span><span className="block text-sm text-text-secondary">{PHONE_MODE_WORDS[mode].hint}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="mt-5" disabled={busy}>
          <legend className="text-sm font-semibold text-text-primary">No business number yet? Give out your {ASSISTANT_NAME} number</legend>
          <div className="mt-2 grid gap-2">
            {OWN.map((mode) => (
              <label key={mode} className={choice} data-testid={`phone-mode-${mode}`}>
                <input type="radio" name="phone-mode" className="mt-1" checked={line.mode === mode} onChange={() => void act('PUT', { mode })} />
                <span><span className="block text-sm font-semibold text-text-primary">{PHONE_MODE_WORDS[mode].label}</span><span className="block text-sm text-text-secondary">{PHONE_MODE_WORDS[mode].hint}</span></span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {keepsOwn && (
            <div>
              <label htmlFor="phone-own" className="text-sm font-semibold text-text-primary">The number your customers call</label>
              <input id="phone-own" className={`${field} mt-1`} inputMode="tel" value={numbers.own} onChange={(e) => setNumbers((n) => ({ ...n, own: e.target.value }))} onBlur={() => void act('PUT', { ownNumber: numbers.own })} data-testid="phone-own" />
            </div>
          )}
          {needsRing && (
            <div>
              <label htmlFor="phone-ring" className="text-sm font-semibold text-text-primary">The phone we ring first</label>
              <input id="phone-ring" className={`${field} mt-1`} inputMode="tel" value={numbers.ring} onChange={(e) => setNumbers((n) => ({ ...n, ring: e.target.value }))} onBlur={() => void act('PUT', { ringPhone: numbers.ring })} aria-describedby="phone-ring-hint" data-testid="phone-ring" />
              <p id="phone-ring-hint" className="mt-1 text-xs text-text-muted">{line.mode === 'after_hours' ? 'Your mobile, say: not the number that forwards to ' + ASSISTANT_NAME + '. Rung in your opening hours (Settings › Availability).' : `We ring it for 18 seconds, then ${ASSISTANT_NAME} answers.`}</p>
            </div>
          )}
        </div>
        {fieldError && <p role="alert" className="mt-3 text-sm text-danger" data-testid="phone-field-error">{fieldError}</p>}

        {keepsOwn && <ForwardingSteps view={view} mode={line.mode} />}
        {!keepsOwn && (
          <p className="mt-5 rounded-xl bg-mint px-4 py-3 text-sm text-text-primary" data-testid="phone-own-number-note">Put <span className="figure font-semibold">{line.display}</span> on your website, your van and your cards. It also shows on Get it live.</p>
        )}
      </section>

      {keepsOwn && (
        <section className={card} aria-labelledby="phone-test">
          <h2 id="phone-test" className={h2}>Test it</h2>
          <p className="mt-1 text-sm text-text-secondary">We call the number your customers call, and check the call reaches {ASSISTANT_NAME} with the caller&apos;s number.</p>
          {test && (
            <div className={`mt-4 rounded-xl px-4 py-3 text-sm ${test.tone}`} role="status" data-testid="phone-test-result" data-result={line.test!.result}>
              <p className="font-semibold">{test.title}</p>
              <p className="mt-1">{test.body}</p>
            </div>
          )}
          <button type="button" className={`${quiet} mt-4`} disabled={busy || waiting || !line.ownNumber} onClick={() => void act('POST', { action: 'test' })} data-testid="phone-test">{waiting ? 'Testing…' : line.test ? 'Test again' : 'Test it'}</button>
          {!line.ownNumber && <p className="mt-2 text-xs text-text-muted">Add the number your customers call first.</p>}
        </section>
      )}
    </div>
  )
}
