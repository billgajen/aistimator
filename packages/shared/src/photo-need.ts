/**
 * T-223 (B1): does this service NEED a photo? One answer, for setup's drafts, the service editor,
 * the routes that save a service and the templates.
 *
 * Photos are OPTIONAL unless a price needs one. A service needs a photo only when a price
 * line's quantity can come from nowhere but a measurement of the photos: the line multiplies
 * by something the photos measure, and no question asks the customer for that same quantity.
 * A measured quantity that the customer can also type in ("… if you know it") does not need a
 * photo: with no photo and no answer the customer is simply asked for it.
 *
 * So:
 *   - `photoNeed`        which price lines can only be measured from photos (none = optional);
 *   - `decideMinPhotos`  how many photos a draft asks for: the model proposes, this decides;
 *   - `photoChoiceProblem` why "Photos: Optional" cannot be saved as things are, in one sentence;
 *   - `questionForMeasured` the question that puts it right, ready to add.
 *
 * Pure. No trade, service name or price is known here.
 */
import { extractFormulaIdentifiers } from './formula'
import { photosRequired } from './photos-required'
import type { MatchField, MatchSignal, MatchStep } from './pricing-match'

export interface PhotoNeedConfig {
  workSteps?: readonly MatchStep[] | null
  fields?: readonly MatchField[] | null
  expectedSignals?: readonly MatchSignal[] | null
}

export interface PhotoOnlyQuantity {
  /** The price line that multiplies by it */
  stepId: string
  stepName: string
  /** What the photos measure for it */
  signalKey: string
}

export interface PhotoNeed {
  /** True when at least one price line can only be priced from a photo */
  needed: boolean
  quantities: PhotoOnlyQuantity[]
}

/** The lines whose price depends on a quantity (a fixed price is charged whatever the size) */
const multiplies = (step: MatchStep): boolean => step.costType === 'per_unit' || step.costType === 'per_hour'

/** Every key a customer can answer with a number: the question's own id, and the fact it supplies */
function askedNumbers(fields: readonly MatchField[]): Set<string> {
  const asked = new Set<string>()
  for (const field of fields) {
    if (!field?.fieldId || field.type !== 'number') continue
    asked.add(field.fieldId)
    if (field.mapsToSignal) asked.add(field.mapsToSignal)
  }
  return asked
}

export function photoNeed(config: PhotoNeedConfig): PhotoNeed {
  const steps = config.workSteps ?? []
  const asked = askedNumbers(config.fields ?? [])
  // what the photos are asked to read for this service: a measured quantity, or a declared fact
  const fromPhotos = new Set<string>((config.expectedSignals ?? []).map((signal) => signal?.signalKey).filter((key): key is string => Boolean(key)))
  for (const step of steps) if (step.quantitySource?.type === 'ai_signal' && step.quantitySource.signalKey) fromPhotos.add(step.quantitySource.signalKey)

  const quantities: PhotoOnlyQuantity[] = []
  const seen = new Set<string>()
  const add = (step: MatchStep, signalKey: string) => {
    const id = `${step.id}:${signalKey}`
    if (seen.has(id)) return
    seen.add(id)
    quantities.push({ stepId: step.id, stepName: step.name, signalKey })
  }
  for (const step of steps) {
    if (!multiplies(step)) continue
    const source = step.quantitySource
    if (source?.type === 'ai_signal' && source.signalKey) {
      if (!asked.has(source.signalKey)) add(step, source.signalKey)
    } else if (source?.type === 'derived' && source.formula) {
      // a sum is only as answerable as the things it reads
      for (const name of extractFormulaIdentifiers(source.formula) ?? []) if (fromPhotos.has(name) && !asked.has(name)) add(step, name)
    }
  }
  return { needed: quantities.length > 0, quantities }
}

/**
 * How many photos a NEW draft asks for. The model proposes a number; this decides:
 *   - no price needs a photo: 0 (photos are optional), whatever was proposed;
 *   - a price needs one: the proposed number, and never fewer than 1.
 * A number the business (or an earlier step) already chose is kept, raised to 1 only when a price
 * now needs a photo. Nothing here ever lowers a business's own choice.
 */
export function decideMinPhotos(input: PhotoNeedConfig & { proposed?: unknown; chosen?: unknown }): number {
  const needed = photoNeed(input).needed
  const hasChoice = typeof input.chosen === 'number' && Number.isFinite(input.chosen)
  if (hasChoice) return needed ? Math.max(1, photosRequired(input.chosen)) : photosRequired(input.chosen)
  return needed ? Math.max(1, photosRequired(input.proposed, 1)) : 0
}

/** The words of the editor's one choice */
export const PHOTOS_OPTIONAL_LABEL = 'Optional'
export const PHOTOS_REQUIRED_LABEL = 'Required'

/** What a customer and the business read where photo findings would be, on a request sent with no photos */
export const PRICED_FROM_ANSWERS = "Priced from the customer's answers"
export const PRICED_FROM_YOUR_ANSWERS = 'Priced from your answers'

/**
 * Why "Photos: Optional" cannot be saved for this configuration, in one sentence for the
 * business; null when it can (photos are required, or no price needs one).
 */
export function photoChoiceProblem(config: PhotoNeedConfig & { minPhotos: number }): string | null {
  if (config.minPhotos > 0) return null
  const need = photoNeed(config)
  const first = need.quantities[0]
  if (!first) return null
  const more = need.quantities.length > 1 ? ` (and ${need.quantities.length - 1} more)` : ''
  return `"${first.stepName}"${more} is priced from a measurement of the customer's photos, and no question asks for it. Add a question for it, or make photos required.`
}

export interface MeasuredQuestion {
  fieldId: string
  label: string
  type: 'number'
  required: false
  criticalForPricing: false
  mapsToSignal: string
}

/**
 * The question that lets a customer give a measured quantity themselves, so the service can be
 * priced with no photo. Its id is the measured quantity's own key, so the customer's number is
 * used in place of the measurement. It is optional on the form: with no photo and no answer the
 * customer is asked for it before a price is given.
 */
export function questionForMeasured(quantity: PhotoOnlyQuantity, unitLabel?: string | null): MeasuredQuestion {
  const unit = (unitLabel ?? '').trim()
  return {
    fieldId: quantity.signalKey,
    label: unit ? `${quantity.stepName}: how many ${unit}? (if you know it)` : `${quantity.stepName}: how much? (if you know it)`,
    type: 'number',
    required: false,
    criticalForPricing: false,
    mapsToSignal: quantity.signalKey,
  }
}

/** The parts of a draft the photo rule reads */
export interface DraftForPhotos {
  media: { minPhotos: number }
  pricing: { workSteps?: readonly MatchStep[] | null }
  suggestedFields?: readonly MatchField[] | null
  expectedSignals?: readonly MatchSignal[] | null
}

/**
 * A draft with its number of photos DECIDED (B5: the model proposes, this decides). `chosen` is
 * the number the business already had for this service, when the draft changes an existing one.
 */
export function settleDraftPhotos<D extends DraftForPhotos>(draft: D, chosen?: unknown): D {
  const minPhotos = decideMinPhotos({
    proposed: draft.media.minPhotos,
    chosen,
    workSteps: draft.pricing.workSteps,
    fields: draft.suggestedFields,
    expectedSignals: draft.expectedSignals,
  })
  return minPhotos === draft.media.minPhotos ? draft : { ...draft, media: { ...draft.media, minPhotos } }
}
