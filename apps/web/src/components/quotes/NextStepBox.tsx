'use client'

import { QUOTE_TURN_COPY } from '@qolumns/shared'
import type { QuoteTurn } from '@qolumns/shared'
import { GuideLink } from '@/components/guide/GuideLink'

// T-169: 44 px tall on a phone (system.md, Layout)
const PRIMARY =
  'inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-50 sm:min-h-[40px]'
const SECONDARY =
  'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-field bg-background px-4 py-2 text-sm font-semibold text-text-primary transition-colors hover:bg-surface sm:min-h-[40px]'

/**
 * T-158: the top of the quote page. One sentence saying whose turn it is and
 * one main button, both from `quoteTurn` in @qolumns/shared. The buttons run
 * the page's existing actions; nothing here decides what is allowed.
 */
export function NextStepBox({
  turn,
  firstName,
  email,
  phone,
  approving,
  onApprove,
  onEdit,
  pricing,
  priceResult,
  onPrice,
  resending,
  onSendAgain,
  onTryAgain,
  note,
  beforeApprove,
}: {
  turn: QuoteTurn
  firstName: string | null
  email: string | null
  phone: string | null
  approving: boolean
  onApprove: () => void
  onEdit: () => void
  pricing: boolean
  priceResult: string | null
  onPrice: () => void
  resending: boolean
  onSendAgain: () => void
  /** T-201: given only for a request that could not be priced; `pricing` and `priceResult` are its state too */
  onTryAgain?: () => void
  /** T-169: a quieter line under the sentence (what the customer sees while the quote waits) */
  note?: string | null
  /** T-213: shown above the approve button while the quote waits for approval ("Time needed") */
  beforeApprove?: React.ReactNode
}) {
  const B = QUOTE_TURN_COPY.pageButtons
  const contact = turn.action === 'contact' || turn.action === 'answer_question'

  return (
    <section
      className={`mb-6 rounded-2xl border bg-white p-5 shadow-warm-md ${turn.action ? 'border-primary' : 'border-border'}`}
      data-testid="next-step"
      data-action={turn.action ?? 'none'}
    >
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">{QUOTE_TURN_COPY.nextStepTitle}</p>
      <p className="mt-2 text-base text-text-primary" data-testid="next-step-sentence">
        {turn.sentence}
      </p>
      {note && (
        <p className="mt-1 text-sm text-text-secondary" data-testid="next-step-note">
          {note}
        </p>
      )}

      {turn.action === 'approve' && beforeApprove}

      {turn.action && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {turn.action === 'approve' && (
            <>
              <button type="button" onClick={onApprove} disabled={approving} className={PRIMARY}>
                {approving ? B.approving : B.approve}
              </button>
              {/* T-207: how checking and approving works, only while this quote waits for it */}
              <GuideLink id="approve" />
            </>
          )}
          {turn.action === 'add_price' && (
            <button type="button" onClick={onEdit} className={PRIMARY}>
              {B.editQuote}
            </button>
          )}
          {turn.action === 'price_request' && (
            <>
              <button type="button" onClick={onPrice} disabled={pricing} className={PRIMARY}>
                {pricing ? B.pricingRequest : B.priceRequest}
              </button>
              <a href="/app/settings/billing" className={SECONDARY}>
                {B.upgradePlan}
              </a>
              {priceResult && <span className="text-xs text-text-muted">{priceResult}</span>}
            </>
          )}
          {turn.action === 'send_again' && (
            <button type="button" onClick={onSendAgain} disabled={resending} className={PRIMARY} data-testid="send-again">
              {resending ? B.sendingAgain : B.sendAgain}
            </button>
          )}
          {contact && email && (
            <a href={`mailto:${email}`} className={PRIMARY} data-testid="next-step-email">
              {B.email(firstName)}
            </a>
          )}
          {contact && phone && (
            <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className={email ? SECONDARY : PRIMARY} data-testid="next-step-call">
              {B.call(firstName)}
            </a>
          )}
          {/* T-201: a request that could not be priced can be priced again (the same route as "Price this request") */}
          {onTryAgain && (
            <>
              <button type="button" onClick={onTryAgain} disabled={pricing} className={email || phone ? SECONDARY : PRIMARY} data-testid="try-again">
                {pricing ? B.tryingAgain : B.tryAgain}
              </button>
              {priceResult && (
                <span className="text-xs text-text-muted" role="status" data-testid="try-again-note">
                  {priceResult}
                </span>
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
