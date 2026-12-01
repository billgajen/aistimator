'use client'

/**
 * Plain-language pricing composer (T-104, AD-021/AD-024).
 *
 * The business describes how they charge in plain English (or pastes a price
 * list). The AI compiles it into deterministic pricing config; the review the
 * business approves is rendered by code from the compiled config — never by AI.
 *
 * T-222: the compile is a background job. This component starts it, shows its steps, and picks it
 * up again after a reload (`slot`). A failure is one plain sentence with "Try again"; the words
 * the business typed stay in the box. The review is the shared one (CompileReview): what cannot
 * work, what must be decided, what customers must answer, and two worked examples. And the words
 * themselves are handed on with the result, to be kept with the service ("What you told us").
 */

import { useEffect, useState } from 'react'
import { SETUP_JOB_STEPS, reviewBlocker, type CompileResult, type PricingSource, type ServiceDraftConfig } from '@qolumns/shared'
import { describePricingRules, type DescribablePricing } from '@/lib/pricing-describe'
import { useSetupJob } from '@/lib/use-setup-job'
import { CompileReview } from '@/components/services/CompileReview'

export type { CompileResult } from '@qolumns/shared'

/**
 * T-204: what is shown while the compile runs, and when each step is due (seconds). Kept for the
 * code that reads them; since T-222 the steps on screen come from the job (SETUP_JOB_STEPS), which
 * are the same three sentences.
 */
export const COMPILE_STEPS: ReadonlyArray<{ after: number; label: string }> = [
  { after: 0, label: 'Reading your prices…' },
  { after: 9, label: 'Making questions…' },
  { after: 22, label: 'Checking…' },
]

/** The step to show after `seconds` of compiling */
export function compileStepAt(seconds: number): number {
  let index = 0
  COMPILE_STEPS.forEach((step, i) => {
    if (seconds >= step.after) index = i
  })
  return index
}

interface PricingComposerProps {
  serviceName: string
  serviceDescription: string
  /** Current pricing state — sent as compile context so edits preserve it */
  current: DescribablePricing & { currentConfig?: Partial<ServiceDraftConfig> }
  currencySymbol?: string
  /** `told` is what the business typed, to be kept with the service */
  onApply: (result: CompileResult, told: PricingSource) => void
  /** T-207: something small beside the heading (the service editor's guide link) */
  aside?: React.ReactNode
  /** T-222: where this composer is on its page, so a reload picks its job up again */
  slot?: string
  /** T-222: the business's other services (and the drafts beside this one), by name, for the overlap note */
  otherServiceNames?: string[]
  /** T-222: what the business told us before, to start from ("What you told us" → "Run it again") */
  startWith?: string
}

/** The example in the box, in the business's own currency (T-201: it was typed in pounds for everyone) */
const placeholder = (c: string) => `Describe how you charge, in your own words — or paste your price list. For example:

"${c}120 call-out fee which covers the first hour. ${c}12 per square metre for walls, ${c}15 for ceilings. Add 20% if ceilings are above 2.6m. Rush jobs within 48 hours are an extra ${c}75. Minimum job ${c}150."`

const REPHRASE = 'Say it in your description and compile again.'

export function PricingComposer({
  serviceName,
  serviceDescription,
  current,
  currencySymbol = '$',
  onApply,
  aside,
  slot,
  otherServiceNames,
  startWith,
}: PricingComposerProps) {
  const [description, setDescription] = useState(startWith ?? '')
  const [result, setResult] = useState<CompileResult | null>(null)
  const [jobId, setJobId] = useState<string | null>(null)
  /** The words the result on screen was made from (the box may have been edited since) */
  const [compiledFrom, setCompiledFrom] = useState('')
  const job = useSetupJob('compile', {
    slot,
    // after a reload: the result of the job that was running, or its plain failure
    onResumed: (outcome) => {
      if (!outcome.ok) return
      setResult(outcome.result)
      setJobId(outcome.jobId)
    },
  })
  const compiling = job.state.working
  const steps = SETUP_JOB_STEPS.compile
  const step = Math.max(0, steps.indexOf(job.state.step ?? steps[0]!))

  // "What you told us" → "Run it again" puts the words in the box
  useEffect(() => {
    if (startWith !== undefined) setDescription(startWith)
  }, [startWith])

  const handleCompile = async () => {
    if (!description.trim() || compiling) return
    setResult(null)
    const typed = description
    const outcome = await job.run('/api/services/ai-draft/compile', {
      description: typed,
      serviceName,
      serviceDescription,
      currentConfig: current.currentConfig,
      currentAddons: current.addons,
      currentMultipliers: current.multipliers,
      otherServiceNames,
    })
    if (!outcome.ok) return // the plain sentence is in job.state.error; the words stay in the box
    setCompiledFrom(typed)
    setResult(outcome.result)
    setJobId(outcome.jobId)
  }

  const handleApply = () => {
    if (!result || reviewBlocker(result)) return
    onApply(result, { kind: 'typed', text: compiledFrom || description, at: new Date().toISOString(), compiled: true })
    job.done(jobId)
    setResult(null)
    setJobId(null)
    setDescription('')
  }

  const handleDiscard = () => {
    job.done(jobId)
    setResult(null)
    setJobId(null)
  }

  // Existing rules rendered in plain English (round-trip: business always reads
  // their pricing in language, never in config fields)
  const currentSections = describePricingRules(current, currencySymbol)
  const blocker = result ? reviewBlocker(result) : null

  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="mb-3">
        {/* T-207: the service editor puts its guide beside this heading */}
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <h3 className="font-display text-base font-bold text-text-primary">
            Describe your pricing
          </h3>
          {aside}
        </div>
        <p className="text-sm text-text-secondary">
          Write it the way you&apos;d explain it to a customer — we&apos;ll turn it into pricing
          rules you can review below. No forms, no formulas.
        </p>
      </div>

      {!result && currentSections.length > 0 && (
        <details className="mb-3 rounded-lg border border-border bg-background p-3">
          <summary className="cursor-pointer text-sm font-medium text-text-secondary">
            Your current pricing in plain English
          </summary>
          <div className="mt-3 space-y-3">
            {currentSections.map((section) => (
              <div key={section.title}>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">
                  {section.title}
                </p>
                <ul className="space-y-1">
                  {section.lines.map((line, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm text-text-primary">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-text-muted">
            Describe changes below (e.g. &quot;raise the base fee to {currencySymbol}150&quot;) — anything you
            don&apos;t mention stays as it is.
          </p>
        </details>
      )}

      <textarea
        value={description}
        onChange={(e) => {
          setDescription(e.target.value)
          if (job.state.error) job.clear()
        }}
        placeholder={placeholder(currencySymbol)}
        rows={6}
        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2"
        disabled={compiling}
        data-testid="pricing-description"
      />

      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={handleCompile}
          disabled={!description.trim() || compiling}
          className="inline-flex items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          data-testid="compile-pricing"
        >
          {compiling ? 'Compiling…' : job.state.error ? 'Try again' : 'Compile Pricing'}
        </button>
      </div>

      {compiling && (
        <ol className="mt-3 space-y-1.5" aria-live="polite" data-testid="compile-steps">
          {steps.map((label, index) => (
            <li
              key={label}
              data-state={index < step ? 'done' : index === step ? 'now' : 'next'}
              className={`flex items-center gap-2 text-sm ${index === step ? 'font-semibold text-text-primary' : index < step ? 'text-secondary' : 'text-text-muted'}`}
            >
              <span
                aria-hidden="true"
                className={`inline-block h-2 w-2 shrink-0 rounded-full ${index < step ? 'bg-secondary' : index === step ? 'bg-primary' : 'border border-field'}`}
              />
              {label}
            </li>
          ))}
          <li className="pt-1 text-xs text-text-muted">This usually takes less than half a minute. You can leave this page: it carries on, and is here when you come back.</li>
        </ol>
      )}

      {job.state.error && !compiling && (
        <div className="mt-3 rounded-lg border border-danger-line bg-danger-light p-3 text-sm text-danger" role="alert" data-testid="compile-error">
          {job.state.error}
        </div>
      )}

      {result && (
        <div className="mt-4 space-y-4">
          <CompileReview
            result={result}
            serviceName={serviceName}
            serviceDescription={serviceDescription}
            currencySymbol={currencySymbol}
            otherServiceNames={otherServiceNames}
            onChange={setResult}
            rephraseHint={REPHRASE}
          />

          {blocker && (
            <p className="text-sm text-tertiary" role="status" data-testid="review-blocker">
              {blocker}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleApply}
              disabled={Boolean(blocker)}
              className="inline-flex items-center rounded-lg bg-secondary px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              data-testid="apply-pricing"
            >
              Apply This Pricing
            </button>
            <button
              type="button"
              onClick={handleDiscard}
              className="inline-flex items-center rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-secondary hover:bg-background"
            >
              Discard
            </button>
            <span className="text-xs text-text-muted">
              You can fine-tune everything in the editors below after applying.
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
