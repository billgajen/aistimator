'use client'

import Link from 'next/link'
import { useState } from 'react'
import { QUOTE_TURN_COPY } from '@qolumns/shared'
import type { QuoteTurnTone } from '@qolumns/shared'
import { TurnBadge } from '@/components/quotes/TurnBadge'
import { QuoteThumb } from '@/components/quotes/CustomerPhotos'
import { apiFetch } from '@/lib/api-fetch'

export interface WaitingQuote {
  id: string
  customerName: string
  serviceName: string
  /** null when the request has no price (it could not be priced) */
  priceLabel: string | null
  createdLabel: string
  /** T-158: the label the quotes list shows for this quote (quote-turn.ts) */
  label: string
  tone: QuoteTurnTone
  /** approve = Approve & send here; open = the next step happens on the quote page */
  action: 'approve' | 'open'
  /** The words on the button for an `open` row */
  buttonLabel: string
  /** T-169: the first photo the customer sent (a path that needs the business's sign-in), or null */
  photoUrl?: string | null
}

/**
 * T-152: the top of Home — what is waiting for the owner. A quote to approve
 * has one Approve & send (the same POST /api/quotes/:id/approve as the quote
 * page). T-158: a customer question and a request that could not be priced
 * are listed too, with the same labels as the quotes list and a button that
 * opens the quote. Hidden when there is nothing waiting.
 */
export function WaitingForYou({ quotes }: { quotes: WaitingQuote[] }) {
  const [state, setState] = useState<Record<string, { busy?: boolean; sent?: string; error?: string }>>({})

  if (quotes.length === 0) return null

  async function approve(q: WaitingQuote) {
    setState((s) => ({ ...s, [q.id]: { busy: true } }))
    // T-225 (E6): read through apiFetch: a failure is a plain sentence, never an error's own text.
    // Approving also sends the email, so it is given a minute before the page says it is taking too long
    const res = await apiFetch<{ emailed?: boolean } | null>(`/api/quotes/${q.id}/approve`, { method: 'POST', timeoutMs: 60_000, fallback: 'This quote could not be approved. Try again.' })
    if (!res.ok) {
      setState((s) => ({ ...s, [q.id]: { error: res.message } }))
      return
    }
    setState((s) => ({
      ...s,
      [q.id]: { sent: res.data?.emailed ? `Sent to ${q.customerName}` : 'Approved. No email went out; open it to text or copy the link.' },
    }))
  }

  const open = quotes.filter((q) => !state[q.id]?.sent).length

  return (
    <section className="mb-8 rounded-2xl bg-white p-6 shadow-warm-md" data-testid="waiting-for-you">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="font-display text-lg font-bold text-text-primary">{QUOTE_TURN_COPY.home.title}</h2>
        <span className="text-sm text-text-secondary" data-testid="waiting-count">
          <span className="figure">{open}</span> {QUOTE_TURN_COPY.home.count(open)}
        </span>
      </div>
      <ul className="divide-y divide-border">
        {quotes.map((q) => {
          const st = state[q.id] ?? {}
          return (
            <li
              key={q.id}
              className="flex flex-col gap-3 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
              data-testid="waiting-quote"
              data-action={q.action}
            >
              <Link href={`/app/quotes/${q.id}`} className="flex min-h-[44px] min-w-0 items-center gap-3 hover:underline">
                {q.photoUrl && <QuoteThumb url={q.photoUrl} customerName={q.customerName} />}
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-text-primary">{q.customerName}</span>
                  <span className="block truncate text-sm text-text-secondary">
                    {q.serviceName} · {q.createdLabel}
                  </span>
                </span>
              </Link>
              <div className="flex shrink-0 flex-wrap items-center gap-3">
                <TurnBadge turn={{ label: q.label, tone: q.tone, detail: '' }} showDetail={false} />
                {q.priceLabel && <span className="figure text-lg font-medium text-text-primary">{q.priceLabel}</span>}
                {st.sent ? (
                  <span className="text-sm font-medium text-primary" role="status">
                    {st.sent}
                  </span>
                ) : q.action === 'approve' ? (
                  <button
                    type="button"
                    onClick={() => approve(q)}
                    disabled={st.busy}
                    className="inline-flex min-h-[44px] items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-50 sm:min-h-[40px]"
                  >
                    {st.busy ? QUOTE_TURN_COPY.pageButtons.approving : QUOTE_TURN_COPY.pageButtons.approve}
                  </button>
                ) : (
                  <Link
                    href={`/app/quotes/${q.id}`}
                    className="inline-flex min-h-[44px] items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary-hover sm:min-h-[40px]"
                  >
                    {q.buttonLabel}
                  </Link>
                )}
              </div>
              {st.error && (
                <p className="text-sm text-danger sm:basis-full" role="alert">
                  {st.error}{' '}
                  <Link href={`/app/quotes/${q.id}`} className="font-semibold underline">
                    Open it
                  </Link>
                </p>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
