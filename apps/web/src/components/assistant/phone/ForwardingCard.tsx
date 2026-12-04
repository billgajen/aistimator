'use client'

import { useState } from 'react'
import { ASSISTANT_NAME, carriersOf, forwardSteps, planOf, type ForwardKind } from '@qolumns/shared'
import type { PhoneView } from '@/lib/phone/view'
import { card, field } from '../parts'
import { CopyButton } from './bits'

/**
 * T-230: section 3 of the Phone tab: "Send your calls to Murph". The phone companies of the
 * business's country (phone-carriers.ts), and for the one chosen: the code that turns on what the
 * choices above need, with the Murph number already in it, the code that turns it off and the one
 * that checks it, each with Copy. A code not read on the company's own page says so.
 */
const KIND_WORDS: Record<ForwardKind, string> = {
  all: 'Send all calls',
  noAnswer: "Send calls you don't answer",
  busy: "Send calls while you're on another call",
  unreachable: 'Send calls when your phone is off',
  conditional: "Send calls you don't answer, and while you're on another call",
}

function Code({ label, code, testId, confirmed }: { label: string; code: string; testId: string; confirmed: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-border bg-white px-4 py-3" data-testid={testId} data-confirmed={confirmed}>
      {/* on a phone the code has the whole width (never broken mid-number) and Copy sits under it */}
      <div className="min-w-0 basis-full sm:basis-auto">
        <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">{label}</p>
        <p className="figure mt-0.5 break-all text-xl font-bold text-text-primary sm:text-2xl">{code}</p>
        {!confirmed && <p className="mt-0.5 text-xs text-tertiary">Check with your phone company</p>}
      </div>
      <CopyButton text={code} small testId={`${testId}-copy`} />
    </div>
  )
}

export function ForwardingCard({ view }: { view: PhoneView }) {
  const line = view.line!
  const need = planOf(line.rules).forwarding
  const carriers = carriersOf(view.country)
  const [chosen, setChosen] = useState(carriers[0]?.id ?? 'other')
  if (!need) return null
  const carrier = carriers.find((c) => c.id === chosen) ?? carriers[carriers.length - 1]!
  const { steps, missing } = forwardSteps(carrier, need, line.number)
  const allOnly = need === 'all'
  return (
    <section className={card} aria-labelledby="phone-send-title" data-testid="phone-steps">
      <h2 id="phone-send-title" className="font-display text-2xl font-extrabold tracking-tight text-text-primary">Send your calls to {ASSISTANT_NAME}</h2>
      <p className="mt-1 text-sm text-text-secondary">Do this once, on the phone your customers call. Your number stays the same.</p>
      <div className="mt-5 max-w-sm">
        <label htmlFor="phone-carrier" className="text-sm font-semibold text-text-primary">Your phone company</label>
        <select id="phone-carrier" className={`${field} mt-1`} value={carrier.id} onChange={(e) => setChosen(e.target.value)} data-testid="phone-carrier">
          {carriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>

      {missing && <p role="note" className="mt-4 rounded-xl border border-tertiary-line bg-white px-4 py-3 text-sm text-tertiary" data-testid="phone-code-missing">{missing} {carrier.unavailable ? '' : 'Choose different calls above, or use your ' + ASSISTANT_NAME + ' number as your business number.'}</p>}

      {steps.length > 0 && (
        <div className="mt-5 space-y-5" data-testid="phone-code">
          {steps.map((step) => (
            <div key={step.kind} className="space-y-2">
              <p className="text-sm font-semibold text-text-primary">{KIND_WORDS[step.kind]}</p>
              <Code label="To turn it on, dial" code={step.on} testId={`phone-code-on-${step.kind}`} confirmed={step.confirmed} />
              <div className="grid gap-2 sm:grid-cols-2">
                <Code label="To turn it off" code={step.off} testId={`phone-code-off-${step.kind}`} confirmed={step.confirmed} />
                {step.check && <Code label="To check it" code={step.check} testId={`phone-code-check-${step.kind}`} confirmed={step.confirmed} />}
              </div>
            </div>
          ))}
          <p className="text-sm text-text-secondary">Dial the code as you would a phone number and press call. Wait for the message that forwarding is on, then hang up.</p>
        </div>
      )}
      {carrier.elsewhere && <p className="mt-4 text-sm text-text-primary" data-testid="phone-code-elsewhere">{carrier.elsewhere}</p>}
      {carrier.note && <p className="mt-3 text-xs text-text-muted">{carrier.note}</p>}
      <p className="mt-2 text-xs text-text-muted">
        <a href={carrier.source} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Where these come from</a>
      </p>

      <details className="mt-5 text-sm text-text-primary" data-testid="phone-handsets">
        <summary className="cursor-pointer font-semibold">On an iPhone or Android phone instead</summary>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-text-secondary">
          <li>
            iPhone: Settings › Phone (or Apps › Phone) › Call Forwarding, switch it on and enter <span className="figure">{line.display}</span>.{' '}
            {allOnly ? 'This forwards all calls.' : 'An iPhone can only forward all calls, so for your choices use the code above.'} Some companies (Verizon, Google Fi) do not show this setting.
          </li>
          <li>Android: Phone › ⋮ › Settings › Calls (or Supplementary services) › Call forwarding › {allOnly ? 'Always forward' : 'When unanswered, When busy and When unreachable'}, and enter <span className="figure">{line.display}</span>.</li>
          <li>An office or internet phone system: ask whoever looks after it to forward these calls to <span className="figure">{line.display}</span> and to keep the caller&apos;s own number on forwarded calls (&quot;original caller ID&quot;).</li>
        </ul>
      </details>
      <details className="mt-3 text-sm text-text-primary" data-testid="phone-off">
        <summary className="cursor-pointer font-semibold">Turning {ASSISTANT_NAME} off on the phone</summary>
        <p className="mt-2 text-text-secondary">Turn forwarding off and your calls ring only your phone again: dial the &quot;To turn it off&quot; code above, or switch Call Forwarding off in the phone&apos;s settings.</p>
      </details>
    </section>
  )
}
