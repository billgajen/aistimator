'use client'

import { ASSISTANT_NAME, formatMoney } from '@qolumns/shared'
import type { CallCard } from '@/lib/assistant/tools'

/**
 * The cards that come up on a call's screen as she works: an estimate with its lines, the free
 * times as choices to tap, a confirmation. (T-214; moved here in T-220 so that the site's sample
 * call draws the very same cards. `still`: a picture of a card, with nothing to tap.)
 */
export function Card({ card, locale: pageLocale, picking, onPick, still = false }: { card: CallCard; locale: string; picking: string | null; onPick: (slot: string, kind: string) => void; still?: boolean }) {
  if (card.type === 'estimate') {
    // T-220: the business's own way of writing money (the card carries it), never the caller's browser's
    const locale = card.locale ?? pageLocale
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
          {card.slots.map((slot) =>
            still ? (
              <span key={slot.id} className="flex min-h-[48px] items-center rounded-xl border border-field bg-white px-4 py-3 text-left text-sm font-semibold text-text-primary" data-testid="card-time-shown">{slot.when}</span>
            ) : (
              <button key={slot.id} type="button" disabled={picking !== null} onClick={() => onPick(slot.id, card.kind)} className="min-h-[48px] rounded-xl border border-field bg-white px-4 py-3 text-left text-sm font-semibold text-text-primary transition hover:bg-mint disabled:opacity-50" data-testid="card-time">
                {picking === slot.id ? 'Booking…' : slot.when}
              </button>
            )
          )}
        </div>
        <p className="mt-2 text-xs text-text-muted">Times are in {card.zone}.</p>
      </div>
    )
  }
  return (
    <div className="flex gap-3 rounded-xl border border-secondary-line bg-mint p-4 animate-fade-in-up" data-testid="card-done">
      <span className="font-semibold text-secondary" aria-hidden="true">✓</span>
      <span className="min-w-0 text-sm"><span className="block font-semibold text-text-primary">{card.title}</span><span className="block text-text-secondary">{card.text}</span>{card.note ? <span className="mt-1 block text-text-secondary" data-testid="card-note">{card.note}</span> : null}</span>
    </div>
  )
}
