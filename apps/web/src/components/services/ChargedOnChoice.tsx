'use client'

/**
 * T-225 (B1, B2): the business says what a measured price line is charged on.
 *
 * One control, used wherever a business checks a price line: the services page, "Check your
 * prices" in setup, and the review after its prices were compiled from its own description.
 *
 * Two choices: the whole of what is measured, or that less what the business takes off. The words
 * of the two choices are DATA on the line (`chargedOnChoice`: a template's, or the AI draft's, in
 * the trade's own words). A line without them gets the general words and a short box for what is
 * taken off, in the business's own words. Nothing here knows a trade.
 *
 * A line with no setting shows NEITHER choice made, and says so: saving the page without touching
 * this changes nothing, and the line is measured as it always was.
 */
import { useId } from 'react'
import { CHARGED_ON_COPY, CHARGED_ON_LESS_MAX, chargedOnChoiceOf, cleanTakenOff, isMeasuredLine, pickChargedOn, type ChargedOn, type WorkStepConfig } from '@qolumns/shared'

interface ChargedOnChoiceProps {
  step: Pick<WorkStepConfig, 'quantitySource' | 'chargedOn' | 'chargedOnChoice'>
  /** The setting to keep on the line; `undefined` takes it off */
  onChange: (chargedOn: ChargedOn | undefined) => void
  /** The line's name: read out with the question, and shown with it when `showName` */
  lineName?: string
  showName?: boolean
  /** The quiet line shown while nothing is chosen (the default is the one for an existing service) */
  unsetNote?: string
}

const OPTION = 'flex min-h-11 cursor-pointer items-center gap-2 text-sm text-text-primary sm:min-h-9'
const RADIO = 'h-4 w-4 shrink-0 accent-[var(--color-primary)]'

export function ChargedOnChoice({ step, onChange, lineName, showName = false, unsetNote = CHARGED_ON_COPY.unset }: ChargedOnChoiceProps) {
  const id = useId()
  if (!isMeasuredLine(step)) return null

  const basis: 'whole' | 'less' | null = step.chargedOn?.basis === 'whole' ? 'whole' : step.chargedOn?.basis === 'less' ? 'less' : null
  const typed = basis === 'less' ? step.chargedOn?.less ?? '' : ''
  // the line's own words are used while they say what is stored; other words of the business's own get the general ones
  const own = chargedOnChoiceOf(step)
  const words = own && (basis !== 'less' || cleanTakenOff(typed) === own.takenOff) ? own : null
  const named = cleanTakenOff(typed) !== ''

  return (
    <fieldset className="min-w-0" aria-describedby={`${id}-explain`} data-testid="charged-on" data-basis={basis ?? 'unset'}>
      <legend className="text-sm font-medium text-text-secondary">
        {lineName && <span className={showName ? 'text-text-primary' : 'sr-only'}>{lineName}: </span>}
        {CHARGED_ON_COPY.legend}
      </legend>
      <p id={`${id}-explain`} className="text-xs text-text-muted">
        {CHARGED_ON_COPY.explain}
      </p>

      <div className="mt-1">
        <label className={OPTION}>
          <input type="radio" name={`${id}-basis`} className={RADIO} checked={basis === 'whole'} onChange={() => onChange(pickChargedOn(step, 'whole'))} data-testid="charged-on-whole" />
          <span>{words ? words.whole : CHARGED_ON_COPY.whole}</span>
        </label>
        <label className={OPTION}>
          <input
            type="radio"
            name={`${id}-basis`}
            className={RADIO}
            checked={basis === 'less'}
            // choosing it again keeps what is already named
            onChange={() => onChange(basis === 'less' ? step.chargedOn : pickChargedOn(step, 'less'))}
            data-testid="charged-on-less"
          />
          <span>{words ? words.less : CHARGED_ON_COPY.less}</span>
        </label>

        {basis === 'less' && !words && (
          <div className="ml-6 mt-1 max-w-sm">
            <label htmlFor={`${id}-taken-off`} className="mb-1 block text-xs text-text-secondary">
              {CHARGED_ON_COPY.takenOffLabel}
            </label>
            <input
              id={`${id}-taken-off`}
              type="text"
              value={typed}
              maxLength={CHARGED_ON_LESS_MAX}
              onChange={(e) => onChange(pickChargedOn(step, 'less', e.target.value))}
              onBlur={() => typed !== cleanTakenOff(typed) && onChange(pickChargedOn(step, 'less', cleanTakenOff(typed)))}
              placeholder={CHARGED_ON_COPY.takenOffPlaceholder}
              aria-describedby={named ? undefined : `${id}-unnamed`}
              className="w-full rounded-lg border border-field bg-white px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2"
              data-testid="charged-on-taken-off"
            />
            {!named && (
              <p id={`${id}-unnamed`} className="mt-1 text-xs text-text-muted" data-testid="charged-on-unnamed">
                {CHARGED_ON_COPY.lessUnnamed}
              </p>
            )}
          </div>
        )}
      </div>

      {basis === null ? (
        <p className="mt-1 text-xs text-text-muted" data-testid="charged-on-unset">
          {unsetNote}
        </p>
      ) : (
        <button type="button" onClick={() => onChange(undefined)} className="mt-1 inline-flex min-h-6 items-center text-xs text-text-secondary underline underline-offset-2 hover:text-text-primary" data-testid="charged-on-clear">
          {CHARGED_ON_COPY.clear}
        </button>
      )}
    </fieldset>
  )
}
