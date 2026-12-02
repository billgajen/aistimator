'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { accountDate, closeNameMatches } from '@qolumns/shared'
import { CLOSE_COPY, EXPORT_COPY, closingNoticeLine, type ClosureView, type ExportView } from '@/lib/account/copy'
import { apiFetch } from '@/lib/api-fetch'

/**
 * T-225 (E1): Settings → "Your data" and "Close your account".
 *
 * Two things the Privacy Policy promises, done by the business itself:
 *   - "Download my data": a copy is made in the background and shown here when it is ready (and an
 *     email says so). Downloading asks the server for an address that works for a few minutes.
 *   - "Close my account": behind a second step where the business's name is typed exactly. While
 *     an account is closing, this section says the day it is deleted and offers "Keep my account".
 *
 * Every answer is read through `apiFetch`, so what is shown is always a sentence of ours. The
 * words are in lib/account/copy.ts, the same ones the server answers with.
 *
 * Design (Docs/design/system.md): the standard juniper button for the ordinary action; the
 * destructive one is `danger`, sits apart under a rule, and is never yellow. Fields and outlined
 * controls have an edge that can be seen (`border-field`).
 */

const CARD = 'rounded-xl bg-surface p-6 shadow-warm'
const PRIMARY = 'inline-flex min-h-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50'
const OUTLINE = 'inline-flex min-h-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-field bg-white px-4 py-2 text-sm font-medium text-text-primary hover:bg-background disabled:opacity-50'
const DANGER_OUTLINE = 'inline-flex min-h-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-danger bg-white px-4 py-2 text-sm font-medium text-danger hover:bg-danger-light disabled:opacity-50'
const DANGER = 'inline-flex min-h-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white disabled:opacity-50'
const FIELD = 'mt-1 w-full rounded-lg border border-field bg-white px-3 py-2 text-text-primary focus:border-primary focus:outline-none focus:ring-2'

/** Told to the notice at the top of the dashboard (ClosingNotice) when this section closes or keeps the account */
export const CLOSURE_CHANGED_EVENT = 'account-closure-changed'

const POLL_MS = 4000
/** The page stops asking after this many tries (the copy is then counted as failed by the server anyway) */
const POLL_TRIES = 120

function sizeWords(bytes: number | null): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function YourData() {
  const [latest, setLatest] = useState<ExportView | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const tries = useRef(0)

  const load = useCallback(async () => {
    const res = await apiFetch<{ exports?: ExportView[] }>('/api/tenant/data-export', { fallback: EXPORT_COPY.loadFailed })
    if (res.ok) setLatest(res.data?.exports?.[0] ?? null)
    else setMessage(res.message)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // while a copy is being made, look again every few seconds
  const working = latest?.status === 'queued' || latest?.status === 'working'
  useEffect(() => {
    if (!working) {
      tries.current = 0
      return
    }
    const timer = setInterval(() => {
      if (tries.current++ < POLL_TRIES) void load()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [working, load])

  async function start() {
    setBusy(true)
    setMessage(null)
    const res = await apiFetch<{ export?: ExportView }>('/api/tenant/data-export', { method: 'POST', fallback: EXPORT_COPY.notStarted })
    if (res.ok && res.data?.export) setLatest(res.data.export)
    else {
      setMessage(res.ok ? EXPORT_COPY.notStarted : res.message)
      void load()
    }
    setBusy(false)
  }

  async function download(id: string) {
    setBusy(true)
    setMessage(null)
    const res = await apiFetch<{ url?: string }>(`/api/tenant/data-export/${encodeURIComponent(id)}/download`, { fallback: EXPORT_COPY.storage })
    if (res.ok && res.data?.url) window.location.assign(res.data.url)
    else {
      setMessage(res.ok ? EXPORT_COPY.storage : res.message)
      void load()
    }
    setBusy(false)
  }

  return (
    <section id="your-data" className={`${CARD} scroll-mt-24`} data-testid="your-data">
      <h2 className="text-lg font-medium text-text-primary">{EXPORT_COPY.title}</h2>
      <p className="mt-1 text-sm text-text-secondary">{EXPORT_COPY.intro}</p>
      <p className="mt-2 text-sm text-text-muted">{EXPORT_COPY.how}</p>

      {latest && (latest.status === 'ready' || working) && (
        <div className="mt-6 rounded-lg bg-background p-4" data-testid="data-export-latest" data-status={latest.status}>
          {working ? (
            <p className="flex items-center gap-3 text-sm text-text-secondary" role="status">
              <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-primary border-t-transparent" aria-hidden="true" />
              {EXPORT_COPY.working}
            </p>
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-text-secondary" data-testid="data-export-ready">
                {`A copy made on ${accountDate(latest.createdAt)} is ready. It is kept until ${latest.keptUntil ?? ''}${sizeWords(latest.sizeBytes) ? ` (${sizeWords(latest.sizeBytes)})` : ''}.`}
              </p>
              <button type="button" onClick={() => download(latest.id)} disabled={busy} className={OUTLINE} data-testid="data-export-download">
                {EXPORT_COPY.download}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
        {(message || (latest && !working && latest.status !== 'ready' && latest.message)) && (
          <span className="text-sm text-danger" role="status" data-testid="data-export-message">
            {message || latest?.message}
          </span>
        )}
        <button type="button" onClick={start} disabled={busy || working} className={PRIMARY} data-testid="data-export-start">
          {busy && !working ? EXPORT_COPY.starting : EXPORT_COPY.button}
        </button>
      </div>
    </section>
  )
}

function CloseAccount() {
  const [closure, setClosure] = useState<ClosureView | null>(null)
  const [businessName, setBusinessName] = useState('')
  const [asking, setAsking] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    const res = await apiFetch<{ closure?: ClosureView; businessName?: string }>('/api/tenant/close-account', { fallback: EXPORT_COPY.loadFailed })
    if (res.ok && res.data?.closure) {
      setClosure(res.data.closure)
      setBusinessName(res.data.businessName ?? '')
    } else if (!res.ok) setMessage({ ok: false, text: res.message })
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const changed = () => window.dispatchEvent(new Event(CLOSURE_CHANGED_EVENT))

  async function close(event: FormEvent) {
    event.preventDefault()
    setMessage(null)
    if (!closeNameMatches(typed, businessName)) {
      setMessage({ ok: false, text: CLOSE_COPY.wrongName })
      return
    }
    setBusy(true)
    const res = await apiFetch<{ closure?: ClosureView }>('/api/tenant/close-account', { method: 'POST', json: { confirmName: typed }, fallback: CLOSE_COPY.failed })
    if (res.ok && res.data?.closure) {
      setClosure(res.data.closure)
      setAsking(false)
      setTyped('')
      changed()
    } else {
      setMessage({ ok: false, text: res.ok ? CLOSE_COPY.failed : res.message })
      void load()
    }
    setBusy(false)
  }

  async function keep() {
    setBusy(true)
    setMessage(null)
    const res = await apiFetch<{ closure?: ClosureView; planLine?: string | null }>('/api/tenant/close-account/keep', { method: 'POST', fallback: CLOSE_COPY.keepFailed })
    if (res.ok && res.data?.closure) {
      setClosure(res.data.closure)
      setMessage({ ok: true, text: [CLOSE_COPY.kept, res.data.planLine].filter(Boolean).join(' ') })
      changed()
    } else {
      setMessage({ ok: false, text: res.ok ? CLOSE_COPY.keepFailed : res.message })
      void load()
    }
    setBusy(false)
  }

  if (!closure) {
    return message ? (
      <section id="your-account" className={`${CARD} scroll-mt-24`} data-testid="your-account">
        <h2 className="text-lg font-medium text-text-primary">{CLOSE_COPY.title}</h2>
        <p className="mt-2 text-sm text-danger" role="status">
          {message.text}
        </p>
      </section>
    ) : null
  }

  // ---- an account that is closing: the day, and the way back ----
  if (closure.closing) {
    return (
      <section id="your-account" className="scroll-mt-24 rounded-xl border border-danger-line bg-danger-light p-6" data-testid="your-account" data-closing="true">
        <h2 className="text-lg font-medium text-danger">{closingNoticeLine(accountDate(closure.deleteAfter))}</h2>
        {closure.deletionStarted ? (
          <p className="mt-2 text-sm text-text-primary">{CLOSE_COPY.tooLate}</p>
        ) : (
          <>
            <p className="mt-2 text-sm text-text-primary">{CLOSE_COPY.keepWhat}</p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
              {message && !message.ok && (
                <span className="text-sm text-danger" role="status" data-testid="close-account-message">
                  {message.text}
                </span>
              )}
              <button type="button" onClick={keep} disabled={busy} className={PRIMARY} data-testid="keep-account">
                {busy ? CLOSE_COPY.keeping : CLOSE_COPY.keep}
              </button>
            </div>
          </>
        )}
      </section>
    )
  }

  // ---- an open account ----
  return (
    <section id="your-account" className={`${CARD} scroll-mt-24`} data-testid="your-account" data-closing="false">
      <h2 className="text-lg font-medium text-text-primary">{CLOSE_COPY.title}</h2>
      <p className="mt-1 text-sm text-text-secondary">{CLOSE_COPY.what}</p>
      <p className="mt-2 text-sm text-text-secondary">{CLOSE_COPY.when}</p>
      <p className="mt-2 text-sm text-text-secondary">{CLOSE_COPY.now}</p>
      <p className="mt-2 text-sm text-text-secondary">{CLOSE_COPY.plan}</p>
      {message?.ok && (
        <p className="mt-4 text-sm text-secondary" role="status" data-testid="close-account-message">
          {message.text}
        </p>
      )}

      {/* the destructive action sits apart: under a rule, with a wider gap */}
      <div className="mt-8 border-t border-border pt-6">
        {!asking ? (
          <button
            type="button"
            onClick={() => {
              setAsking(true)
              setMessage(null)
            }}
            className={DANGER_OUTLINE}
            data-testid="close-account-start"
          >
            {CLOSE_COPY.start}
          </button>
        ) : (
          <form onSubmit={close} data-testid="close-account-form">
            <p className="text-sm text-text-primary">{CLOSE_COPY.typeName}</p>
            <p className="mt-2 break-words rounded-lg bg-background px-3 py-2 text-sm font-semibold text-text-primary" data-testid="close-account-name">
              {businessName}
            </p>
            <div className="mt-4 sm:max-w-sm">
              <label htmlFor="close-account-typed" className="block text-sm font-medium text-text-secondary">
                {CLOSE_COPY.nameLabel}
              </label>
              <input
                id="close-account-typed"
                type="text"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                className={FIELD}
              />
            </div>
            {message && !message.ok && (
              <p className="mt-3 text-sm text-danger" role="status" data-testid="close-account-message">
                {message.text}
              </p>
            )}
            <div className="mt-6 flex flex-col-reverse gap-6 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={() => {
                  setAsking(false)
                  setTyped('')
                  setMessage(null)
                }}
                disabled={busy}
                className={OUTLINE}
              >
                {CLOSE_COPY.cancel}
              </button>
              <button type="submit" disabled={busy || !closeNameMatches(typed, businessName)} className={DANGER} data-testid="close-account-confirm">
                {busy ? CLOSE_COPY.closing : CLOSE_COPY.button}
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  )
}

export function DataAndAccount() {
  // An email's link names one of the two sections; they are drawn after the page has loaded, so the page is moved to it here
  useEffect(() => {
    const id = window.location.hash.replace('#', '')
    if (id !== 'your-data' && id !== 'your-account') return
    const timer = setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }), 300)
    return () => clearTimeout(timer)
  }, [])

  return (
    <>
      <YourData />
      <CloseAccount />
    </>
  )
}
