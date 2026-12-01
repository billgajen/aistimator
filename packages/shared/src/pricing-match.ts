/**
 * T-222: questions and prices must match. Checked in code, the same for every
 * business, when a description is compiled and every time a service is saved.
 *
 * T-204 (`pricing-links.ts`) FLAGGED what was loose and never stopped a save.
 * On 30 Nov 2026 two services were saved that way: one with a "wheel size"
 * choice that no price used, one with four optional counts a customer could
 * skip altogether. Each quote would have been the minimum charge. So here the
 * same shapes are RULES:
 *
 *   14. Every price line's quantity has a source that exists: a question, a
 *       photo measure, or a fixed number. A line pointing at a question the
 *       service does not have is an error (`matchProblems`, kind 'error').
 *   15. Every choice, tick or number question either feeds a price or is
 *       marked "information only" by the business (`infoOnly`). One that does
 *       neither is flagged at review (kind 'decide'): the compile review and
 *       "Test & Publish" do not let the business carry on until it is decided.
 *       It does not by itself stop a service being live: a business's "any
 *       pets?" on a service with real prices is not the fault of 30 Nov, and a
 *       service with NO price is stopped by the working-price rule.
 *   17. A question that drives a price is required, unless the photos can
 *       supply the number (`requireDrivingQuestions`). Where every price of a
 *       service is an optional count ("a menu"), the form requires at least
 *       one of them (`menuQuestions`).
 *   19. A price line named like another service of the same business gets a
 *       note (`overlapNotes`). No word is known here: names are compared.
 *
 * Item 16 (a factor the business mentions that got no price becomes an open
 * question) is `openQuestionsFor`, used by the compile.
 *
 * Pure. No trade, service name or price is known here.
 */
import { extractFormulaIdentifiers } from './formula'
import { hasCondition, hasQuantitySource, optionalNumberQuestions, questionsReadBy, type LinkField, type LinkMultiplier, type LinkStep } from './pricing-links'
import { isPriceStep } from './working-price'

export type MatchField = LinkField

export interface MatchStep extends LinkStep {
  defaultCost?: number | null
  costBand?: { low?: number | null; high?: number | null } | null
}

export interface MatchSignal {
  signalKey: string
  /** T-116: a fact whose value is held inside bounds worked out from another answer (the "driver") */
  envelope?: { driverKey?: string | null } | null
}

export interface MatchConfig {
  workSteps?: readonly MatchStep[] | null
  fields?: readonly MatchField[] | null
  multipliers?: ReadonlyArray<LinkMultiplier & { when?: { subject?: string; fieldId?: string; equals?: unknown; value?: unknown } | null }> | null
  expectedSignals?: readonly MatchSignal[] | null
}

/** The kinds of question whose answer can change a price: a choice, a tick or a number */
const PRICE_QUESTION_TYPES = new Set(['number', 'dropdown', 'radio', 'checkbox', 'boolean', 'select', 'multiselect'])
const CHOICE_TYPES = new Set(['dropdown', 'radio', 'select'])
const isChoice = (field: MatchField) => CHOICE_TYPES.has(field.type ?? '')

export const QUESTION_NO_PRICE_CHOICE = "This question doesn't change the price. Set a price for each option, or keep it as information only."
export const QUESTION_NO_PRICE_OTHER = "This question doesn't change the price. Link it to a price line, or keep it as information only."

export type MatchProblem =
  /** item 14: a line's quantity or condition points at something the service does not have. Never saved. */
  | { kind: 'error'; stepId: string | null; name: string; message: string }
  /** item 15: a question that changes no price and is not marked information only. Decided before saving. */
  | { kind: 'decide'; fieldId: string; label: string; options: string[]; choice: boolean; message: string }

const optionText = (option: string | { value: string; label?: string | null }): string => (typeof option === 'string' ? option : option.label || option.value)
const optionValues = (field: MatchField): string[] => (field.options ?? []).flatMap((o) => (typeof o === 'string' ? [o] : [o.value, o.label ?? o.value]))
const lineName = (step: Pick<MatchStep, 'name'>) => step.name || 'Unnamed item'

/** Everything a line may take a quantity or a condition from: the questions, and what the photos give */
function knownKeys(config: MatchConfig): { questions: Set<string>; all: Set<string> } {
  const questions = new Set<string>()
  const all = new Set<string>()
  for (const field of config.fields ?? []) {
    if (!field?.fieldId) continue
    questions.add(field.fieldId)
    all.add(field.fieldId)
    if (field.mapsToSignal) all.add(field.mapsToSignal)
  }
  for (const signal of config.expectedSignals ?? []) if (signal?.signalKey) all.add(signal.signalKey)
  return { questions, all }
}

/**
 * Items 14 and 15: what stops this configuration being saved. Errors first.
 * An empty list means questions and prices match.
 */
export function matchProblems(config: MatchConfig): MatchProblem[] {
  const steps = config.workSteps ?? []
  const fields = config.fields ?? []
  const { questions, all } = knownKeys(config)
  const fieldById = new Map(fields.map((f) => [f.fieldId, f]))
  const problems: MatchProblem[] = []
  const error = (step: MatchStep | null, message: string) => problems.push({ kind: 'error', stepId: step?.id ?? null, name: step ? lineName(step) : '', message })

  for (const step of steps) {
    const source = step.quantitySource
    const perUnit = step.costType === 'per_unit' || step.costType === 'per_hour'
    if (perUnit && !hasQuantitySource(step)) {
      error(step, `"${lineName(step)}" is priced per unit, but nothing gives it a quantity. Choose the question, the photo measure or the fixed number it is multiplied by.`)
    } else if (source?.type === 'form_field' && source.fieldId && !questions.has(source.fieldId)) {
      error(step, `"${lineName(step)}" takes its quantity from a question this service does not have. Choose its question again.`)
    } else if (source?.type === 'derived' && source.formula) {
      // (a quantity or a condition read from the PHOTOS is not checked against a list: the worker asks
      // the photos for every key a line uses, declared or not, so such a line is not "pointing at nothing")
      const names = extractFormulaIdentifiers(source.formula)
      // a name a sum reads may be a question, a declared fact, or what another line has the photos measure
      const measured = new Set(steps.flatMap((s) => [s.quantitySource?.type === 'ai_signal' ? s.quantitySource.signalKey : undefined, s.triggerSignal]).filter((k): k is string => Boolean(k)))
      const missing = names === null ? null : names.filter((name) => !all.has(name) && !measured.has(name))
      if (names === null) error(step, `"${lineName(step)}" has a quantity sum that cannot be read. Choose its quantity again.`)
      else if (missing && missing.length > 0) error(step, `"${lineName(step)}" works out its quantity from a question this service does not have. Choose its quantity again.`)
    } else if (source?.type === 'constant' && source.value !== undefined && source.value !== null && !(typeof source.value === 'number' && Number.isFinite(source.value) && source.value >= 0)) {
      error(step, `"${lineName(step)}" has a fixed quantity that is not a number. Type the number again.`)
    }

    if (step.when?.fieldId) {
      const field = fieldById.get(step.when.fieldId)
      if (!field) {
        error(step, `"${lineName(step)}" depends on a question this service does not have, so it is never charged. Choose its question again.`)
      } else if (isChoice(field) && (field.options ?? []).length > 0 && (step.when.operator ?? 'equals') === 'equals') {
        const wanted = step.when.equals ?? step.when.value
        if (typeof wanted === 'string' && !optionValues(field).some((o) => o.trim().toLowerCase() === wanted.trim().toLowerCase())) {
          error(step, `"${lineName(step)}" is only charged when "${field.label || field.fieldId}" is "${wanted}", but that is not one of its options, so it is never charged. Choose the option again.`)
        }
      }
    }
  }

  for (const multiplier of config.multipliers ?? []) {
    if (multiplier.when?.subject === 'subtotal' || !multiplier.when?.fieldId) continue
    if (!questions.has(multiplier.when.fieldId)) error(null, 'An adjustment uses a question this service does not have, so it never applies. Choose its question again under "Adjustments".')
  }

  for (const field of unpricedQuestions(config)) {
    const choice = isChoice(field)
    problems.push({ kind: 'decide', fieldId: field.fieldId, label: field.label || field.fieldId, options: choice ? (field.options ?? []).map(optionText) : [], choice, message: choice ? QUESTION_NO_PRICE_CHOICE : QUESTION_NO_PRICE_OTHER })
  }
  return problems
}

/** Item 15: the choice, tick and number questions that feed no price and are not marked information only */
export function unpricedQuestions<F extends MatchField>(config: Omit<MatchConfig, 'fields'> & { fields?: readonly F[] | null }): F[] {
  const steps = config.workSteps ?? []
  const fields = config.fields ?? []
  const read = new Set<string>()
  for (const step of steps) for (const id of questionsReadBy(step, fields)) read.add(id)
  for (const multiplier of config.multipliers ?? []) if (multiplier.when?.fieldId) read.add(multiplier.when.fieldId)
  // a question that sets the bounds a measured quantity is held to (T-116) feeds that quantity's price
  const drivers = new Set((config.expectedSignals ?? []).map((signal) => signal?.envelope?.driverKey).filter((key): key is string => Boolean(key)))
  for (const field of fields) if (drivers.has(field.fieldId) || (field.mapsToSignal && drivers.has(field.mapsToSignal))) read.add(field.fieldId)
  return fields.filter((field) => field?.fieldId && PRICE_QUESTION_TYPES.has(field.type ?? '') && field.infoOnly !== true && !read.has(field.fieldId))
}

/** The first problem as one sentence for a save route's answer, or null */
export function firstMatchProblem(config: MatchConfig): string | null {
  const problem = matchProblems(config)[0]
  if (!problem) return null
  return problem.kind === 'error' ? problem.message : `"${problem.label}": ${problem.message}`
}

// ───────────────────────────── item 17: what must be answered ─────────────────────────────

/** The keys the photos measure */
function measuredKeys(steps: readonly MatchStep[]): Set<string> {
  return new Set(steps.filter((s) => s.quantitySource?.type === 'ai_signal' && s.quantitySource.signalKey).map((s) => s.quantitySource!.signalKey!))
}

/**
 * The questions a customer must answer because a price is worked out from
 * them:
 *   - a number a line multiplies by, or that a line's sum reads;
 *   - a choice (pick one) that decides whether a line or an adjustment applies.
 * Left out, on purpose:
 *   - what the photos can supply: the "if you know it" box of a measured
 *     quantity, and a question that only repeats a fact the service has the
 *     photos read (it maps to one of the service's declared facts: a ceiling's
 *     height, say). When the photos and the customer both leave it out, the
 *     customer is asked, never priced at zero or one (T-127);
 *   - an optional count ("left empty = 0"): see `menuQuestions`;
 *   - a tick: unticked is an answer.
 */
export function drivingQuestions(config: MatchConfig): Set<string> {
  const steps = config.workSteps ?? []
  const fields = config.fields ?? []
  const measured = measuredKeys(steps)
  const fieldById = new Map(fields.map((f) => [f.fieldId, f]))
  const optionalCounts = new Set<string>()
  for (const step of steps) {
    const source = step.quantitySource
    if (source?.type === 'form_field' && source.fieldId && source.missingMeansZero === true) optionalCounts.add(source.fieldId)
  }
  // the facts the service has the photos read
  const facts = new Set((config.expectedSignals ?? []).map((signal) => signal?.signalKey).filter((key): key is string => Boolean(key)))
  const photosCanSupply = (field: MatchField) => measured.has(field.fieldId) || facts.has(field.fieldId) || Boolean(field.mapsToSignal && (measured.has(field.mapsToSignal) || facts.has(field.mapsToSignal)))
  const must = new Set<string>()
  const number = (key: string | undefined | null) => {
    if (!key) return
    const field = fieldById.get(key)
    if (!field || field.type !== 'number') return
    if (photosCanSupply(field)) return
    if (optionalCounts.has(field.fieldId)) return
    must.add(field.fieldId)
  }
  const choice = (key: string | undefined | null) => {
    const field = key ? fieldById.get(key) : undefined
    if (field && isChoice(field) && !photosCanSupply(field)) must.add(field.fieldId)
  }
  for (const step of steps) {
    const source = step.quantitySource
    if (source?.type === 'form_field' && source.missingMeansZero !== true) number(source.fieldId)
    if (source?.type === 'derived' && source.formula) for (const name of extractFormulaIdentifiers(source.formula) ?? []) number(name)
    choice(step.when?.fieldId)
  }
  for (const multiplier of config.multipliers ?? []) {
    if (multiplier.when?.subject === 'subtotal') continue
    choice(multiplier.when?.fieldId)
    number(multiplier.when?.fieldId)
  }
  return must
}

export interface RequiredChange {
  fieldId: string
  label: string
}

/**
 * Item 17, applied: every question that drives a price is marked required
 * (and "needed for the price"). Returns the questions as they must be saved,
 * and which ones were changed, so a review can say so.
 */
export function requireDrivingQuestions<F extends MatchField>(config: Omit<MatchConfig, 'fields'> & { fields?: readonly F[] | null }): { fields: F[]; changed: RequiredChange[] } {
  const must = drivingQuestions(config)
  const changed: RequiredChange[] = []
  const fields = (config.fields ?? []).map((field) => {
    if (!must.has(field.fieldId) || (field.required === true && field.criticalForPricing === true)) return field
    if (field.required !== true) changed.push({ fieldId: field.fieldId, label: field.label || field.fieldId })
    return { ...field, required: true, criticalForPricing: true }
  })
  return { fields, changed }
}

/**
 * Item 17, the menu: the optional counts of a service where EVERY price is an
 * optional count ("dining chair £45, armchair £420", "per alloy wheel, per
 * steel wheel"). A customer who answered none of them asked for nothing, and
 * the quote would be the minimum charge: the form requires at least one.
 *
 * Empty when some line is charged whatever the customer answers (a service
 * with a first-visit price and an optional extra is not a menu), and when the
 * service has no optional count at all.
 *
 * A PRICE BY CHOICE is such a line too: where a choice question has a priced
 * line for every one of its options ("timber so much a foot, vinyl so much"),
 * one of them is charged whatever the customer picks, so a fence with gates as
 * an optional count is not a menu of gates. A line for only SOME options of a
 * choice (a surcharge for "Large"), or on a tick ("weekend"), is not a price
 * for the job, and does not count.
 */
export function menuQuestions(config: MatchConfig): string[] {
  const steps = config.workSteps ?? []
  const fields = config.fields ?? []
  const optional = optionalNumberQuestions(fields, steps)
  const fieldById = new Map(fields.map((f) => [f.fieldId, f]))
  // for each choice question: the options that have a priced line of their own
  const pricedOptions = new Map<string, Set<string>>()
  for (const step of steps) {
    const when = step.when
    if (!isPriceStep(step) || !when?.fieldId || (when.operator ?? 'equals') !== 'equals') continue
    const wanted = when.equals ?? when.value
    if (typeof wanted !== 'string') continue
    if (!pricedOptions.has(when.fieldId)) pricedOptions.set(when.fieldId, new Set())
    pricedOptions.get(when.fieldId)!.add(wanted.trim().toLowerCase())
  }
  const pricedForEveryOption = (fieldId: string): boolean => {
    const field = fieldById.get(fieldId)
    const priced = pricedOptions.get(fieldId)
    if (!field || !isChoice(field) || !priced) return false
    const options = field.options ?? []
    return options.length > 0 && options.every((o) => (typeof o === 'string' ? priced.has(o.trim().toLowerCase()) : priced.has(o.value.trim().toLowerCase()) || priced.has((o.label ?? o.value).trim().toLowerCase())))
  }
  const menu: string[] = []
  for (const step of steps) {
    if (!isPriceStep(step)) continue
    const source = step.quantitySource
    const isOptionalCount = source?.type === 'form_field' && !!source.fieldId && (source.missingMeansZero === true || optional.has(source.fieldId))
    if (isOptionalCount) {
      if (!menu.includes(source!.fieldId!)) menu.push(source!.fieldId!)
      continue
    }
    // a line decided by a tick, or by SOME options of a choice, is not charged to everyone
    if (hasCondition(step)) {
      // …but a choice with a priced line for every option always charges one of them: a main price
      if (step.when?.fieldId && pricedForEveryOption(step.when.fieldId)) return []
      continue
    }
    return []
  }
  return menu
}

export const MENU_NEEDS_ONE = 'Enter a number for at least one of these.'

/** Why the worker held a request for a menu service that asked for none of it (shown to the business on the quote) */
export const MENU_UNANSWERED_HOLD_REASON = 'The customer did not say how many of anything they want, so the price would only be your minimum charge. No price was sent. Ask the customer what they need, or price this request yourself, then approve.'

/** Has the customer answered at least one of a service's menu questions with a number above 0? (True when there is no menu.) */
export function menuAnswered(menu: readonly string[], answers: Readonly<Record<string, unknown>> | ReadonlyArray<{ fieldId: string; value: unknown }> | null | undefined): boolean {
  if (menu.length === 0) return true
  const value = (key: string): unknown => (Array.isArray(answers) ? (answers as ReadonlyArray<{ fieldId: string; value: unknown }>).find((a) => a.fieldId === key)?.value : (answers as Record<string, unknown> | null | undefined)?.[key])
  return menu.some((key) => {
    const raw = value(key)
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN
    return Number.isFinite(n) && n > 0
  })
}

// ───────────────────────────── item 15: the two ways to decide ─────────────────────────────

/** "Keep as information only" */
export function markInfoOnly<F extends MatchField>(fields: readonly F[], fieldId: string): F[] {
  return fields.map((field) => (field.fieldId === fieldId ? { ...field, infoOnly: true } : field))
}

export interface OptionPriceStep {
  id: string
  name: string
  description: string
  costType: 'fixed'
  defaultCost: number
  optional: true
  when: { fieldId: string; operator: 'equals'; equals: string }
}

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'option'

/**
 * "Set a price for each option": one fixed line per option that has a price,
 * charged only when the customer picks that option. An option left without a
 * price gets no line.
 */
export function priceByOption(field: Pick<MatchField, 'fieldId' | 'label' | 'options'>, prices: Readonly<Record<string, number | null | undefined>>, existingIds: readonly string[] = []): OptionPriceStep[] {
  const taken = new Set(existingIds)
  const out: OptionPriceStep[] = []
  for (const option of (field.options ?? []).map(optionText)) {
    const price = prices[option]
    if (!(typeof price === 'number' && Number.isFinite(price) && price > 0)) continue
    let id = `${slug(field.fieldId)}_${slug(option)}`
    for (let n = 2; taken.has(id); n++) id = `${slug(field.fieldId)}_${slug(option)}_${n}`
    taken.add(id)
    const name = `${field.label || field.fieldId}: ${option}`
    out.push({ id, name, description: name, costType: 'fixed', defaultCost: price, optional: true, when: { fieldId: field.fieldId, operator: 'equals', equals: option } })
  }
  return out
}

// ───────────────────────────── item 16: nothing the business said is dropped ─────────────────────────────

/**
 * A factor the business mentioned that ended up as a question with no price
 * (a size, a type, inside or outside) is an OPEN QUESTION for the business,
 * in so many words, beside whatever the compiler itself asked. The words are
 * the question's own label and options: none is known here.
 */
export function openQuestionsFor(config: MatchConfig): string[] {
  return unpricedQuestions(config).map((field) => {
    const label = field.label || field.fieldId
    const options = isChoice(field) ? (field.options ?? []).map(optionText).filter(Boolean) : []
    return options.length > 0
      ? `You mentioned "${label}" (${options.join(', ')}), but gave no price for it. What does each one cost, or does it not change the price?`
      : `You mentioned "${label}", but gave no price for it. How does it change the price, or does it not?`
  })
}

// ───────────────────────────── item 19: the same name in two places ─────────────────────────────

const plainName = (text: string | null | undefined) => (text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export interface OverlapNote {
  stepId: string
  name: string
  service: string
  message: string
}

/**
 * A price line with the same name as another service of the same business:
 * the customer could be charged for it here and asked for it there. A note for
 * the review, never a stop.
 */
export function overlapNotes(steps: ReadonlyArray<Pick<MatchStep, 'id' | 'name'>> | null | undefined, otherServiceNames: readonly string[], thisServiceName?: string | null): OverlapNote[] {
  const own = plainName(thisServiceName)
  const others = new Map<string, string>()
  for (const name of otherServiceNames) {
    const key = plainName(name)
    if (key && key !== own && !others.has(key)) others.set(key, name)
  }
  const notes: OverlapNote[] = []
  for (const step of steps ?? []) {
    const service = others.get(plainName(step.name))
    if (!service) continue
    notes.push({ stepId: step.id, name: step.name, service, message: `"${step.name}" is a price line here and also one of your services. Keep it in one place: as a line of this service, or as the service "${service}".` })
  }
  return notes
}

// ───────────────────────────── item 14, repaired where there is one right answer ─────────────────────────────

export interface QuantityQuestion {
  fieldId: string
  label: string
  type: 'number'
  required: true
  criticalForPricing: true
}

/**
 * A price per unit with nothing to multiply by ("£12 per window" read off a price list, with no
 * question about windows) has exactly one honest reading: the customer is asked how many. So such
 * a line is given a required number question of its own, named from the line's own unit or name,
 * and its quantity is taken from it. Lines that already have a source are left alone.
 *
 * Used after an AI has read a website or a document, where lines arrive without questions. It
 * never guesses a quantity, and it never decides that photos could measure something.
 */
export function ensureQuantities<S extends MatchStep & { unitLabel?: string | null }, F extends MatchField>(workSteps: readonly S[], fields: readonly F[]): { workSteps: S[]; fields: Array<F | (F & QuantityQuestion)>; added: QuantityQuestion[] } {
  const taken = new Set(fields.map((f) => f.fieldId))
  const added: QuantityQuestion[] = []
  const steps = workSteps.map((step) => {
    const perUnit = step.costType === 'per_unit' || step.costType === 'per_hour'
    if (!perUnit || hasQuantitySource(step)) return step
    const unit = (step.unitLabel ?? '').trim()
    let fieldId = `qty_${slug(step.id || step.name)}`
    for (let n = 2; taken.has(fieldId); n++) fieldId = `qty_${slug(step.id || step.name)}_${n}`
    taken.add(fieldId)
    const label = step.costType === 'per_hour' ? `${step.name}: how many hours?` : unit ? `${step.name}: how many ${unit}?` : `${step.name}: how many?`
    added.push({ fieldId, label, type: 'number', required: true, criticalForPricing: true })
    return { ...step, quantitySource: { type: 'form_field', fieldId } }
  })
  return { workSteps: steps, fields: [...fields, ...(added as unknown as Array<F & QuantityQuestion>)], added }
}

// ───────────────────────────── may this service be live? ─────────────────────────────

/**
 * Why a service cannot be live as it is, in one sentence for the business; null when it can. Only
 * an ERROR stops it (a line that can never work). A question still to be decided is a matter for
 * the review screens, which hold the business there; see the top of this file.
 */
export function matchBlocksLive(config: MatchConfig): string | null {
  const error = matchProblems(config).find((p) => p.kind === 'error')
  return error ? error.message : null
}

/** The label of a service whose questions and prices do not match yet */
export const CHECK_QUESTIONS_LABEL = 'Check questions'
export const CHECK_QUESTIONS_EXPLAINED = 'A price line of this service points at a question it does not have, so it cannot be charged. Customers do not see the service until it is put right.'
