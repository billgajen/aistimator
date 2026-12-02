'use client'

/**
 * T-222: the review a business reads before it accepts compiled prices. One component, used by
 * setup's pricing step and by "Describe your pricing" on a service, so the two can never differ.
 *
 * Everything here is rendered by code from the compiled configuration, never by the AI (AD-024):
 *   - what the pricing will do, in words (lib/pricing-describe);
 *   - what CANNOT work as it is (a line pointing at a question that is not there): said in red,
 *     and the result cannot be accepted until the description is changed;
 *   - every question that changes no price, with the two ways to decide it: "Keep as information
 *     only", or a price for each option;
 *   - the questions customers must answer, and the "at least one of these";
 *   - two worked examples, a small job and a typical job, each priced by the real engine
 *     (`/api/services/preview-price`), with the answers used and the total. If both come out at the
 *     minimum charge, it says so;
 *   - a service with no price line at all: it will be saved as "Not priced", unless the business
 *     ticks that it is one flat price;
 *   - T-225 (B2): for each line measured from the customer's photos, what it is charged on (the
 *     whole of it, or less what the business takes off). Asked, never required: a line left
 *     without a choice is measured as it is described, and the review says so.
 */
import { useEffect, useMemo, useState } from 'react'
import { couldBeFlatPrice, isMeasuredLine, markInfoOnly, priceByOption, recheckCompile, setChargedOn, type ChargedOn, type CompileResult, type MatchProblem, type SuggestedField, type WorkStepConfig } from '@qolumns/shared'
import { apiFetch } from '@/lib/api-fetch'
import { servicePayload } from '@/lib/onboarding-service'
import { describePricingRules } from '@/lib/pricing-describe'
import type { PreviewPrice } from '@/lib/pricing-preview'
import { examplesWarning, pickExamples, type WorkedExample } from '@/lib/worked-examples'
import { LeftOutNote } from '@/components/services/LeftOutNote'
import { PricingFlagsNote } from '@/components/services/PricingFlagsNote'
import { ChargedOnChoice } from '@/components/services/ChargedOnChoice'

interface CompileReviewProps {
  result: CompileResult
  serviceName: string
  serviceDescription: string
  currencySymbol: string
  /** The business's other services, by name (for the overlap note after a change made here) */
  otherServiceNames?: string[]
  /** The result after the business decided something here */
  onChange: (next: CompileResult) => void
  /** What the business is told to do with what is unclear ("…and try again") */
  rephraseHint: string
}

export type Decide = Extract<MatchProblem, { kind: 'decide' }>

export function CompileReview({ result, serviceName, serviceDescription, currencySymbol, otherServiceNames, onChange, rephraseHint }: CompileReviewProps) {
  const money = (amount: number) => `${amount < 0 ? '-' : ''}${currencySymbol}${Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const config = result.updatedConfig
  const sections = describePricingRules(
    { baseFee: config.pricing.baseFee, minimumCharge: config.pricing.minimumCharge, workSteps: config.pricing.workSteps, addons: result.addons, multipliers: result.multipliers, suggestedFields: config.suggestedFields, expectedSignals: config.expectedSignals },
    currencySymbol
  )
  const errors = result.problems.filter((p): p is Extract<MatchProblem, { kind: 'error' }> => p.kind === 'error')
  const undecided = result.problems.filter((p): p is Decide => p.kind === 'decide')
  const labelOf = (fieldId: string) => config.suggestedFields.find((f) => f.fieldId === fieldId)?.label || fieldId
  const recheck = (next: CompileResult) => onChange(recheckCompile(next, { serviceName, otherServiceNames }))

  const keepAsInformation = (fieldId: string) => recheck({ ...result, updatedConfig: { ...config, suggestedFields: markInfoOnly(config.suggestedFields, fieldId) } })
  const priceOptions = (field: SuggestedField, prices: Record<string, number>) => {
    const lines = priceByOption(field, prices, config.pricing.workSteps.map((s) => s.id)) as WorkStepConfig[]
    if (lines.length === 0) return
    recheck({ ...result, updatedConfig: { ...config, pricing: { ...config.pricing, workSteps: [...config.pricing.workSteps, ...lines] } } })
  }
  const setFlat = (flatPriceConfirmed: boolean) => recheck({ ...result, flatPriceConfirmed })
  // T-225 (B2): no price and no question changes with it, so nothing is checked again
  const measuredLines = config.pricing.workSteps.filter((step) => isMeasuredLine(step))
  const setCharged = (stepId: string, chargedOn: ChargedOn | undefined) => onChange({ ...result, updatedConfig: { ...config, pricing: { ...config.pricing, workSteps: setChargedOn(config.pricing.workSteps, stepId, chargedOn) } } })

  // ---- two worked examples, priced by the worker's own pipeline ----
  const examplesKey = useMemo(
    // what a measured line is charged on changes no example (an example's sizes are typed, not measured)
    () => JSON.stringify([config.pricing.workSteps.map(({ chargedOn: _on, chargedOnChoice: _words, ...step }) => step), config.pricing.baseFee, config.pricing.minimumCharge, config.suggestedFields, result.addons, result.multipliers]),
    [config.pricing.workSteps, config.pricing.baseFee, config.pricing.minimumCharge, config.suggestedFields, result.addons, result.multipliers]
  )
  const [examples, setExamples] = useState<{ key: string; state: 'working' | 'ready' | 'unavailable'; list: WorkedExample[] }>({ key: '', state: 'working', list: [] })
  const canExample = errors.length === 0 && config.pricing.workSteps.length > 0
  useEffect(() => {
    if (!canExample) return
    let cancelled = false
    setExamples({ key: examplesKey, state: 'working', list: [] })
    void (async () => {
      const service = servicePayload({ name: serviceName, description: serviceDescription, draft: config, addons: result.addons, multipliers: result.multipliers })
      // the small job, and the typical job at the smallest size that passes the minimum charge (lib/worked-examples)
      const list = await pickExamples({ workSteps: config.pricing.workSteps, fields: config.suggestedFields, multipliers: result.multipliers }, async (values) => {
        const answer = await apiFetch<{ price: PreviewPrice }>('/api/services/preview-price', { method: 'POST', json: { service, values }, timeoutMs: 25_000 })
        return answer.ok && answer.data?.price ? answer.data.price : null
      })
      if (cancelled) return
      setExamples({ key: examplesKey, state: list ? 'ready' : 'unavailable', list: list ?? [] })
    })()
    return () => {
      cancelled = true
    }
    // the examples follow the compiled prices: `examplesKey` is everything they are made from
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examplesKey, canExample])
  const warning = examples.state === 'ready' && examples.key === examplesKey ? examplesWarning(examples.list, money) : null

  return (
    <div className="space-y-4" data-testid="compile-review">
      <div className="rounded-xl border border-border bg-surface p-4">
        <h3 className="mb-3 text-sm font-bold text-text-primary">Here&apos;s what your pricing will do:</h3>
        {sections.length === 0 ? (
          <p className="text-sm text-text-muted">Nothing could be made from that description. Try adding specific amounts and rates.</p>
        ) : (
          <div className="space-y-3">
            {sections.map((section) => (
              <div key={section.title}>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">{section.title}</p>
                <ul className="space-y-1">
                  {section.lines.map((line, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm text-text-primary">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-secondary" />
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* item 11: no price line at all */}
      {!result.priced && (
        <div className="rounded-lg border border-tertiary-line bg-background p-4" role="note" data-testid="review-not-priced">
          <h4 className="text-sm font-bold text-tertiary">There is no price here yet</h4>
          <p className="mt-1 text-sm text-text-primary">
            A minimum charge or a base fee alone is not a price: every customer would be quoted the same figure whatever they asked for. If you carry on, this service is saved as
            &quot;Not priced&quot;: customers will not see it, and no price is sent for it, until you set its prices.
          </p>
          {couldBeFlatPrice({ baseFee: config.pricing.baseFee, minimumCharge: config.pricing.minimumCharge, workSteps: config.pricing.workSteps }) && (
            <label className="mt-3 flex items-start gap-2 text-sm text-text-primary">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={result.flatPriceConfirmed === true} onChange={(e) => setFlat(e.target.checked)} data-testid="review-flat-price" />
              <span>This is one flat price for every job. Charge {money(Math.max(config.pricing.baseFee, config.pricing.minimumCharge))} whatever the customer asks for.</span>
            </label>
          )}
        </div>
      )}
      {result.priced && result.flatPriceConfirmed === true && (
        <label className="flex items-start gap-2 rounded-lg border border-border bg-background p-4 text-sm text-text-primary">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked onChange={(e) => setFlat(e.target.checked)} data-testid="review-flat-price" />
          <span>This is one flat price for every job.</span>
        </label>
      )}

      {/* T-225 (B2): what each measured line is charged on. Asked here; never stops the review. */}
      {measuredLines.length > 0 && (
        <div className="space-y-4 rounded-lg border border-border bg-background p-4" data-testid="review-charged-on">
          {measuredLines.map((step) => (
            <ChargedOnChoice
              key={step.id}
              step={step}
              lineName={step.name}
              showName
              unsetNote="Not chosen. You can carry on: the size is then measured as this line is described, and you can choose later on the service's page."
              onChange={(chargedOn) => setCharged(step.id, chargedOn)}
            />
          ))}
        </div>
      )}

      {/* item 14: what cannot work */}
      {errors.length > 0 && (
        <div className="rounded-lg border border-danger-line bg-danger-light p-4" role="alert" data-testid="review-errors">
          <h4 className="mb-2 text-sm font-bold text-danger">{errors.length === 1 ? 'One price line cannot work as it is' : `${errors.length} price lines cannot work as they are`}</h4>
          <ul className="space-y-1.5 text-sm text-danger">
            {errors.map((problem, i) => (
              <li key={`${problem.stepId}-${i}`}>{problem.message}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-danger">{rephraseHint}</p>
        </div>
      )}

      {/* item 15: a question that changes no price is decided here */}
      {undecided.map((problem) => (
        <DecideQuestion
          key={problem.fieldId}
          problem={problem}
          field={config.suggestedFields.find((f) => f.fieldId === problem.fieldId)}
          currencySymbol={currencySymbol}
          onInformation={() => keepAsInformation(problem.fieldId)}
          onPrices={priceOptions}
        />
      ))}

      {/* item 17: what customers must answer */}
      {(result.madeRequired.length > 0 || result.menu.length > 0) && (
        <div className="rounded-lg border border-border bg-background p-4 text-sm text-text-primary" data-testid="review-required">
          {result.madeRequired.length > 0 && (
            <p>
              <span className="font-medium">Customers must answer:</span> {result.madeRequired.map((q) => `"${q.label}"`).join(', ')}. A price is worked out from {result.madeRequired.length === 1 ? 'it' : 'them'}.
            </p>
          )}
          {result.menu.length > 0 && (
            <p className={result.madeRequired.length > 0 ? 'mt-2' : ''} data-testid="review-menu">
              <span className="font-medium">Customers must enter a number for at least one of:</span> {result.menu.map((id) => `"${labelOf(id)}"`).join(', ')}.
            </p>
          )}
        </div>
      )}

      {/* item 19: the same name in two places */}
      {result.notes.length > 0 && (
        <div className="rounded-lg border border-tertiary-line bg-background p-4" role="note" data-testid="review-overlap">
          <h4 className="mb-2 text-sm font-bold text-tertiary">Also one of your services</h4>
          <ul className="space-y-1.5 text-sm text-text-primary">
            {result.notes.map((note) => (
              <li key={note.stepId}>{note.message}</li>
            ))}
          </ul>
        </div>
      )}

      <LeftOutNote leftOut={result.leftOut} />
      {/* T-204: a line whose words say it depends on something while nothing decides it (a question that changes no price is decided above) */}
      <PricingFlagsNote flags={result.flags.filter((flag) => flag.kind === 'line_unlinked')} testId="compile-flags" title="Worth a look" hint={rephraseHint} />

      {/* item 18: two worked examples from the real engine */}
      {canExample && (
        <div className="rounded-xl border border-border bg-surface p-4" data-testid="review-examples" data-state={examples.key === examplesKey ? examples.state : 'working'}>
          <h3 className="text-sm font-bold text-text-primary">Two examples, priced with these rules</h3>
          {(examples.key !== examplesKey || examples.state === 'working') && <p className="mt-2 text-sm text-text-muted" aria-live="polite">Working out two examples…</p>}
          {examples.key === examplesKey && examples.state === 'unavailable' && <p className="mt-2 text-sm text-text-muted">The examples are not available right now. You can still carry on, and try your prices on the service&apos;s &quot;Test &amp; Publish&quot; step.</p>}
          {examples.key === examplesKey && examples.state === 'ready' && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {examples.list.map((example) => (
                <div key={example.kind} className="rounded-lg border border-border bg-white p-3" data-testid={`example-${example.kind}`} data-at-minimum={example.atMinimum ? 'true' : 'false'}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">{example.title}</p>
                  {example.answers.length > 0 ? (
                    <ul className="mt-2 space-y-0.5 text-sm text-text-secondary">
                      {example.answers.map((answer) => (
                        <li key={answer.label}>
                          {/* a question already ends with its own mark: "How many windows? 10", not "…?: 10" */}
                          {/[?:]$/.test(answer.label.trim()) ? `${answer.label.trim()} ` : `${answer.label}: `}
                          <span className="font-medium text-text-primary">{answer.value}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-sm text-text-secondary">No answers needed.</p>
                  )}
                  <p className="mt-3 text-sm text-text-secondary">
                    Total{example.price.taxAmount > 0 ? ` (with ${example.price.taxLabel || 'tax'})` : ''}: <span className="figure text-base font-semibold text-text-primary" data-testid={`example-total-${example.kind}`}>{money(example.price.total)}</span>
                  </p>
                  {example.atMinimum && <p className="mt-1 text-xs text-tertiary">This is your minimum charge.</p>}
                </div>
              ))}
            </div>
          )}
          {warning && (
            <p className="mt-3 rounded-lg border border-tertiary-line bg-background p-3 text-sm text-tertiary" role="alert" data-testid="examples-at-minimum">
              {warning}
            </p>
          )}
        </div>
      )}

      {result.ambiguities.length > 0 && (
        <div className="rounded-lg border border-tertiary-line bg-background p-4" data-testid="review-open-questions">
          <h4 className="mb-2 text-sm font-bold text-tertiary">A few things weren&apos;t clear</h4>
          <ul className="list-inside list-disc space-y-1 text-sm text-text-primary">
            {result.ambiguities.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-text-muted">{rephraseHint}</p>
        </div>
      )}
    </div>
  )
}

/** One question that changes no price, and the two ways to decide it */
export function DecideQuestion({ problem, field, currencySymbol, onInformation, onPrices }: { problem: Decide; field: SuggestedField | undefined; currencySymbol: string; onInformation: () => void; onPrices: (field: SuggestedField, prices: Record<string, number>) => void }) {
  const [pricing, setPricing] = useState(false)
  const [prices, setPrices] = useState<Record<string, string>>({})
  const typed: Record<string, number> = {}
  for (const option of problem.options) {
    const n = Number((prices[option] ?? '').replace(/,/g, ''))
    if ((prices[option] ?? '').trim() !== '' && Number.isFinite(n) && n > 0) typed[option] = n
  }
  return (
    <div className="rounded-lg border border-tertiary-line bg-background p-4" role="group" aria-label={problem.label} data-testid="review-decide" data-field={problem.fieldId}>
      <h4 className="text-sm font-bold text-tertiary">&quot;{problem.label}&quot;</h4>
      <p className="mt-1 text-sm text-text-primary">{problem.message}</p>
      {problem.choice && problem.options.length > 0 && <p className="mt-1 text-xs text-text-muted">Options: {problem.options.join(', ')}</p>}
      {!pricing && (
        <div className="mt-3 flex flex-wrap gap-2">
          {problem.choice && field && problem.options.length > 0 && (
            <button type="button" onClick={() => setPricing(true)} className="inline-flex min-h-11 items-center rounded-lg border border-field bg-white px-4 text-sm font-medium text-text-primary hover:bg-surface" data-testid="decide-price">
              Set a price for each option
            </button>
          )}
          <button type="button" onClick={onInformation} className="inline-flex min-h-11 items-center rounded-lg border border-field bg-white px-4 text-sm font-medium text-text-primary hover:bg-surface" data-testid="decide-info">
            Keep as information only
          </button>
        </div>
      )}
      {pricing && field && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-text-muted">The amount is added when the customer picks that option. Leave an option empty if it adds nothing.</p>
          {problem.options.map((option) => (
            <label key={option} className="flex items-center justify-between gap-3 text-sm text-text-primary">
              <span>{option}</span>
              <span className="flex items-center gap-1">
                <span className="text-text-muted">{currencySymbol}</span>
                <input
                  inputMode="decimal"
                  value={prices[option] ?? ''}
                  onChange={(e) => setPrices((p) => ({ ...p, [option]: e.target.value }))}
                  aria-label={`Price for ${option}`}
                  className="figure w-28 rounded-lg border border-field bg-white px-2 py-2 text-right text-sm focus:outline-none focus:ring-2"
                />
              </span>
            </label>
          ))}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" disabled={Object.keys(typed).length === 0} onClick={() => onPrices(field, typed)} className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50" data-testid="decide-price-apply">
              Add these prices
            </button>
            <button type="button" onClick={() => setPricing(false)} className="inline-flex min-h-11 items-center rounded-lg border border-field bg-white px-4 text-sm font-medium text-text-secondary hover:bg-surface">
              Back
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
