'use client'

import { ASSISTANT_NAME, HANDOVER_KIND_WORDS, HANDOVER_URGENCY_WORDS } from '@qolumns/shared'
import { actionLine, didFromEvents, promiseOf } from '@/lib/assistant/handover'
import { defaultWorkingHours } from '@/lib/assistant/working-hours'
import { useVisitorRegion } from '@/components/marketing/useVisitorRegion'
import { sampleFormat } from '@/lib/marketing/visitor-region'
import type { MurphExample } from './MurphParts'

/** A Tuesday in working hours, in either market: the sample's promise is the one a caller would be given then */
const SAMPLE_NOW = new Date('2026-12-01T15:00:00Z')
export const SAMPLE_ABOUT = 'when the work can start'
/** Numbers kept for examples in each market (never a real line) */
const SAMPLE_PHONE: Record<string, string> = { US: '(555) 201-0142', GB: '020 7946 0142' }

/**
 * T-219: what a business is sent when she passes something on, made by the product's own handover
 * rules (the line a business reads, what she did, what the customer was told) from the site's own
 * example job. T-220: its money is written the visitor's own market's way (lib/marketing/
 * visitor-region.ts), it shows who called as the real one does, and it fills the height it is given
 * so that it stands level with the player beside it.
 */
export function SampleNotes({ example, label, className = '' }: { example: MurphExample; label: string; className?: string }) {
  const format = sampleFormat(useVisitorRegion())
  const who = { name: example.customerName }
  const action = actionLine({ kind: 'call_back', urgency: 'today', about: SAMPLE_ABOUT, who })
  const did = didFromEvents(
    [
      { kind: 'estimate', text: example.serviceName, data: { total: example.total } },
      { kind: 'estimate_sent', text: example.serviceName, data: { how: 'sent' } },
    ],
    { currency: format.currency, locale: format.locale }
  )
  const promise = promiseOf({ kind: 'call_back', urgency: 'today', business: example.businessName, hours: defaultWorkingHours(format.timeZone), now: SAMPLE_NOW })
  const term = 'text-xs font-semibold uppercase tracking-[0.14em] text-text-muted'
  return (
    <figure className={`flex h-full flex-col justify-between gap-5 rounded-3xl border border-border bg-white p-5 shadow-warm-lg sm:p-6 ${className}`} data-testid="murph-sample-notes" data-region={format.region}>
      <div>
        <figcaption className={term}>{label}</figcaption>
        <p className="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold text-text-secondary">
          <span className="rounded-full bg-mist px-2 py-0.5 text-text-primary">{HANDOVER_URGENCY_WORDS.today}</span>
          {HANDOVER_KIND_WORDS.call_back}
        </p>
        <p className="mt-2 font-display text-xl font-bold leading-snug text-text-primary" data-testid="murph-sample-action">{action}</p>
      </div>
      <dl className="space-y-4 text-[15px] leading-relaxed">
        <div>
          <dt className={term}>Who</dt>
          <dd className="mt-0.5 text-text-primary">{example.customerName} · <span className="figure">{SAMPLE_PHONE[format.region] ?? SAMPLE_PHONE.US}</span></dd>
        </div>
        <div>
          <dt className={term}>What they want</dt>
          <dd className="mt-0.5 text-text-primary">A price for {example.serviceName.toLowerCase()}, and a call about {SAMPLE_ABOUT}.</dd>
        </div>
        <div>
          <dt className={term}>What {ASSISTANT_NAME} already did</dt>
          <dd className="mt-0.5 text-text-primary">
            <ul className="list-disc space-y-0.5 pl-5" data-testid="murph-sample-did">{did.map((line) => <li key={line}>{line}</li>)}</ul>
          </dd>
        </div>
      </dl>
      <div>
        <p className="rounded-xl bg-mint px-4 py-3 text-sm text-text-primary"><span className="font-semibold">She told them:</span> {promise}</p>
        {/* the email's own way in: a picture of its button (nothing here is pressed) */}
        <p className="mt-4" aria-hidden="true"><span className="inline-flex min-h-[44px] items-center rounded-xl bg-primary px-5 text-sm font-semibold text-white">Open the call</span></p>
      </div>
    </figure>
  )
}
