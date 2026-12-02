/**
 * T-222: service setup can never fail silently. The rules, in code.
 *
 *   D. a service can never be live without a working price (items 11 to 13)
 *   E. questions and prices must match (items 14 to 19)
 *   B. every task says its thinking level; a long input is split and joined in code
 *
 * The three services saved wrong on production on 30 Nov 2026 are here by shape (their own words
 * and prices are not: nothing below is any business's data):
 *   - "no steps and no questions": only a minimum charge and a base fee;
 *   - "an unused select": a choice question no price reads, and no price line;
 *   - "all-optional counts": four per-unit prices, each on an optional count a customer can skip.
 *
 * No model is asked here. A compile is fed a recorded answer.
 */
import { describe, expect, it } from 'vitest'
import {
  AI_TASKS,
  MENU_NEEDS_ONE,
  NOT_PRICED_HOLD_REASON,
  MENU_UNANSWERED_HOLD_REASON,
  QUESTION_NO_PRICE_CHOICE,
  QUESTION_NO_PRICE_OTHER,
  SETUP_INPUT_LIMITS,
  SETUP_JOB_LIMITS,
  SETUP_JOB_MESSAGES,
  cleanPricingSource,
  couldBeFlatPrice,
  drivingQuestions,
  ensureQuantities,
  fastestThinkingLevel,
  finishCompile,
  finishServices,
  groupPages,
  hasWorkingPrice,
  isPriceStep,
  isSetupQueueJob,
  markInfoOnly,
  matchBlocksLive,
  matchProblems,
  menuAnswered,
  menuQuestions,
  mergePricing,
  mergeServices,
  openQuestionsFor,
  overlapNotes,
  priceByOption,
  recheckCompile,
  requireDrivingQuestions,
  resolveThinkingLevel,
  reviewBlocker,
  serviceReadiness,
  settledStatus,
  setupJobStep,
  splitPriceList,
  taskThinkingSetting,
  unaccountedInstructions,
  workingPriceOf,
  type MatchField,
  type MatchStep,
} from '@qolumns/shared'
import { priceHold } from '../../../worker/src/price-hold'
import { listPacks } from '@/lib/vertical-packs'
import { isUnpriced, servicePayload, applyCompile, type DraftService } from '@/lib/onboarding-service'
import { settleServiceBody, serviceInsertRow, pricingRulesRow, widgetConfigRow } from '@/lib/service-rows'
import { TYPICAL_SIZES, atMinimum, exampleAnswers, examplesWarning, pickExamples } from '@/lib/worked-examples'

const step = (over: Partial<MatchStep> & { id: string; name: string }): MatchStep => ({ costType: 'fixed', defaultCost: 0, optional: false, ...over })
const number = (fieldId: string, label: string, over: Partial<MatchField> = {}): MatchField => ({ fieldId, label, type: 'number', required: false, ...over })
const choice = (fieldId: string, label: string, options: string[], over: Partial<MatchField> = {}): MatchField => ({ fieldId, label, type: 'dropdown', required: false, options, ...over })

// The three shapes saved wrong on 30 Nov 2026
const NO_STEPS_NO_QUESTIONS = { rules: { baseFee: 30, minimumCharge: 45, workSteps: [] }, fields: [] as MatchField[] }
const UNUSED_SELECT = { rules: { baseFee: 0, minimumCharge: 60, workSteps: [] }, fields: [choice('item_size', 'Item size', ['Small', 'Medium', 'Large'], { required: true })] }
const OPTIONAL_COUNTS = {
  steps: ['a', 'b', 'c', 'd'].map((k) => step({ id: `line_${k}`, name: `Item ${k.toUpperCase()}`, costType: 'per_unit', defaultCost: 40, quantitySource: { type: 'form_field', fieldId: `num_${k}`, missingMeansZero: true } })),
  fields: ['a', 'b', 'c', 'd'].map((k) => number(`num_${k}`, `How many of item ${k.toUpperCase()}?`)),
}

describe('T-222 item 11: what a working price is, in one function', () => {
  it('a price line with an amount is a working price', () => {
    expect(hasWorkingPrice({ workSteps: [{ costType: 'fixed', defaultCost: 80 }] })).toBe(true)
    expect(hasWorkingPrice({ workSteps: [{ costType: 'per_unit', defaultCost: 12 }] })).toBe(true)
    expect(hasWorkingPrice({ workSteps: [{ costType: 'per_hour', defaultCost: 45 }] })).toBe(true)
    // a from-price with a stated range and no anchor is still a price
    expect(isPriceStep({ costType: 'fixed', defaultCost: 0, costBand: { low: 0, high: 120 } })).toBe(true)
  })

  it('a minimum charge or a base fee alone is NOT a price', () => {
    expect(hasWorkingPrice({ baseFee: 30, minimumCharge: 45, workSteps: [] })).toBe(false)
    expect(hasWorkingPrice({ baseFee: 30 })).toBe(false)
    expect(hasWorkingPrice({ minimumCharge: 45 })).toBe(false)
    expect(hasWorkingPrice(null)).toBe(false)
    expect(hasWorkingPrice({})).toBe(false)
    expect(workingPriceOf(NO_STEPS_NO_QUESTIONS.rules)).toBe('none')
  })

  it('a line with no amount, a percentage or a credit does not make one either', () => {
    expect(hasWorkingPrice({ workSteps: [{ costType: 'fixed', defaultCost: 0 }] })).toBe(false)
    expect(hasWorkingPrice({ minimumCharge: 50, workSteps: [{ costType: 'percent', defaultCost: 10 }] })).toBe(false)
    expect(hasWorkingPrice({ baseFee: 50, workSteps: [{ costType: 'credit', defaultCost: 20 }] })).toBe(false)
  })

  it('a flat price counts only when the business confirmed it as flat, and only with an amount', () => {
    expect(couldBeFlatPrice({ baseFee: 95 })).toBe(true)
    expect(hasWorkingPrice({ baseFee: 95, flatPriceConfirmed: false })).toBe(false)
    expect(workingPriceOf({ baseFee: 95, flatPriceConfirmed: true })).toBe('flat')
    expect(workingPriceOf({ minimumCharge: 60, flatPriceConfirmed: true })).toBe('flat')
    expect(hasWorkingPrice({ baseFee: 0, minimumCharge: 0, flatPriceConfirmed: true })).toBe(false)
    // with a price line there is nothing to confirm
    expect(couldBeFlatPrice({ baseFee: 95, workSteps: [{ costType: 'fixed', defaultCost: 10 }] })).toBe(false)
    expect(couldBeFlatPrice({})).toBe(false)
  })

  it('a service saved before price lines is still priced from what the engine prices it from', () => {
    expect(workingPriceOf({ measurementModel: { type: 'per_unit', pricePerUnit: 4 } })).toBe('steps')
    expect(workingPriceOf({ measurementModel: { type: 'fixed', pricePerUnit: 4 } })).toBe('none')
    expect(workingPriceOf({ itemCatalog: [{ pricePerUnit: 8.5 }] })).toBe('steps')
    expect(workingPriceOf({ itemCatalog: [{ pricePerUnit: 0 }] })).toBe('none')
  })

  it('the three services of 30 Nov: two are "Not priced", the third is priced and is a menu', () => {
    expect(serviceReadiness({ rules: NO_STEPS_NO_QUESTIONS.rules, fields: [] }).state).toBe('not_priced')
    expect(serviceReadiness({ rules: UNUSED_SELECT.rules, fields: UNUSED_SELECT.fields }).state).toBe('not_priced')
    expect(serviceReadiness({ rules: { minimumCharge: 50 }, workSteps: OPTIONAL_COUNTS.steps, fields: OPTIONAL_COUNTS.fields }).state).toBe('ready')
    expect(menuQuestions({ workSteps: OPTIONAL_COUNTS.steps, fields: OPTIONAL_COUNTS.fields })).toEqual(['num_a', 'num_b', 'num_c', 'num_d'])
  })

  it('setup uses the same rule: a draft with only a base fee is unpriced (it used to count as priced)', () => {
    const draft = (pricing: { baseFee: number; minimumCharge: number; workSteps: unknown[] }) => ({ draft: { pricing } } as unknown as DraftService)
    expect(isUnpriced(draft({ baseFee: 60, minimumCharge: 0, workSteps: [] }))).toBe(true)
    expect(isUnpriced({ ...draft({ baseFee: 60, minimumCharge: 0, workSteps: [] }), flatPriceConfirmed: true })).toBe(false)
    expect(isUnpriced(draft({ baseFee: 0, minimumCharge: 0, workSteps: [{ costType: 'fixed', defaultCost: 10 }] }))).toBe(false)
  })
})

describe('T-222 item 13: a request for a service without a working price is never sent by itself', () => {
  it('held, with the reason, whatever the service’s own send setting says', () => {
    expect(priceHold({ rules: NO_STEPS_NO_QUESTIONS.rules, fields: [], answers: [] })).toEqual({ why: 'not_priced', reason: NOT_PRICED_HOLD_REASON })
    expect(priceHold({ rules: UNUSED_SELECT.rules, fields: UNUSED_SELECT.fields, answers: [{ fieldId: 'item_size', value: 'Large' }] })?.why).toBe('not_priced')
    expect(NOT_PRICED_HOLD_REASON).toMatch(/no price was sent/i)
  })

  it('a menu service with none of its counts answered is held too; one count above 0 lets it through', () => {
    const rules = { minimumCharge: 50, workSteps: OPTIONAL_COUNTS.steps }
    expect(priceHold({ rules, fields: OPTIONAL_COUNTS.fields, answers: [] })).toEqual({ why: 'menu_unanswered', reason: MENU_UNANSWERED_HOLD_REASON })
    expect(priceHold({ rules, fields: OPTIONAL_COUNTS.fields, answers: [{ fieldId: 'num_b', value: 0 }, { fieldId: 'num_c', value: '' }] })?.why).toBe('menu_unanswered')
    expect(priceHold({ rules, fields: OPTIONAL_COUNTS.fields, answers: [{ fieldId: 'num_b', value: 2 }] })).toBeNull()
    expect(priceHold({ rules, fields: OPTIONAL_COUNTS.fields, answers: [{ fieldId: 'num_d', value: '3' }] })).toBeNull()
  })

  it('a priced service that is not a menu is not held', () => {
    expect(priceHold({ rules: { workSteps: [step({ id: 'visit', name: 'Visit', defaultCost: 80 })] }, fields: [], answers: [] })).toBeNull()
  })

  it('the pipeline asks this before any other check, and holds the quote as a check (hidden from the customer)', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const source = readFileSync(join(__dirname, '../../../worker/src/quote-processor.ts'), 'utf8')
    const at = source.indexOf('const held = priceHold({')
    expect(at).toBeGreaterThan(0)
    const block = source.slice(at, at + 1400)
    expect(block).toContain('rules: rulesWithWorkSteps')
    expect(block).toContain("finalStatus = 'pending_review'")
    expect(block).toContain("action: 'require_review'")
    expect(block).toContain('} else if (photoRead.failed) {')
    // and it is before the one place the customer could be asked a question instead
    expect(at).toBeLessThan(source.indexOf('evaluateQualityGate(', at))
  })
})

describe('T-222 item 14: every price line’s quantity has a source that exists', () => {
  const fields = [number('num_rooms', 'How many rooms?', { required: true })]
  const errors = (workSteps: MatchStep[], extra: Partial<Parameters<typeof matchProblems>[0]> = {}) => matchProblems({ workSteps, fields, ...extra }).filter((p) => p.kind === 'error').map((p) => p.message)

  it('a question that exists, a photo measure that exists and a fixed number are all sources', () => {
    expect(errors([step({ id: 'a', name: 'Per room', costType: 'per_unit', defaultCost: 30, quantitySource: { type: 'form_field', fieldId: 'num_rooms' } })])).toEqual([])
    expect(errors([step({ id: 'a', name: 'Per sqm', costType: 'per_unit', defaultCost: 12, quantitySource: { type: 'ai_signal', signalKey: 'wall_area_sqm' } })], { expectedSignals: [{ signalKey: 'wall_area_sqm' }] })).toEqual([])
    expect(errors([step({ id: 'a', name: 'Two visits', costType: 'per_unit', defaultCost: 50, quantitySource: { type: 'constant', value: 2 } })])).toEqual([])
    expect(errors([step({ id: 'a', name: 'Extra rooms', costType: 'per_unit', defaultCost: 20, quantitySource: { type: 'derived', formula: 'max(0, num_rooms - 1)' } })])).toEqual([])
  })

  it('a line pointing at a missing question is an error, in words that say what to do', () => {
    expect(errors([step({ id: 'a', name: 'Per window', costType: 'per_unit', defaultCost: 4, quantitySource: { type: 'form_field', fieldId: 'num_windows' } })])).toEqual(['"Per window" takes its quantity from a question this service does not have. Choose its question again.'])
    // a quantity the PHOTOS give is not checked against a list: the worker asks the photos for every key a line uses
    expect(errors([step({ id: 'a', name: 'Per sqm', costType: 'per_unit', defaultCost: 12, quantitySource: { type: 'ai_signal', signalKey: 'wall_area_sqm' } })])).toEqual([])
    expect(errors([step({ id: 'a', name: 'Old unit', defaultCost: 45, optional: true, triggerSignal: 'has_old_unit', triggerCondition: { operator: 'exists' } })])).toEqual([])
    expect(errors([step({ id: 'a', name: 'Per sqm', costType: 'per_unit', defaultCost: 12, quantitySource: { type: 'ai_signal', signalKey: 'area' } }), step({ id: 'b', name: 'Half', costType: 'per_unit', defaultCost: 6, quantitySource: { type: 'derived', formula: 'area / 2' } })])).toEqual([])
    expect(errors([step({ id: 'a', name: 'Tiered', costType: 'per_unit', defaultCost: 12, quantitySource: { type: 'derived', formula: 'max(0, num_doors - 2)' } })])[0]).toContain('works out its quantity from a question this service does not have')
    expect(errors([step({ id: 'a', name: 'Broken', costType: 'per_unit', defaultCost: 12, quantitySource: { type: 'derived', formula: 'max(0, ' } })])[0]).toContain('cannot be read')
  })

  it('a price per unit with nothing to multiply by is an error', () => {
    expect(errors([step({ id: 'a', name: 'Per window', costType: 'per_unit', defaultCost: 4 })])[0]).toContain('nothing gives it a quantity')
  })

  it('a condition on a missing question, or on an option the question does not have, is an error: the line could never be charged', () => {
    const size = choice('item_size', 'Item size', ['Small', 'Large'])
    expect(matchProblems({ workSteps: [step({ id: 'a', name: 'Large surcharge', defaultCost: 25, optional: true, when: { fieldId: 'vehicle', operator: 'equals', equals: 'van' } })], fields: [size] })[0]).toMatchObject({ kind: 'error' })
    const wrongOption = matchProblems({ workSteps: [step({ id: 'a', name: 'Large surcharge', defaultCost: 25, optional: true, when: { fieldId: 'item_size', operator: 'equals', equals: 'Huge' } })], fields: [size] })
    expect(wrongOption[0]).toMatchObject({ kind: 'error' })
    expect((wrongOption[0] as { message: string }).message).toContain('"Huge", but that is not one of its options')
    // the same option, in another case, is the option
    expect(matchProblems({ workSteps: [step({ id: 'a', name: 'Large surcharge', defaultCost: 25, optional: true, when: { fieldId: 'item_size', operator: 'equals', equals: 'large' } })], fields: [size] })).toEqual([])
    // an option kept as { value, label }, as the form holds it
    const asForm: MatchField = { fieldId: 'item_size', label: 'Item size', type: 'select', options: [{ value: 'small', label: 'Small' }, { value: 'large', label: 'Large' }] }
    expect(matchProblems({ workSteps: [step({ id: 'a', name: 'Large surcharge', defaultCost: 25, optional: true, when: { fieldId: 'item_size', operator: 'equals', equals: 'Large' } })], fields: [asForm] })).toEqual([])
  })

  it('an adjustment on a missing question is an error; one on the order’s value needs no question', () => {
    expect(matchProblems({ workSteps: [], fields, multipliers: [{ when: { fieldId: 'weekend' } }] })[0]).toMatchObject({ kind: 'error' })
    expect(matchProblems({ workSteps: [], fields: [], multipliers: [{ when: { subject: 'subtotal' } }] })).toEqual([])
  })

  it('where there is one right answer the code gives it: a price per unit with no question gets its own required "how many?"', () => {
    const out = ensureQuantities([step({ id: 'windows', name: 'Windows', costType: 'per_unit', defaultCost: 4, unitLabel: 'windows' } as MatchStep), step({ id: 'visit', name: 'Visit', defaultCost: 30 })], [])
    expect(out.added).toEqual([{ fieldId: 'qty_windows', label: 'Windows: how many windows?', type: 'number', required: true, criticalForPricing: true }])
    expect(out.workSteps[0]!.quantitySource).toEqual({ type: 'form_field', fieldId: 'qty_windows' })
    expect(out.workSteps[1]!.quantitySource).toBeUndefined()
    expect(matchProblems({ workSteps: out.workSteps, fields: out.fields })).toEqual([])
    // a line that has a source is left alone, and two lines never share a made-up question
    const again = ensureQuantities([...out.workSteps, step({ id: 'windows', name: 'Windows again', costType: 'per_unit', defaultCost: 5 })], out.fields)
    expect(again.added.map((q) => q.fieldId)).toEqual(['qty_windows_2'])
  })
})

describe('T-222 item 15: every question feeds a price, or is marked "information only"', () => {
  const visit = step({ id: 'visit', name: 'Visit', defaultCost: 80 })

  it('the unused select of 30 Nov is flagged with the ticket’s own sentence, for the review to hold the business at', () => {
    const config = { workSteps: [visit], fields: UNUSED_SELECT.fields }
    const problems = matchProblems(config)
    expect(problems).toEqual([{ kind: 'decide', fieldId: 'item_size', label: 'Item size', options: ['Small', 'Medium', 'Large'], choice: true, message: "This question doesn't change the price. Set a price for each option, or keep it as information only." }])
    expect(QUESTION_NO_PRICE_CHOICE).toBe("This question doesn't change the price. Set a price for each option, or keep it as information only.")
    // By itself it does not switch a PRICED service off (a business's "any pets?" is not the fault of 30 Nov);
    // the service of 30 Nov had no price line at all, and that is what stops it (item 11)
    expect(matchBlocksLive(config)).toBeNull()
    expect(serviceReadiness({ rules: {}, workSteps: [visit], fields: UNUSED_SELECT.fields })).toEqual({ state: 'ready', priced: true, problem: null, undecided: ['Item size'] })
    expect(serviceReadiness({ rules: UNUSED_SELECT.rules, fields: UNUSED_SELECT.fields })).toMatchObject({ state: 'not_priced', undecided: ['Item size'] })
  })

  it('a line that cannot work DOES stop a service being live, with the sentence that names it', () => {
    const dangling = step({ id: 'w', name: 'Per window', costType: 'per_unit', defaultCost: 4, quantitySource: { type: 'form_field', fieldId: 'num_windows' } })
    const readiness = serviceReadiness({ rules: {}, workSteps: [visit, dangling], fields: [] })
    expect(readiness.state).toBe('check_questions')
    expect(readiness.problem).toBe('"Per window" takes its quantity from a question this service does not have. Choose its question again.')
    expect(matchBlocksLive({ workSteps: [visit, dangling], fields: [] })).toBe(readiness.problem)
  })

  it('"Keep as information only" decides it', () => {
    const fields = markInfoOnly(UNUSED_SELECT.fields, 'item_size')
    expect(fields[0]!.infoOnly).toBe(true)
    expect(matchProblems({ workSteps: [visit], fields })).toEqual([])
    expect(serviceReadiness({ rules: {}, workSteps: [visit], fields })).toMatchObject({ state: 'ready', undecided: [] })
  })

  it('"Set a price for each option" decides it: one line per priced option, charged only for that option', () => {
    const lines = priceByOption(UNUSED_SELECT.fields[0]!, { Small: 0, Medium: 20, Large: 45 }, ['visit'])
    expect(lines.map((l) => [l.name, l.defaultCost, l.when])).toEqual([
      ['Item size: Medium', 20, { fieldId: 'item_size', operator: 'equals', equals: 'Medium' }],
      ['Item size: Large', 45, { fieldId: 'item_size', operator: 'equals', equals: 'Large' }],
    ])
    expect(new Set(lines.map((l) => l.id)).size).toBe(2)
    const after = { workSteps: [visit, ...lines], fields: UNUSED_SELECT.fields }
    expect(matchProblems(after)).toEqual([])
    // and the question, now that it decides a price, must be answered (item 17)
    expect(drivingQuestions(after).has('item_size')).toBe(true)
  })

  it('a number or a tick that changes nothing is flagged too; a text question is for the business to read and never is', () => {
    const fields: MatchField[] = [number('floors', 'How many floors?'), { fieldId: 'pets', label: 'Any pets?', type: 'boolean' }, { fieldId: 'notes', label: 'Anything else?', type: 'textarea' }]
    const problems = matchProblems({ workSteps: [visit], fields })
    expect(problems.map((p) => (p.kind === 'decide' ? p.fieldId : 'error'))).toEqual(['floors', 'pets'])
    expect(problems.every((p) => p.kind === 'decide' && p.message === QUESTION_NO_PRICE_OTHER)).toBe(true)
  })

  it('a question that sets the bounds a measured quantity is held to feeds that quantity’s price (T-116)', () => {
    const fields = [number('home_sqft', 'Approximate home size (sq ft)')]
    const expectedSignals = [{ signalKey: 'tonnage', envelope: { driverKey: 'home_sqft' } }]
    expect(matchProblems({ workSteps: [visit], fields, expectedSignals })).toEqual([])
    expect(matchProblems({ workSteps: [visit], fields })).toHaveLength(1)
  })

  it('a question read by a line’s condition, a quantity, a formula or an adjustment feeds a price', () => {
    const fields = [number('n', 'How many?'), choice('size', 'Size', ['S', 'L']), { fieldId: 'weekend', label: 'Weekend?', type: 'boolean' } as MatchField, number('miles', 'Miles')]
    const workSteps = [
      step({ id: 'a', name: 'Each', costType: 'per_unit', defaultCost: 5, quantitySource: { type: 'form_field', fieldId: 'n' } }),
      step({ id: 'b', name: 'Large', defaultCost: 10, optional: true, when: { fieldId: 'size', operator: 'equals', equals: 'L' } }),
      step({ id: 'c', name: 'Travel', costType: 'per_unit', defaultCost: 2, quantitySource: { type: 'derived', formula: 'max(0, miles - 10)' } }),
    ]
    expect(matchProblems({ workSteps, fields, multipliers: [{ when: { fieldId: 'weekend' } }] })).toEqual([])
  })
})

describe('T-222 item 16: a factor the business mentioned that got no price is asked about, never dropped', () => {
  it('a question that changes no price becomes an open question, in the question’s own words', () => {
    const open = openQuestionsFor({ workSteps: [], fields: UNUSED_SELECT.fields })
    expect(open).toEqual(['You mentioned "Item size" (Small, Medium, Large), but gave no price for it. What does each one cost, or does it not change the price?'])
  })

  it('an instruction the compiler did not mark "applied" is asked about, unless its own question already does', () => {
    expect(unaccountedInstructions({ instructions: [{ instruction: 'price depends on the size', action: 'ambiguous', target: 'no price was given for each size' }], ambiguities: [] })).toEqual(['"price depends on the size": no price was given for each size'])
    expect(unaccountedInstructions({ instructions: [{ instruction: 'price depends on the size', action: 'ambiguous', target: 'x' }], ambiguities: ['You said "price depends on the size". What does each size cost?'] })).toEqual([])
    expect(unaccountedInstructions({ instructions: [{ instruction: 'callout is 40', action: 'applied', target: 'baseFee' }], ambiguities: [] })).toEqual([])
    expect(unaccountedInstructions({ instructions: [{ instruction: 'inside costs more' }], ambiguities: [] })[0]).toContain('"inside costs more"')
  })

  it('a compile that made an unused select and no price line comes back unpriced, asked about, and not acceptable as it is', () => {
    // what the model wrote on 30 Nov, by shape: a choice question, a minimum, and no price line
    const answer = JSON.stringify({
      instructions: [{ instruction: 'price by item size', action: 'applied', target: 'question item_size' }, { instruction: 'minimum 60', action: 'applied', target: 'minimumCharge' }],
      updatedConfig: { pricing: { baseFee: 0, minimumCharge: 60, workSteps: [] }, suggestedFields: [{ fieldId: 'item_size', label: 'Item size', type: 'dropdown', required: true, options: ['Small', 'Medium', 'Large'] }] },
      ambiguities: [],
    })
    const result = finishCompile(answer, { description: 'price by item size, minimum 60' })
    expect(result.priced).toBe(false)
    expect(result.problems).toHaveLength(1)
    expect(result.problems[0]).toMatchObject({ kind: 'decide', fieldId: 'item_size' })
    expect(result.ambiguities.join(' ')).toContain('You mentioned "Item size"')
    expect(reviewBlocker(result)).toBe('Decide what the question marked above is for, then carry on.')
    // decided on the review, by the business: the open question about it goes, and the result is acceptable (still "Not priced")
    const decided = recheckCompile({ ...result, updatedConfig: { ...result.updatedConfig, suggestedFields: markInfoOnly(result.updatedConfig.suggestedFields, 'item_size') } })
    expect(decided.problems).toEqual([])
    expect(decided.ambiguities).toEqual([])
    expect(reviewBlocker(decided)).toBeNull()
    expect(decided.priced).toBe(false)
    expect(recheckCompile({ ...decided, flatPriceConfirmed: true }).priced).toBe(true)
  })

  it('a compile with no price line and no question (only a minimum and a base fee) is unpriced', () => {
    const result = finishCompile(JSON.stringify({ updatedConfig: { pricing: { baseFee: 30, minimumCharge: 45, workSteps: [] }, suggestedFields: [] } }), { description: 'x' })
    expect(result.priced).toBe(false)
    expect(result.problems).toEqual([])
  })
})

describe('T-222 item 17: a question that drives a price must be answered', () => {
  it('a count a line multiplies by, a number a sum reads and a choice that decides a line are made required', () => {
    const fields = [number('n', 'How many?'), number('miles', 'Miles'), choice('size', 'Size', ['S', 'L']), { fieldId: 'weekend', label: 'Weekend?', type: 'boolean' } as MatchField]
    const workSteps = [
      step({ id: 'a', name: 'Each', costType: 'per_unit', defaultCost: 5, quantitySource: { type: 'form_field', fieldId: 'n' } }),
      step({ id: 'b', name: 'Travel', costType: 'per_unit', defaultCost: 2, quantitySource: { type: 'derived', formula: 'max(0, miles - 10)' } }),
      step({ id: 'c', name: 'Large', defaultCost: 10, optional: true, when: { fieldId: 'size', operator: 'equals', equals: 'L' } }),
      step({ id: 'd', name: 'Weekend', defaultCost: 20, optional: true, when: { fieldId: 'weekend', operator: 'equals', equals: true } }),
    ]
    const out = requireDrivingQuestions({ workSteps, fields })
    expect(out.changed.map((c) => c.fieldId)).toEqual(['n', 'miles', 'size'])
    expect(out.fields.filter((f) => f.required).map((f) => f.fieldId)).toEqual(['n', 'miles', 'size'])
    expect(out.fields.find((f) => f.fieldId === 'n')).toMatchObject({ required: true, criticalForPricing: true })
    // a tick is not "required": unticked is an answer
    expect(out.fields.find((f) => f.fieldId === 'weekend')!.required).toBeFalsy()
    // applied twice changes nothing more
    expect(requireDrivingQuestions({ workSteps, fields: out.fields }).changed).toEqual([])
  })

  it('a number the photos can supply stays optional (when both are missing the customer is asked, never priced at zero or one)', () => {
    const fields = [number('wall_area_sqm', 'Wall area, if you know it')]
    const workSteps = [step({ id: 'a', name: 'Painting', costType: 'per_unit', defaultCost: 12, quantitySource: { type: 'ai_signal', signalKey: 'wall_area_sqm' } })]
    expect(requireDrivingQuestions({ workSteps, fields, expectedSignals: [{ signalKey: 'wall_area_sqm' }] }).changed).toEqual([])
    expect(drivingQuestions({ workSteps, fields }).size).toBe(0)
  })

  it('a choice that only repeats a fact the photos read (a ceiling’s height) stays optional too; one only the customer knows is required', () => {
    const fields = [choice('ceiling_height_answer', 'Ceiling height', ['Standard', 'High'], { mapsToSignal: 'ceiling_height' }), choice('who_supplies', 'Who supplies the paper?', ['I do', 'You do'])]
    const workSteps = [
      step({ id: 'walls', name: 'Walls', defaultCost: 200 }),
      step({ id: 'high', name: 'High ceilings', defaultCost: 60, optional: true, when: { fieldId: 'ceiling_height_answer', operator: 'equals', equals: 'High' } }),
      step({ id: 'paper', name: 'Paper supplied', defaultCost: 90, optional: true, when: { fieldId: 'who_supplies', operator: 'equals', equals: 'You do' } }),
    ]
    expect([...drivingQuestions({ workSteps, fields, expectedSignals: [{ signalKey: 'ceiling_height' }] })]).toEqual(['who_supplies'])
    // without that fact declared, nothing but the customer can say it: required
    expect([...drivingQuestions({ workSteps, fields })].sort()).toEqual(['ceiling_height_answer', 'who_supplies'])
  })

  it('the all-optional counts of 30 Nov stay optional one by one, and the form requires at least one of them', () => {
    const config = { workSteps: OPTIONAL_COUNTS.steps, fields: OPTIONAL_COUNTS.fields }
    expect(requireDrivingQuestions(config).changed).toEqual([])
    const menu = menuQuestions(config)
    expect(menu).toHaveLength(4)
    expect(menuAnswered(menu, {})).toBe(false)
    expect(menuAnswered(menu, { num_a: '', num_b: 0, num_c: '0' })).toBe(false)
    expect(menuAnswered(menu, { num_c: 2 })).toBe(true)
    expect(menuAnswered(menu, { num_c: '2' })).toBe(true)
    expect(menuAnswered(menu, [{ fieldId: 'num_d', value: 1 }])).toBe(true)
    expect(menuAnswered([], {})).toBe(true)
    expect(MENU_NEEDS_ONE).toBe('Enter a number for at least one of these.')
  })

  it('a service with a line charged whatever is answered is not a menu: its optional extra can be left empty', () => {
    const fields = [number('systems', 'How many systems?', { required: true }), number('extra_lbs', 'Pounds of refrigerant, only if needed')]
    const workSteps = [
      step({ id: 'first', name: 'First system', costType: 'per_unit', defaultCost: 129, quantitySource: { type: 'derived', formula: 'min(systems, 1)' } }),
      step({ id: 'gas', name: 'Refrigerant', costType: 'per_unit', defaultCost: 95, quantitySource: { type: 'form_field', fieldId: 'extra_lbs', missingMeansZero: true } }),
    ]
    expect(menuQuestions({ workSteps, fields })).toEqual([])
    expect(priceHold({ rules: { workSteps }, fields, answers: [{ fieldId: 'systems', value: 1 }] })).toBeNull()
  })

  it('a PRICE BY CHOICE is a price for the job: a fence priced by its material, with gates as an optional count, is not a menu of gates', () => {
    const material = choice('material', 'Fence material', ['Timber', 'Vinyl'], { required: true })
    const fields = [material, number('length_ft', 'Length in feet', { required: true }), number('gates', 'How many gates?')]
    const perFoot = (id: string, option: string, cost: number) => step({ id, name: `${option} fence`, costType: 'per_unit', defaultCost: cost, optional: true, when: { fieldId: 'material', operator: 'equals', equals: option }, quantitySource: { type: 'form_field', fieldId: 'length_ft' } })
    const gates = step({ id: 'gates', name: 'Gate', costType: 'per_unit', defaultCost: 250, quantitySource: { type: 'form_field', fieldId: 'gates', missingMeansZero: true } })
    expect(menuQuestions({ workSteps: [perFoot('t', 'Timber', 30), perFoot('v', 'Vinyl', 42), gates], fields })).toEqual([])
    expect(priceHold({ rules: { workSteps: [perFoot('t', 'Timber', 30), perFoot('v', 'Vinyl', 42), gates] }, fields, answers: [{ fieldId: 'material', value: 'Timber' }, { fieldId: 'length_ft', value: 80 }] })).toBeNull()
    // options kept as { value, label }, as the form holds them, and the line written with the label
    const asForm: MatchField = { fieldId: 'material', label: 'Fence material', type: 'select', options: [{ value: 'timber', label: 'Timber' }, { value: 'vinyl', label: 'Vinyl' }] }
    expect(menuQuestions({ workSteps: [perFoot('t', 'Timber', 30), perFoot('v', 'Vinyl', 42), gates], fields: [asForm, fields[1]!, fields[2]!] })).toEqual([])
    // a line for only ONE option is a surcharge, not a price for the job: the optional count is then still all there is
    expect(menuQuestions({ workSteps: [perFoot('v', 'Vinyl', 42), gates], fields })).toEqual(['gates'])
  })

  it('a menu beside lines that only apply on a condition is still a menu (a weekend surcharge is not a price for the job)', () => {
    const fields = [...OPTIONAL_COUNTS.fields, { fieldId: 'weekend', label: 'Weekend?', type: 'boolean' } as MatchField]
    const workSteps = [...OPTIONAL_COUNTS.steps, step({ id: 'wk', name: 'Weekend', defaultCost: 20, optional: true, when: { fieldId: 'weekend', operator: 'equals', equals: true } })]
    expect(menuQuestions({ workSteps, fields })).toHaveLength(4)
  })

  it('the save applies it: the rows a service is saved as hold the required questions and the readiness', () => {
    const { body, readiness } = settleServiceBody({
      name: 'A made-up service',
      workSteps: [step({ id: 'a', name: 'Each', costType: 'per_unit', defaultCost: 5, quantitySource: { type: 'form_field', fieldId: 'n' } })] as never,
      suggestedFields: [{ fieldId: 'n', label: 'How many?', type: 'number', required: false }],
      pricingRules: { baseFee: 0, minimumCharge: 20 },
    })
    expect(body.suggestedFields![0]).toMatchObject({ required: true, criticalForPricing: true })
    expect(readiness.state).toBe('ready')
    expect(settleServiceBody({ name: 'No prices', pricingRules: { baseFee: 30, minimumCharge: 45 } }).readiness.state).toBe('not_priced')
    expect(settleServiceBody({ name: 'Flat', pricingRules: { baseFee: 95, flatPriceConfirmed: true } }).readiness.state).toBe('ready')
  })
})

describe('T-222 item 18: two worked examples, a small job and a typical job', () => {
  const fields = [number('n', 'How many windows?', { required: true }), choice('size', 'Size', ['Small', 'Medium', 'Large'], { required: true }), number('extra', 'Extras, if any')] as never[]
  const workSteps = [
    step({ id: 'a', name: 'Windows', costType: 'per_unit', defaultCost: 4, quantitySource: { type: 'form_field', fieldId: 'n' } }),
    step({ id: 'b', name: 'Large', defaultCost: 10, optional: true, when: { fieldId: 'size', operator: 'equals', equals: 'Large' } }),
    step({ id: 'c', name: 'Extras', costType: 'per_unit', defaultCost: 3, quantitySource: { type: 'form_field', fieldId: 'extra', missingMeansZero: true } }),
  ] as never[]

  it('the answers are chosen by rule from the service’s own questions; an optional extra is left empty', () => {
    const small = exampleAnswers({ workSteps, fields }, 'small')
    const typical = exampleAnswers({ workSteps, fields }, 'typical')
    expect(small.values).toEqual({ n: 1, size: 'Small' })
    expect(typical.values).toEqual({ n: 3, size: 'Medium' })
    expect(exampleAnswers({ workSteps, fields }, 'typical', 10).values).toEqual({ n: 10, size: 'Medium' })
    expect(small.answers).toEqual([{ label: 'How many windows?', value: '1' }, { label: 'Size', value: 'Small' }])
    expect(small.title).toBe('A small job')
    expect(typical.title).toBe('A typical job')
  })

  it('of a menu the small job takes one of the first item, the typical job two each of the first three', () => {
    const config = { workSteps: OPTIONAL_COUNTS.steps as never[], fields: OPTIONAL_COUNTS.fields as never[] }
    expect(exampleAnswers(config, 'small').values).toEqual({ num_a: 1 })
    expect(exampleAnswers(config, 'typical').values).toEqual({ num_a: 3, num_b: 1, num_c: 1 })
    expect(exampleAnswers(config, 'typical', 20).values).toEqual({ num_a: 20, num_b: 1, num_c: 1 })
  })

  it('a quantity the photos give is given a size to try too: 1, then the typical size', () => {
    const measuredSteps = [{ ...step({ id: 'w', name: 'Windows', costType: 'per_unit', defaultCost: 4, quantitySource: { type: 'ai_signal', signalKey: 'window_count' } }), unitLabel: 'window' }, step({ id: 'w2', name: 'Frames', costType: 'per_unit', defaultCost: 1, quantitySource: { type: 'ai_signal', signalKey: 'window_count' } })] as never[]
    const small = exampleAnswers({ workSteps: measuredSteps, fields: [] }, 'small')
    expect(small.values).toEqual({ 'sample:window_count': 1 })
    expect(small.answers).toEqual([{ label: 'Windows, from the photos (window)', value: '1' }])
    expect(exampleAnswers({ workSteps: measuredSteps, fields: [] }, 'typical', 20).values).toEqual({ 'sample:window_count': 20 })
  })

  it('the typical job is the smallest size that the prices put above the minimum charge', async () => {
    // 4 a unit, a minimum of 45: 3 and 5 and 10 units are under it (10 x 4 = 40), 20 is over
    const config = { workSteps: [workSteps[0]!], fields: [fields[0]!] }
    const asked: number[] = []
    const engine = async (values: Record<string, unknown>) => {
      const n = Number(values.n)
      asked.push(n)
      const own = n * 4
      return { lines: [{ label: 'Windows', amount: own }, ...(own < 45 ? [{ label: 'Minimum charge', amount: 45 - own, kind: 'minimum' as const, minimumCharge: 45 }] : [])], total: Math.max(own, 45) } as never
    }
    const picked = await pickExamples(config, engine)
    expect(asked).toEqual([1, 3, 5, 10, 20])
    expect(TYPICAL_SIZES).toEqual([3, 5, 10, 20, 50, 100, 250, 500])
    expect(picked!.map((e) => [e.values.n, e.price.total, e.atMinimum])).toEqual([[1, 45, true], [20, 80, false]])
    expect(examplesWarning(picked!, (n) => `$${n}`)).toBeNull()
  })

  it('prices that cannot pass the minimum at any size leave BOTH examples at it, and the warning is given', async () => {
    const alwaysMinimum = async () => ({ lines: [{ label: 'Minimum charge', amount: 45, kind: 'minimum' as const, minimumCharge: 45 }], total: 45 }) as never
    const picked = await pickExamples({ workSteps: [workSteps[0]!], fields: [fields[0]!] }, alwaysMinimum)
    expect(picked!.every((e) => e.atMinimum)).toBe(true)
    expect(examplesWarning(picked!, (n) => `$${n}`)).toContain('Both examples come out at your minimum charge ($45)')
    // a service with nothing to count is asked about once, not four times
    let calls = 0
    await pickExamples({ workSteps: [], fields: [] }, async () => (calls++, { lines: [{ label: 'Minimum charge', amount: 45, kind: 'minimum' as const, minimumCharge: 45 }], total: 45 }) as never)
    expect(calls).toBe(2)
    expect(await pickExamples({ workSteps: [], fields: [] }, async () => null)).toBeNull()
  })

  it('both at the minimum charge is said, with the figure; one above it is not', () => {
    const price = (minimum: boolean) => ({ lines: [{ label: 'Windows', amount: 4 }, ...(minimum ? [{ label: 'Minimum charge', amount: 41, kind: 'minimum' as const, minimumCharge: 45 }] : [])] })
    expect(atMinimum(price(true))).toBe(true)
    expect(atMinimum(price(false))).toBe(false)
    const money = (n: number) => `$${n.toFixed(2)}`
    expect(examplesWarning([{ atMinimum: true, price: price(true) as never }, { atMinimum: true, price: price(true) as never }], money)).toContain('Both examples come out at your minimum charge ($45.00)')
    expect(examplesWarning([{ atMinimum: true, price: price(true) as never }, { atMinimum: false, price: price(false) as never }], money)).toBeNull()
    expect(examplesWarning([{ atMinimum: true, price: price(true) as never }], money)).toBeNull()
  })
})

describe('T-222 item 19: a price line named like another service of the business', () => {
  it('gets a note that names both; the service’s own name and a different name do not', () => {
    const steps = [{ id: 'a', name: 'Gutter Cleaning' }, { id: 'b', name: 'Per window' }, { id: 'c', name: 'Window cleaning' }]
    const notes = overlapNotes(steps, ['gutter cleaning', 'Window Cleaning', 'Roof Moss Removal'], 'Window Cleaning')
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ stepId: 'a', service: 'gutter cleaning' })
    expect(notes[0]!.message).toContain('"Gutter Cleaning" is a price line here and also one of your services')
    expect(overlapNotes(steps, [], 'x')).toEqual([])
  })

  it('the compile carries it from the names it was given', () => {
    const answer = JSON.stringify({ updatedConfig: { pricing: { baseFee: 0, minimumCharge: 0, workSteps: [{ id: 'gutters', name: 'Gutter cleaning', costType: 'fixed', defaultCost: 60 }] }, suggestedFields: [] } })
    expect(finishCompile(answer, { description: 'x', serviceName: 'Window Cleaning', otherServiceNames: ['Gutter Cleaning'] }).notes).toHaveLength(1)
    expect(finishCompile(answer, { description: 'x', serviceName: 'Window Cleaning' }).notes).toEqual([])
  })
})

describe('T-222: the compile applies the rules to what the model wrote', () => {
  // the two cases of the ticket, as a model that follows the prompt writes them (recorded shapes, made-up amounts)
  const PER_ITEM_COUNTS = JSON.stringify({
    instructions: [{ instruction: '4 per window', action: 'applied', target: 'windows' }],
    updatedConfig: {
      pricing: {
        baseFee: 0,
        minimumCharge: 45,
        workSteps: [
          { id: 'windows', name: 'Windows', costType: 'per_unit', defaultCost: 4, unitLabel: 'window', quantitySource: { type: 'form_field', fieldId: 'num_windows' } },
          { id: 'doors_out', name: 'Doors, outside', costType: 'per_unit', defaultCost: 6, unitLabel: 'door', quantitySource: { type: 'form_field', fieldId: 'num_doors_outside', missingMeansZero: true } },
          { id: 'doors_in', name: 'Doors, inside', costType: 'per_unit', defaultCost: 5, unitLabel: 'door', quantitySource: { type: 'form_field', fieldId: 'num_doors_inside', missingMeansZero: true } },
        ],
      },
      suggestedFields: [
        { fieldId: 'num_windows', label: 'How many windows?', type: 'number', required: false },
        { fieldId: 'num_doors_outside', label: 'How many doors, outside?', type: 'number', required: false },
        { fieldId: 'num_doors_inside', label: 'How many doors, inside?', type: 'number', required: false },
      ],
    },
  })
  const PRICE_BY_CHOICE = JSON.stringify({
    updatedConfig: {
      pricing: {
        baseFee: 0,
        minimumCharge: 60,
        workSteps: [
          { id: 'small', name: 'Small item', costType: 'per_unit', defaultCost: 60, unitLabel: 'item', optional: true, when: { fieldId: 'item_size', operator: 'equals', equals: 'Small' }, quantitySource: { type: 'form_field', fieldId: 'num_items' } },
          { id: 'large', name: 'Large item', costType: 'per_unit', defaultCost: 75, unitLabel: 'item', optional: true, when: { fieldId: 'item_size', operator: 'equals', equals: 'Large' }, quantitySource: { type: 'form_field', fieldId: 'num_items' } },
        ],
      },
      suggestedFields: [
        { fieldId: 'item_size', label: 'Item size', type: 'dropdown', options: ['Small', 'Large'], required: false },
        { fieldId: 'num_items', label: 'How many items?', type: 'number', required: true },
      ],
    },
  })

  it('per-item counts: priced, questions that match, and "at least one of" where every count is optional', () => {
    const result = finishCompile(PER_ITEM_COUNTS, { description: 'x' })
    expect(result.priced).toBe(true)
    expect(result.problems).toEqual([])
    // an optional count the model left optional is "left empty = 0" (T-204); all three are then a menu
    expect(result.menu).toEqual(['num_windows', 'num_doors_outside', 'num_doors_inside'])
    expect(reviewBlocker(result)).toBeNull()
  })

  it('a price per choice: the choice and the count are made required, every line has its question, nothing to decide', () => {
    const result = finishCompile(PRICE_BY_CHOICE, { description: 'x' })
    expect(result.priced).toBe(true)
    expect(result.problems).toEqual([])
    // the choice was left optional by the model: the code makes it required, and says so
    expect(result.madeRequired.map((q) => q.fieldId)).toEqual(['item_size'])
    expect(result.updatedConfig.suggestedFields.every((f) => f.required && f.criticalForPricing)).toBe(true)
    expect(result.menu).toEqual([])
  })

  it('a count the model left optional is never priced at one: it is "left empty = 0", and the form requires it as a menu of one', () => {
    const result = finishCompile(PRICE_BY_CHOICE.replace(`"fieldId":"num_items","label":"How many items?","type":"number","required":true`, `"fieldId":"num_items","label":"How many items?","type":"number","required":false`), { description: 'x' })
    expect(result.updatedConfig.pricing.workSteps.every((s) => s.quantitySource?.missingMeansZero === true)).toBe(true)
    expect(result.menu).toEqual(['num_items'])
    expect(result.problems).toEqual([])
  })

  it('a price per unit the model left with nothing to multiply by gets its own required question, and the result says so', () => {
    const result = finishCompile(JSON.stringify({ updatedConfig: { pricing: { baseFee: 0, minimumCharge: 0, workSteps: [{ id: 'w', name: 'Windows', costType: 'per_unit', defaultCost: 4, unitLabel: 'windows' }] }, suggestedFields: [] } }), { description: 'x' })
    expect(result.problems).toEqual([])
    expect(result.updatedConfig.suggestedFields).toEqual([expect.objectContaining({ fieldId: 'qty_w', required: true })])
    expect(result.linked.some((r) => r.what.includes('asks the customer'))).toBe(true)
  })

  it('a line pointing at a question the model never wrote is an error, and the result cannot be accepted', () => {
    const result = finishCompile(JSON.stringify({ updatedConfig: { pricing: { baseFee: 0, minimumCharge: 0, workSteps: [{ id: 'w', name: 'Windows', costType: 'per_unit', defaultCost: 4, quantitySource: { type: 'form_field', fieldId: 'num_windows' } }] }, suggestedFields: [] } }), { description: 'x' })
    expect(result.problems[0]).toMatchObject({ kind: 'error' })
    expect(reviewBlocker(result)).toContain('cannot work as it is')
  })
})

describe('T-222 item 6: a long input is split, and the answers are joined in code', () => {
  it('a 60-line price list is compiled in sections of at most 25 lines; a short one is one section', () => {
    const lines = Array.from({ length: 60 }, (_, i) => `Item ${i + 1}: 10 each`)
    const list = `All prices are per item.\n\n${lines.slice(0, 20).join('\n')}\n\n${lines.slice(20, 40).join('\n')}\n\n${lines.slice(40).join('\n')}`
    const sections = splitPriceList(list)
    expect(sections.length).toBeGreaterThanOrEqual(3)
    expect(sections.length).toBeLessThanOrEqual(SETUP_INPUT_LIMITS.maxSections)
    expect(sections.every((s) => s.lines <= SETUP_INPUT_LIMITS.sectionLines)).toBe(true)
    // nothing is lost: every line is in exactly one section's own part
    const own = sections.map((s, i) => (i === 0 ? s.text : s.text.split('[This part:]\n')[1]!))
    for (const line of lines) expect(own.filter((part) => part.split('\n').includes(line)), line).toHaveLength(1)
    // a later section carries the list's opening line as context, marked as not to be compiled again
    expect(sections[1]!.text).toContain('All prices are per item.')
    expect(sections[1]!.text).toContain('do not compile them again')
    expect(splitPriceList('10 per window\nminimum 45')).toEqual([{ text: '10 per window\nminimum 45', lines: 2 }])
  })

  it('one block of 60 lines with no blank line is still cut, by line', () => {
    const sections = splitPriceList(Array.from({ length: 60 }, (_, i) => `Item ${i + 1}: 10`).join('\n'))
    expect(sections.length).toBeGreaterThanOrEqual(3)
    expect(sections.every((s) => s.lines <= SETUP_INPUT_LIMITS.sectionLines)).toBe(true)
  })

  it('the sections’ answers are joined: lines one after another, a question once, the first minimum, and two different minimums asked about', () => {
    const part = (n: number, minimum: number) =>
      JSON.stringify({
        instructions: [{ instruction: `part ${n}`, action: 'applied', target: 'lines' }],
        updatedConfig: {
          pricing: { baseFee: 0, minimumCharge: minimum, workSteps: [{ id: 'step_1', name: `Line ${n}`, costType: 'per_unit', defaultCost: 10 * n, quantitySource: { type: 'form_field', fieldId: 'count' } }] },
          suggestedFields: [{ fieldId: 'count', label: 'How many?', type: 'number', required: true }],
        },
        ambiguities: n === 2 ? ['What about item 31?'] : [],
      })
    const result = finishCompile([part(1, 45), part(2, 0), part(3, 60)], { description: 'x' })
    expect(result.sections).toBe(3)
    expect(result.updatedConfig.pricing.workSteps.map((s) => s.name)).toEqual(['Line 1', 'Line 2', 'Line 3'])
    expect(new Set(result.updatedConfig.pricing.workSteps.map((s) => s.id)).size).toBe(3)
    expect(result.updatedConfig.suggestedFields).toHaveLength(1)
    expect(result.updatedConfig.pricing.minimumCharge).toBe(45)
    expect(result.ambiguities).toContain('What about item 31?')
    expect(result.ambiguities.join(' ')).toContain('more than one minimum charge (45, 60)')
  })

  it('a website’s pages go in groups under the limits; pages past the last group are named, not dropped in silence', () => {
    const pages = Array.from({ length: 30 }, (_, i) => ({ url: `https://example.test/p${i + 1}`, text: 'x'.repeat(5000) }))
    const { groups, left } = groupPages(pages, { pageChars: SETUP_INPUT_LIMITS.sitePageChars, groupChars: SETUP_INPUT_LIMITS.siteGroupChars, maxGroups: SETUP_INPUT_LIMITS.siteGroups })
    expect(groups.length).toBe(SETUP_INPUT_LIMITS.siteGroups)
    expect(groups.every((g) => g.reduce((sum, p) => sum + p.text.length, 0) <= SETUP_INPUT_LIMITS.siteGroupChars)).toBe(true)
    expect(groups.flat().length + left.length).toBe(30)
    expect(left[0]).toMatch(/^https:\/\/example\.test\/p\d+$/)
  })

  it('a 20-page document goes in groups of five pages', () => {
    const pages = Array.from({ length: 20 }, (_, i) => ({ url: `page ${i + 1}`, text: `Section ${i + 1}\nItem ${i + 1} ........ 40` }))
    const { groups, left } = groupPages(pages, { pageChars: SETUP_INPUT_LIMITS.documentGroupChars, groupChars: SETUP_INPUT_LIMITS.documentGroupChars, maxGroups: SETUP_INPUT_LIMITS.documentGroups, groupPages: SETUP_INPUT_LIMITS.documentGroupPages })
    expect(groups.map((g) => g.length)).toEqual([5, 5, 5, 5])
    expect(left).toEqual([])
  })

  it('the services of every part are joined: the same service named twice is one, with its lines put together', () => {
    const service = (name: string, line: string, cost: number) => finishServices(JSON.stringify({ services: [{ name, description: `${name}.`, draft: { pricing: { workSteps: [{ id: 'step_1', name: line, costType: 'fixed', defaultCost: cost }] } } }] }))
    const merged = mergeServices([service('Deep Clean', 'Kitchen', 80), service('deep clean', 'Bathroom', 60), service('Oven Clean', 'Single oven', 55)])
    expect(merged.map((s) => s.name)).toEqual(['Deep Clean', 'Oven Clean'])
    expect(merged[0]!.draft.pricing.workSteps.map((s) => [s.name, s.defaultCost])).toEqual([['Kitchen', 80], ['Bathroom', 60]])
    expect(new Set(merged[0]!.draft.pricing.workSteps.map((s) => s.id)).size).toBe(2)
  })

  it('one service’s prices from several page groups are joined the same way', () => {
    const one = (line: string) => ({ pricing: { pricingModel: 'fixed' as const, unitType: null, baseFee: 0, minimumCharge: 0, workSteps: [{ id: 'step_1', name: line, description: line, costType: 'fixed' as const, defaultCost: 10, optional: false }], addOns: [], siteVisit: { alwaysRecommend: false, confidenceBelowPct: 60, estimateAbove: 1000 } }, suggestedFields: [], expectedSignals: [] })
    const merged = mergePricing([one('A'), one('B'), one('A')])
    expect(merged.pricing.workSteps.map((s) => s.name)).toEqual(['A', 'B'])
    expect(new Set(merged.pricing.workSteps.map((s) => s.id)).size).toBe(2)
  })
})

describe('T-222 item 4: every task says its thinking level', () => {
  it('no task of the registry is without one: a level, or "default" in so many words', () => {
    for (const task of AI_TASKS) expect(taskThinkingSetting(task), `ai-models.json: tasks.${task}.thinkingLevel`).not.toBeNull()
  })

  it('a task left on "default" on purpose sends no level; a level is sent only to a model that accepts it', () => {
    expect(taskThinkingSetting('extraction_pass')).toBe('default')
    expect(resolveThinkingLevel('extraction_pass', 'gemini-3.8-flash')).toBeNull()
    expect(taskThinkingSetting('compile')).not.toBe('default')
    expect(resolveThinkingLevel('compile', 'gemini-3.8-flash')).toBe(taskThinkingSetting('compile'))
    expect(resolveThinkingLevel('compile', 'a-model-with-no-levels')).toBeNull()
    // the deployment's own override still wins, and "default" clears it
    expect(resolveThinkingLevel('compile', 'gemini-3.8-flash', { AI_THINKING_COMPILE: 'high' })).toBe('high')
    expect(resolveThinkingLevel('compile', 'gemini-3.8-flash', { AI_THINKING_COMPILE: 'default' })).toBeNull()
  })

  it('the one retry of a timed-out call uses the fastest level the model accepts', () => {
    expect(fastestThinkingLevel('gemini-3.8-flash')).toBe('low')
    expect(fastestThinkingLevel('a-model-with-no-levels')).toBeNull()
  })
})

describe('T-222 items 2 and 3: the job, as the page and the worker agree on it', () => {
  it('a job still unfinished long after it was made is answered as failed, so no page waits for ever', () => {
    const now = Date.parse('2026-12-01T12:00:00Z')
    const made = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString()
    expect(settledStatus('working', made(1), now)).toBe('working')
    expect(settledStatus('queued', made(6), now)).toBe('queued')
    expect(settledStatus('working', made(8), now)).toBe('failed')
    expect(settledStatus('queued', made(8), now)).toBe('failed')
    expect(settledStatus('done', made(600), now)).toBe('done')
    expect(SETUP_JOB_LIMITS.pageGivesUpAfterMs).toBeLessThan(SETUP_JOB_LIMITS.lostAfterMs)
  })

  it('the worst case of one job fits inside what the page waits', () => {
    const rounds = Math.ceil(Math.max(SETUP_INPUT_LIMITS.maxSections, SETUP_INPUT_LIMITS.siteGroups, SETUP_INPUT_LIMITS.documentGroups) / SETUP_JOB_LIMITS.partsAtOnce)
    const worst = rounds * (SETUP_JOB_LIMITS.callTimeoutMs + SETUP_JOB_LIMITS.retryTimeoutMs) + 50_000
    expect(worst).toBeLessThan(SETUP_JOB_LIMITS.pageGivesUpAfterMs)
    expect(SETUP_JOB_LIMITS.pollEveryMs).toBe(2000)
    expect(SETUP_JOB_LIMITS.keepDays).toBe(7)
  })

  it('the steps follow the clock and hold on the last one', () => {
    expect(setupJobStep('compile', 0)).toBe('Reading your prices…')
    expect(setupJobStep('compile', 9_000)).toBe('Making questions…')
    expect(setupJobStep('compile', 600_000)).toBe('Checking…')
    expect(setupJobStep('site_services', 0)).toBe('Reading your website…')
  })

  it('every sentence a failed job can show is plain: no error text, no code, and it says what to do', () => {
    for (const [code, message] of Object.entries(SETUP_JOB_MESSAGES)) {
      expect(message, code).toMatch(/[.]$/)
      expect(message, code).not.toMatch(/error|exception|undefined|null|JSON|token|timeout|\d{3}/i)
      expect(message, code).toMatch(/try|check/i)
    }
  })

  it('a queue message is a setup job only with a job id and a business id', () => {
    expect(isSetupQueueJob({ kind: 'setup_job', jobId: 'sjob_abc123', tenantId: 'tnt_abc123' })).toBe(true)
    expect(isSetupQueueJob({ kind: 'setup_job', jobId: 'sjob_abc123' })).toBe(false)
    expect(isSetupQueueJob({ kind: 'support_sort', id: 'x' })).toBe(false)
    expect(isSetupQueueJob({ quoteId: 'qte_1', tenantId: 'tnt_abc123' })).toBe(false)
  })
})

describe('T-222 item 10: the business’s own words are kept with the service', () => {
  it('a pricing source is saved as given, bounded, and nothing else rides along', () => {
    const typed = cleanPricingSource({ kind: 'typed', text: '4 per window, minimum 45', at: '2026-12-01T10:00:00.000Z', compiled: false, extra: 'x' })
    expect(typed).toEqual({ kind: 'typed', text: '4 per window, minimum 45', at: '2026-12-01T10:00:00.000Z', compiled: false })
    expect(cleanPricingSource({ kind: 'typed', text: '   ' })).toBeNull()
    expect(cleanPricingSource({ kind: 'website', url: 'https://example.test', pages: ['https://example.test/a', 5], compiled: true })).toMatchObject({ kind: 'website', pages: ['https://example.test/a'], compiled: true })
    expect(cleanPricingSource({ kind: 'document', assetId: 'ast_1', fileName: 'prices.pdf' })).toMatchObject({ kind: 'document', assetId: 'ast_1', compiled: false })
    expect(cleanPricingSource({ kind: 'spreadsheet' })).toBeNull()
    expect(cleanPricingSource(null)).toBeNull()
    expect(cleanPricingSource({ kind: 'typed', text: 'x'.repeat(30_000) })!.text).toHaveLength(SETUP_INPUT_LIMITS.descriptionChars)
  })

  it('setup sends the words with the service, with or without prices made from them, and the save writes them', () => {
    const draft = { scope: { included: [], excluded: [], assumptions: [] }, media: { minPhotos: 1, maxPhotos: 8, photoGuidance: '' }, pricing: { pricingModel: 'fixed', unitType: null, baseFee: 0, minimumCharge: 45, workSteps: [], addOns: [], siteVisit: { alwaysRecommend: false, confidenceBelowPct: 60, estimateAbove: 1000 } }, expectedSignals: [], suggestedFields: [] } as never
    const skipped: DraftService = { name: 'A made-up service', description: '', draft, addons: [], multipliers: [], selected: true, told: { kind: 'typed', text: '4 per window, minimum 45', at: '2026-12-01T10:00:00.000Z', compiled: false } }
    const payload = servicePayload(skipped, 'req_0123456789abcdef')
    expect(payload.pricingSource).toEqual(skipped.told)
    expect(payload.createKey).toBe('req_0123456789abcdef')
    const row = serviceInsertRow('tnt_made_up', payload as never)
    expect(row).toMatchObject({ pricing_source_json: skipped.told, create_key: 'req_0123456789abcdef' })
    // a service with no words keeps no empty source, and no key
    expect(serviceInsertRow('tnt_made_up', { name: 'x' })).not.toHaveProperty('pricing_source_json')
    expect(serviceInsertRow('tnt_made_up', { name: 'x' })).not.toHaveProperty('create_key')
  })

  it('accepting a compile keeps the words it was made from, and the flat-price tick', () => {
    const svc = { name: 'x', description: '', draft: {} as never, addons: [], multipliers: [] }
    const told = { kind: 'typed' as const, text: 'one price, 95', at: '2026-12-01T10:00:00.000Z', compiled: true }
    const out = applyCompile(svc, { updatedConfig: { pricing: { baseFee: 95 } } as never, addons: [], multipliers: [], flatPriceConfirmed: true }, told)
    expect(out).toMatchObject({ told, flatPriceConfirmed: true })
    expect(pricingRulesRow('tnt_x', 'svc_x', servicePayload({ ...out, draft: { scope: { included: [], excluded: [], assumptions: [] }, media: {}, pricing: { baseFee: 95, minimumCharge: 0, workSteps: [] }, expectedSignals: [] } as never }) as never).rules_json).toMatchObject({ baseFee: 95, flatPriceConfirmed: true })
  })

  it('"information only" reaches the customer’s form config, so the worker and the form read the same decision', () => {
    const row = widgetConfigRow('tnt_x', 'svc_x', { name: 'x', suggestedFields: [{ fieldId: 'size', label: 'Size', type: 'dropdown', required: false, options: ['S', 'L'], infoOnly: true }] })
    expect(row!.config_json.fields[0]).toMatchObject({ fieldId: 'size', infoOnly: true })
  })
})

describe('T-222: the same rules hold for every template', () => {
  it('every service of every template has a working price and no question or line that does not match', () => {
    for (const pack of listPacks()) {
      for (const service of pack.services) {
        const readiness = serviceReadiness({
          rules: { baseFee: service.draft.pricing.baseFee, minimumCharge: service.draft.pricing.minimumCharge, multipliers: service.multipliers ?? [] },
          workSteps: service.draft.pricing.workSteps,
          fields: service.draft.suggestedFields,
          expectedSignals: service.draft.expectedSignals,
        })
        expect(readiness, `${pack.name}: ${service.name}`).toEqual({ state: 'ready', priced: true, problem: null, undecided: [] })
      }
    }
  })

  it('no template leaves a question that decides a price optional: saving one changes nothing about what must be answered', () => {
    for (const pack of listPacks()) {
      for (const service of pack.services) {
        const out = requireDrivingQuestions({ workSteps: service.draft.pricing.workSteps, fields: service.draft.suggestedFields, multipliers: service.multipliers ?? [], expectedSignals: service.draft.expectedSignals })
        expect(out.changed, `${pack.name}: ${service.name}`).toEqual([])
      }
    }
  })

  it('the templates that are a menu (a price list of counts) are these, and only these: a service priced by a choice is not', () => {
    const menus: string[] = []
    for (const pack of listPacks()) for (const service of pack.services) {
      if (menuQuestions({ workSteps: service.draft.pricing.workSteps, fields: service.draft.suggestedFields }).length > 0) menus.push(`${pack.id} / ${service.name}`)
    }
    // A new template listed here asks its customer for "at least one of" its counts: add it knowingly.
    // T-224: five of the new templates are price lists by count too (jobs, plants, trees by height, stumps by width)
    expect(menus).toEqual([
      'plumbing-fixtures-us / Fixture Replacement',
      'handyman-us / Small Jobs',
      'landscaping-us / Planting',
      'tree-care-us / Tree Trimming',
      'tree-care-us / Tree Removal',
      'tree-care-us / Stump Grinding',
    ])
  })
})

describe('T-222: a service’s questions are looked for wherever they are kept', () => {
  it('the editor’s list, the service’s own row of the form’s settings, and the business-wide row (unscoped, or scoped to this service)', async () => {
    const { questionsOf } = await import('@/lib/service-fields')
    const q = (fieldId: string, extra: Record<string, unknown> = {}) => ({ fieldId, label: fieldId, type: 'number', ...extra })
    const all = questionsOf('svc_1', [q('a')], { own: [q('a', { label: 'the form’s copy' }), q('b')], shared: [q('c'), q('d', { serviceId: 'svc_1' }), q('e', { serviceId: 'svc_2' })] })
    expect(all.map((f) => f.fieldId)).toEqual(['a', 'b', 'c', 'd'])
    expect(all[0]!.label).toBe('a') // the editor's copy wins
    expect(questionsOf(null, null, {})).toEqual([])
    // so a line whose question is in the business-wide row is not called broken
    const line = step({ id: 'x', name: 'Each', costType: 'per_unit', defaultCost: 5, quantitySource: { type: 'form_field', fieldId: 'c' } })
    expect(serviceReadiness({ rules: {}, workSteps: [line], fields: all }).state).toBe('ready')
    expect(serviceReadiness({ rules: {}, workSteps: [line], fields: [q('a')] }).state).toBe('check_questions')
  })
})
