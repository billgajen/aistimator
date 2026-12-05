'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ASSISTANT_NAME, type PhoneRules } from '@qolumns/shared'
import type { PhoneView } from '@/lib/phone/view'
import { card, h2, main, quiet } from './parts'
import { CopyButton, NumberField, sendPhone } from './phone/bits'
import { ForwardingCard } from './phone/ForwardingCard'
import { HowItWorks } from './phone/HowItWorks'
import { RulesCard } from './phone/RulesCard'
import { IdUpload, UkConfirm, UkStatus, type IdFiles, type UkSend } from './phone/UkSetup'

/**
 * T-229, T-230: Assistant Murph › Phone. Before a number: what it does, one button, and "How it works".
 * With a number, three sections, each with a big title: "Your phone line" (your business number →
 * your Murph number), the path ("Keep your own number" or "Use your Murph number") with which calls
 * Murph takes, and "Send your calls to Murph" (your phone company's codes); then "Test it".
 * Where numbers are not offered yet: "Phone calls are coming next".
 * T-231: a UK business registers first: the button opens "Confirm your business details", then the
 * tab says where the approval stands (waiting, refused with the reason and the field to fix).
 */

const TEST_WORDS: Record<string, { tone: string; title: string; body: string }> = {
  waiting: { tone: 'bg-mist text-text-primary', title: 'Calling your number now…', body: "Don't answer it: let it ring until it goes to " + ASSISTANT_NAME + '. This takes up to a minute.' },
  ok: { tone: 'bg-secondary-light text-secondary', title: 'Forwarding works', body: `Calls reach ${ASSISTANT_NAME}, and the caller's number comes through.` },
  // a warning, not a failure: calls still reach her (Docs/design/system.md: a warning is tertiary; no amber tint)
  hidden: {
    tone: 'border border-tertiary-line bg-white text-tertiary',
    title: "Your phone is hiding the caller's number",
    body: `The call reached ${ASSISTANT_NAME}, but it showed your own number instead of the caller's. She will ask each caller for their number. To fix it: on an office or internet phone system, turn on "Keep original caller ID" (it may be called "Pass through caller ID") for forwarded calls. On a mobile, ask your phone company to keep the caller's number on forwarded calls. Then test again.`,
  },
  not_reached: { tone: 'bg-danger-light text-danger', title: `The test call did not reach ${ASSISTANT_NAME}`, body: 'Check that forwarding is on (the codes above), then test again. If you send only the calls you don\'t answer, let the test call ring without answering.' },
  failed: { tone: 'bg-danger-light text-danger', title: 'The test call could not be made', body: 'Check your business number, then try again in a moment.' },
}

const FILES_FAILED = 'Your files could not be sent. Check your connection and try again.'
const bigTitle = 'font-display text-2xl font-extrabold tracking-tight text-text-primary'
const alert = 'mt-4 rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger'
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })

export function PhoneSettings() {
  const [view, setView] = useState<PhoneView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(null)
  const [ukOpen, setUkOpen] = useState(false)

  const take = useCallback((next: PhoneView | null) => {
    if (next) setView(next)
  }, [])

  useEffect(() => {
    void sendPhone('GET').then((r) => (r.view ? take(r.view) : setError(r.error)))
  }, [take])

  // a test that is waiting is asked about every few seconds until it has its result
  const waiting = view?.line?.test?.result === 'waiting'
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void sendPhone('GET').then((r) => r.view && setView(r.view)), 3000)
    return () => clearInterval(timer)
  }, [waiting])

  // a UK registration waiting for approval: asked about every 30 seconds while the tab is open (the server asks the phone company at most once a minute)
  const ukWaiting = view?.uk?.approval === 'pending' || view?.uk?.approval === 'approved'
  useEffect(() => {
    if (!ukWaiting) return
    const timer = setInterval(() => void sendPhone('GET').then((r) => r.view && setView(r.view)), 30_000)
    return () => clearInterval(timer)
  }, [ukWaiting])

  const ukSend: UkSend = async (body) => {
    setBusy(true)
    setError(null)
    const r = await sendPhone('POST', body)
    setBusy(false)
    if (r.view) take(r.view)
    if (!r.error) setUkOpen(false)
    return { errors: r.errors, error: r.error }
  }

  const sendFiles = async (files: IdFiles) => {
    setBusy(true)
    setError(null)
    const pairs = [
      { kind: 'proof_of_identity', file: files.id, documentType: files.idType },
      { kind: 'proof_of_address', file: files.address, documentType: files.addressType },
    ]
    try {
      const asked = await fetch('/api/assistant/phone', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'id_upload', files: pairs.map((p) => ({ kind: p.kind, contentType: p.file.type, size: p.file.size })) }) })
      const json = (await asked.json().catch(() => null)) as { uploads?: Array<{ kind: string; key: string; url: string; contentType: string }>; error?: { message?: string } } | null
      if (!asked.ok || !json?.uploads) {
        setError(json?.error?.message ?? FILES_FAILED)
        setBusy(false)
        return
      }
      for (const up of json.uploads) {
        const file = pairs.find((p) => p.kind === up.kind)!.file
        const put = await fetch(up.url, { method: 'PUT', headers: { 'Content-Type': up.contentType }, body: file })
        if (!put.ok) throw new Error('upload')
      }
      const r = await sendPhone('POST', { action: 'send_id', files: json.uploads.map((u) => ({ kind: u.kind, key: u.key, contentType: u.contentType, documentType: pairs.find((p) => p.kind === u.kind)!.documentType })) })
      if (r.view) take(r.view)
      if (r.error) setError(r.error)
    } catch {
      setError(FILES_FAILED)
    }
    setBusy(false)
  }

  const act = async (method: 'POST' | 'PUT', body: Record<string, unknown>) => {
    setBusy(true)
    setError(null)
    setFieldError(null)
    const r = await sendPhone(method, body)
    setBusy(false)
    if (r.view) take(r.view)
    if (r.error) {
      if (r.field) setFieldError({ field: r.field, message: r.error })
      else setError(r.error)
    }
  }

  if (!view) return <section className={card}><p className="text-sm text-text-secondary" role="status">{error ?? 'Loading…'}</p></section>

  if (view.offer === 'not_country' && !view.line) {
    return (
      <section className={card} aria-labelledby="phone-title" data-testid="phone-coming">
        <h2 id="phone-title" className={h2}>Phone calls are coming next</h2>
        <p className="mt-1 text-sm text-text-secondary">{ASSISTANT_NAME} answers phone calls for businesses in the United States, Canada and the UK first. Your country is next. Until then she answers your customers on the web: from your website, your quote link and their estimates.</p>
      </section>
    )
  }

  if (!view.line) {
    const uk = view.offer === 'offered' ? view.uk : null
    // T-231: a UK business confirms its details (the button opens the screen; a refusal opens it again to fix)
    if (uk && !uk.needsId && (ukOpen || uk.approval === 'rejected')) {
      return (
        <div className="space-y-6">
          {uk.approval === 'rejected' && <section className={card} aria-labelledby="phone-title" data-testid="phone-get"><h2 id="phone-title" className={bigTitle}>Let {ASSISTANT_NAME} answer your calls</h2><div className="mt-4"><UkStatus uk={uk} formOpen onFix={() => setUkOpen(true)} /></div></section>}
          <UkConfirm uk={uk} busy={busy} send={ukSend} onCancel={uk.approval === 'none' ? () => setUkOpen(false) : null} />
        </div>
      )
    }
    return (
      <section className={card} aria-labelledby="phone-title" data-testid="phone-get">
        <h2 id="phone-title" className={bigTitle}>Let {ASSISTANT_NAME} answer your calls</h2>
        <p className="mt-2 max-w-2xl text-sm text-text-secondary">Keep your current number and forward calls to {ASSISTANT_NAME}, or use a new {ASSISTANT_NAME} number as your business number. Either way you get a {ASSISTANT_NAME} number to start.</p>
        {error && <p role="alert" className={alert}>{error}</p>}
        <div className="mt-5">
          {uk && uk.approval !== 'none' && (
            <>
              <UkStatus uk={uk} formOpen={false} onFix={() => setUkOpen(true)} />
              {uk.needsId && <IdUpload busy={busy} send={(files) => void sendFiles(files)} />}
            </>
          )}
          {view.offer === 'offered' && (!uk || uk.approval === 'none') && (
            <>
              <button type="button" className={main} disabled={busy} onClick={() => (uk ? setUkOpen(true) : void act('POST', { action: 'get_number' }))} data-testid="phone-get-number">{busy ? 'Setting it up…' : `Set up ${ASSISTANT_NAME}'s phone line`}</button>
              <p className="mt-2 text-xs text-text-muted" data-testid="phone-offer-note">
                {uk ? 'UK phone rules ask us to register your business first. One short screen, filled in for you; approval is free. ' : ''}
                {view.trial
                  ? `On the free plan the number is yours for a month, and calls use your free ${ASSISTANT_NAME} minutes. Choose a plan to keep it.`
                  : `A local number, in your area code where one is free. Calls use your plan's ${ASSISTANT_NAME} minutes, shared with web calls.`}
              </p>
            </>
          )}
          {view.offer === 'plan' && <p className="text-sm text-text-primary" data-testid="phone-plan">A {ASSISTANT_NAME} number comes with the Starter and Pro plans. <Link href="/app/settings/billing" className="font-semibold text-primary underline underline-offset-2">Choose a plan</Link></p>}
          {view.offer === 'trial_used' && <p className="text-sm text-text-primary" data-testid="phone-trial-used">Your free month with a {ASSISTANT_NAME} number has ended. Choose a plan to get a number again. <Link href="/app/settings/billing" className="font-semibold text-primary underline underline-offset-2">Choose a plan</Link></p>}
          {view.offer === 'not_set_up' && <p className="text-sm text-text-primary" data-testid="phone-not-set-up">Phone numbers are not switched on yet. They will be soon.</p>}
        </div>
        <div className="mt-6 border-t border-border pt-5"><HowItWorks /></div>
      </section>
    )
  }

  const line = view.line
  const keep = line.rules.path === 'keep'
  const test = line.test ? TEST_WORDS[line.test.result] : null
  const saveRules = (rules: PhoneRules) => void act('PUT', { rules })

  return (
    <div className="space-y-6" data-testid="phone-line">
      {error && <p role="alert" className={alert}>{error}</p>}

      <section className={card} aria-labelledby="phone-title" data-testid="phone-your-line">
        <h2 id="phone-title" className={bigTitle}>Your phone line</h2>
        <div className="mt-5 grid items-stretch gap-3 sm:grid-cols-[1fr_auto_1fr]">
          <div className="rounded-xl bg-surface p-4" data-testid="phone-business-side">
            {keep ? (
              <NumberField id="phone-own" label="Your business number" hint="The number your customers call." value={line.ownNumber} placeholder={view.placeholder} error={fieldError?.field === 'ownNumber' ? fieldError.message : null} onSave={(typed) => void act('PUT', { ownNumber: typed })} testId="phone-own" disabled={busy} />
            ) : (
              <>
                <p className="text-sm font-semibold text-text-primary">Your business number</p>
                <p className="mt-1 text-sm text-text-secondary" data-testid="phone-own-is-murph">Your {ASSISTANT_NAME} number is your business number.</p>
              </>
            )}
          </div>
          <svg viewBox="0 0 24 24" className="mx-auto h-6 w-6 rotate-90 self-center text-text-muted sm:rotate-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          <div className="rounded-xl bg-mint p-4">
            <p className="text-sm font-semibold text-text-primary">Your {ASSISTANT_NAME} number</p>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <span className="figure text-2xl font-bold text-text-primary" data-testid="phone-number">{line.display}</span>
              <CopyButton text={line.display} testId="phone-copy" />
            </div>
          </div>
        </div>
        <p className="mt-3 text-sm text-text-secondary">{keep ? `Calls you send from your number arrive at ${ASSISTANT_NAME}.` : `Put ${line.display} on your website, your van and your cards. It also shows on Get it live.`}</p>
        {line.trialEndsAt && (
          <p className="mt-3 rounded-xl border border-tertiary-line bg-white px-4 py-3 text-sm text-tertiary" data-testid="phone-trial">
            On the free plan this number is yours until {day(line.trialEndsAt)}. Choose a plan before then to keep it. <Link href="/app/settings/billing" className="font-semibold underline underline-offset-2">Choose a plan</Link>
          </p>
        )}
        <p className="mt-3 text-xs text-text-muted">{ASSISTANT_NAME} says she is your AI assistant and that calls are transcribed. No recording is kept; you get the notes and the transcript, kept for 90 days like every call.</p>
      </section>

      <RulesCard view={view} busy={busy} fieldError={fieldError} onRules={saveRules} onRingPhone={(typed) => void act('PUT', { ringPhone: typed })} />

      {keep && <ForwardingCard view={view} />}

      {keep && (
        <section className={card} aria-labelledby="phone-test">
          <h2 id="phone-test" className={h2}>Test it</h2>
          <p className="mt-1 text-sm text-text-secondary">We call your business number and check the call reaches {ASSISTANT_NAME} with the caller&apos;s number.</p>
          {test && (
            <div className={`mt-4 rounded-xl px-4 py-3 text-sm ${test.tone}`} role="status" data-testid="phone-test-result" data-result={line.test!.result}>
              <p className="font-semibold">{test.title}</p>
              <p className="mt-1">{test.body}</p>
            </div>
          )}
          <button type="button" className={`${quiet} mt-4`} disabled={busy || waiting || !line.ownNumber} onClick={() => void act('POST', { action: 'test' })} data-testid="phone-test">{waiting ? 'Testing…' : line.test ? 'Test again' : 'Test it'}</button>
          {!line.ownNumber && <p className="mt-2 text-xs text-text-muted">Add your business number first.</p>}
        </section>
      )}

      <details className={`${card} text-sm`} data-testid="phone-how-closed">
        <summary className="cursor-pointer font-semibold text-text-primary">How it works</summary>
        <div className="mt-4"><HowItWorks title="" /></div>
      </details>
    </div>
  )
}
