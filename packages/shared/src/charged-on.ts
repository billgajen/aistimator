/**
 * T-225 (B1): what a measured price line is charged on.
 *
 * A line whose quantity is measured from the customer's photos (a wall's area, say) is charged
 * either on the WHOLE of what is measured or on it LESS what the business takes off (for a wall:
 * windows and doors). Which one is the business's own configuration, on the price line
 * (`WorkStepConfig.chargedOn`), and the measurement measures exactly that. Nothing here knows a
 * trade, a surface or a unit: what is taken off is the business's own words.
 *
 * A line with no setting is measured as it always was (the request to the model is unchanged).
 */
import type { ChargedOn, WorkStepConfig } from './database.types'

/** The longest "what is taken off" kept */
export const CHARGED_ON_LESS_MAX = 80

/** The business's words for what is taken off, made safe to store and to put in a request */
export function cleanTakenOff(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/[<>{}`"]/g, ' ')
    // every control character (\p{Cc}) and run of spaces becomes one space
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, CHARGED_ON_LESS_MAX)
    .trim()
}

/**
 * A stored setting as it may be used: 'whole', or 'less' with words for what is taken off.
 * Anything else (no setting, an unknown basis, 'less' with nothing named) is "no setting".
 */
export function normalizeChargedOn(raw: unknown): ChargedOn | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { basis, less } = raw as { basis?: unknown; less?: unknown }
  if (basis === 'whole') return { basis: 'whole' }
  if (basis === 'less') {
    const words = cleanTakenOff(less)
    return words ? { basis: 'less', less: words } : undefined
  }
  return undefined
}

/** Is this a line whose quantity is measured from the customer's photos? Only such a line has the setting. */
export const isMeasuredLine = (step: Pick<WorkStepConfig, 'quantitySource'>): boolean => step.quantitySource?.type === 'ai_signal' && Boolean(step.quantitySource.signalKey)

/** The setting of a price line, when it is a measured line and has a usable one */
export function chargedOnOf(step: Pick<WorkStepConfig, 'quantitySource' | 'chargedOn'>): ChargedOn | undefined {
  return isMeasuredLine(step) ? normalizeChargedOn(step.chargedOn) : undefined
}

/**
 * The setting in plain words, for the business and for the customer's confirm question:
 * "the whole of it, nothing taken off" / "less windows and doors".
 */
export function chargedOnWords(chargedOn: ChargedOn | undefined): string | null {
  if (!chargedOn) return null
  return chargedOn.basis === 'whole' ? 'the whole of it, with nothing taken off' : `less ${chargedOn.less}`
}

/** A work step as it is saved: the setting kept only on a measured line, and only in its usable form */
export function withCleanChargedOn<T extends Pick<WorkStepConfig, 'quantitySource' | 'chargedOn'>>(step: T): T {
  if (!('chargedOn' in step)) return step
  const clean = chargedOnOf(step)
  const rest = { ...step }
  delete rest.chargedOn
  return clean ? { ...rest, chargedOn: clean } : rest
}

// ---------------------------------------------------------------------------------------------
// T-225 (B2): how the choice is put to the business. The words are DATA on the price line
// (`WorkStepConfig.chargedOnChoice`: a template's, or the AI draft's, in the trade's own words).
// A measured line without them gets the general words below. Nothing here names a trade.
// ---------------------------------------------------------------------------------------------

/** The two options and the words for what is taken off, as the business reads them */
export type ChargedOnChoiceWords = NonNullable<WorkStepConfig['chargedOnChoice']>

/** The question, its one-line explanation and the general options, for a line that carries no words of its own */
export const CHARGED_ON_COPY = {
  legend: 'What do you charge this line on?',
  explain: "The size is measured from the customer's photos.",
  whole: 'The whole of it, with nothing taken off',
  less: 'Less what you take off',
  takenOffLabel: 'What you take off',
  takenOffPlaceholder: 'In your own words',
  /** An existing line the business has not decided: saving the page changes nothing */
  unset: 'Not set: measured as it always has been.',
  /** "Less" chosen with nothing named yet: there is no setting to save */
  lessUnnamed: 'Say what you take off. Until you do, this line is measured as it always has been.',
  clear: 'Clear my choice',
} as const

/** The longest option kept (an option is a short label, not a sentence) */
export const CHARGED_ON_OPTION_MAX = 80

/** A line's own words for the choice, in a usable form: all three, cleaned; else none */
export function normalizeChargedOnChoice(raw: unknown): ChargedOnChoiceWords | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { whole, less, takenOff } = raw as { whole?: unknown; less?: unknown; takenOff?: unknown }
  const words = { whole: cleanTakenOff(whole), less: cleanTakenOff(less), takenOff: cleanTakenOff(takenOff) }
  return words.whole && words.less && words.takenOff ? words : undefined
}

/** The words of the choice for a measured line: its own when it has them, else none (the general words are used) */
export function chargedOnChoiceOf(step: Pick<WorkStepConfig, 'quantitySource' | 'chargedOnChoice'>): ChargedOnChoiceWords | undefined {
  return isMeasuredLine(step) ? normalizeChargedOnChoice(step.chargedOnChoice) : undefined
}

/**
 * What a pick on the screen stores:
 *  - 'whole' → { basis: 'whole' };
 *  - 'less'  → { basis: 'less', less: <what is taken off> }: the words given, else the line's own
 *              (`chargedOnChoice.takenOff`). With nothing named the pick is kept as typed so far
 *              ({ basis: 'less', less: '' }); it is not a setting, and saving drops it;
 *  - null    → no setting (the line is measured as it always was).
 */
export function pickChargedOn(step: Pick<WorkStepConfig, 'quantitySource' | 'chargedOnChoice'>, pick: 'whole' | 'less' | null, takenOff?: string): ChargedOn | undefined {
  if (pick === null) return undefined
  if (pick === 'whole') return { basis: 'whole' }
  // what the business is typing is kept as typed (a space included) up to the limit; it is cleaned
  // when it is saved (`stepsAsSaved`) and whenever it is read (`chargedOnOf`)
  const typed = typeof takenOff === 'string' ? takenOff.slice(0, CHARGED_ON_LESS_MAX) : undefined
  return { basis: 'less', less: typed ?? chargedOnChoiceOf(step)?.takenOff ?? '' }
}

/** A price line with the setting put on it, or taken off it (`undefined`): no key is left behind */
export function withChargedOn<T extends Pick<WorkStepConfig, 'chargedOn'>>(step: T, chargedOn: ChargedOn | undefined): T {
  return chargedOn ? { ...step, chargedOn } : without(step, 'chargedOn')
}

/** A copy of an object with some keys left out */
function without<T extends object>(value: T, ...keys: string[]): T {
  const copy = { ...value } as Record<string, unknown>
  for (const key of keys) delete copy[key]
  return copy as T
}

/** The same for one line of a list, by its id; every other line is the same object as before */
export function setChargedOn<T extends Pick<WorkStepConfig, 'id' | 'chargedOn'>>(steps: readonly T[], stepId: string, chargedOn: ChargedOn | undefined): T[] {
  return steps.map((step) => (step.id === stepId ? withChargedOn(step, chargedOn) : step))
}

/**
 * Price lines as they are SAVED (every save path runs this):
 *  - the setting only on a measured line and only in its usable, cleaned form (`withCleanChargedOn`);
 *  - the words of the choice likewise: cleaned, all three or none, and only on a measured line.
 * A line with neither key comes back as the same object: saving an existing service changes nothing.
 * Anything that is not a price line (a malformed request) is passed through for the route's own checks.
 */
export function stepsAsSaved<T>(steps: readonly T[]): T[]
export function stepsAsSaved<T>(steps: readonly T[] | null | undefined): T[] | null | undefined
export function stepsAsSaved<T>(steps: readonly T[] | null | undefined): T[] | null | undefined {
  if (!Array.isArray(steps)) return steps as null | undefined
  return steps.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw
    let step = withCleanChargedOn(raw as T & Pick<WorkStepConfig, 'quantitySource' | 'chargedOn' | 'chargedOnChoice'>)
    if ('chargedOnChoice' in step) {
      const words = chargedOnChoiceOf(step)
      step = words ? { ...step, chargedOnChoice: words } : without(step, 'chargedOnChoice')
    }
    return step
  })
}

/**
 * A RECOMPILE keeps what the business chose. For each measured line of the new draft, the line it
 * was before is found by its id, else by the quantity it measures (`signalKey`); where the new
 * line says nothing of its own, the earlier setting and the earlier words of the choice are kept.
 * A new line that states a setting keeps its own. A line that is no longer measured gets nothing.
 */
export function carryOverChargedOn<T extends Pick<WorkStepConfig, 'id' | 'quantitySource' | 'chargedOn' | 'chargedOnChoice'>>(previous: readonly Pick<WorkStepConfig, 'id' | 'quantitySource' | 'chargedOn' | 'chargedOnChoice'>[] | undefined, next: readonly T[]): T[] {
  const measuredBefore = (previous ?? []).filter((step) => isMeasuredLine(step))
  if (measuredBefore.length === 0) return [...next]
  return next.map((step) => {
    if (!isMeasuredLine(step)) return step
    const before = measuredBefore.find((p) => p.id === step.id) ?? measuredBefore.find((p) => p.quantitySource!.signalKey === step.quantitySource!.signalKey)
    if (!before) return step
    const chargedOn = chargedOnOf(step) ?? chargedOnOf(before)
    const chargedOnChoice = chargedOnChoiceOf(step) ?? chargedOnChoiceOf(before)
    if (chargedOn === undefined && chargedOnChoice === undefined) return step
    return { ...without(step, 'chargedOn', 'chargedOnChoice'), ...(chargedOn && { chargedOn }), ...(chargedOnChoice && { chargedOnChoice }) }
  })
}
