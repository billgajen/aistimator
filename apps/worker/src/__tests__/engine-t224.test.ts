/**
 * T-224, part F1: the open estimate findings of the 30 Nov review that live in the rules engine.
 *
 *   1  credits can take a price to zero, never below (and tax is never negative)
 *   2  a number that arrives as text switches a line on, as it already prices one
 *   3  the customer's own form quantity wins over a number the AI read in their note (AD-002)
 *   4  the trace of a second adjustment shows the sum that was done; the prices are unchanged
 *   5  tax: the rate has no floating-point dust, the amount rounds a half penny up
 *   6  no list of trade words decides whether an add-on applies
 *   7  "< 7 days" is not "> 7 days"; a condition on a yes/no answer is met only by a yes or a no
 *   8  a line priced at one unit because its quantity was never given can be told apart
 *
 * Every price here comes from the rules in the test, never from a number typed as the expected
 * answer without its sum beside it.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { cleanTaxPercent, compareAnswerValue, isQuestionWorthAsking, taxAmountOn, taxRatePercent, yesOrNo, type ExtractedSignalsV2, type WorkStepConfig } from '@qolumns/shared'
import {
  CREDIT_LIMIT_LABEL,
  CREDIT_LIMIT_STEP_ID,
  calculatePricingWithTrace,
  creditsOverPriceReason,
  pricedAtPlaceholder,
  type FormAnswer,
  type PricingRules,
  type TaxConfig,
} from '../pricing'
import type { ExtractedSignals } from '../ai/signals'

const signals = (over: Partial<ExtractedSignals> = {}): ExtractedSignals => ({
  category: 'test',
  materials: [],
  condition: { rating: 'good' },
  complexity: { level: 'medium', factors: [] },
  access: { difficulty: 'easy' },
  observations: [],
  warnings: [],
  confidence: 0.9,
  siteVisitRecommended: false,
  ...over,
})

const structured = (list: ExtractedSignalsV2['signals'] = []): ExtractedSignalsV2 => ({
  extractedAt: '2026-12-01T00:00:00.000Z',
  overallConfidence: 0.95,
  signals: list,
  complexity: { level: 'medium', factors: [] },
  siteVisitRecommended: false,
  lowConfidenceSignals: [],
})

const noTax: TaxConfig = { enabled: false, rate: 0, label: 'Tax' }
const tax = (rate: number): TaxConfig => ({ enabled: true, rate, label: 'Tax' })

const step = (over: Partial<WorkStepConfig> & Pick<WorkStepConfig, 'id' | 'costType' | 'defaultCost'>): WorkStepConfig => ({
  name: `Line ${over.id}`,
  description: '',
  optional: false,
  ...over,
})

const rules = (over: Partial<PricingRules> = {}): PricingRules => ({ baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], ...over })

const price = (r: PricingRules, answers: FormAnswer[] = [], taxConfig: TaxConfig = noTax, opts: { signals?: ExtractedSignals; structured?: ExtractedSignalsV2; quantity?: number; description?: string; serviceName?: string; scope?: string[] } = {}) =>
  calculatePricingWithTrace(
    r,
    opts.signals ?? signals(),
    opts.structured ?? structured(),
    answers,
    taxConfig,
    'USD',
    opts.quantity !== undefined ? { quantity: opts.quantity } : undefined,
    opts.description !== undefined ? { projectDescription: opts.description, formAnswers: answers } : undefined,
    undefined,
    opts.serviceName ? { name: opts.serviceName, scopeIncludes: opts.scope } : undefined
  )

const sumOf = (lines: Array<{ amount: number }>) => Math.round(lines.reduce((total, l) => total + l.amount, 0) * 100) / 100

// ---------------------------------------------------------------------------
describe('1. credits take a price to zero, never below', () => {
  // A fixed line of 100 and a credit of 150, no minimum charge, tax at 20%.
  const overCredited = () => rules({ workSteps: [step({ id: 'work', costType: 'fixed', defaultCost: 100 }), step({ id: 'credit', costType: 'credit', defaultCost: 150 })] })

  it('before: subtotal -50, tax -10, total -60. Now: 0, 0 and 0, and the result says by how much', () => {
    const { result, trace } = price(overCredited(), [], tax(20))
    expect(result.subtotal).toBe(0)
    expect(result.taxAmount).toBe(0)
    expect(result.total).toBe(0)
    // 150 of credit against 100 of price: 50 could not be taken off
    expect(result.creditsOverPrice).toEqual({ by: 50 })
    expect(trace.summary.total).toBe(0)
    expect(trace.summary.taxAmount).toBe(0)
  })

  it('the lines stay as the business configured them, and still add up to the subtotal', () => {
    const { result, trace } = price(overCredited(), [], tax(20))
    expect(result.breakdown.map((l) => [l.label, l.amount])).toEqual([
      ['Line work', 100],
      ['Line credit', -150],
      [CREDIT_LIMIT_LABEL, 50],
    ])
    expect(sumOf(result.breakdown)).toBe(result.subtotal)
    const entry = trace.trace.find((t) => t.id === CREDIT_LIMIT_STEP_ID)
    expect(entry).toMatchObject({ type: 'work_step', amount: 50, runningTotal: 0 })
    // the summary's parts still add up to the total before tax
    expect(trace.summary.baseFee + trace.summary.workStepsTotal + trace.summary.addonsTotal + trace.summary.multiplierAdjustment).toBe(0)
  })

  it('a credit smaller than the price is untouched: no entry, no flag (100 - 30 = 70, tax 14, total 84)', () => {
    const { result } = price(rules({ workSteps: [step({ id: 'work', costType: 'fixed', defaultCost: 100 }), step({ id: 'credit', costType: 'credit', defaultCost: 30 })] }), [], tax(20))
    expect(result.subtotal).toBe(70)
    expect(result.taxAmount).toBe(14)
    expect(result.total).toBe(84)
    expect(result.creditsOverPrice).toBeUndefined()
    expect(result.breakdown.some((l) => l.label === CREDIT_LIMIT_LABEL)).toBe(false)
  })

  it('a credit that takes the price to exactly zero is not "more than the price"', () => {
    const { result } = price(rules({ workSteps: [step({ id: 'work', costType: 'fixed', defaultCost: 100 }), step({ id: 'credit', costType: 'credit', defaultCost: 100 })] }), [], tax(20))
    expect(result.total).toBe(0)
    expect(result.creditsOverPrice).toBeUndefined()
  })

  it('with a minimum charge nothing changes: the minimum already brought the price back up (as before T-224)', () => {
    const { result } = price({ ...overCredited(), minimumCharge: 80 }, [], tax(20))
    // lines -50, minimum 80: topped up by 130; tax 16; total 96
    expect(result.subtotal).toBe(80)
    expect(result.taxAmount).toBe(16)
    expect(result.total).toBe(96)
    expect(result.creditsOverPrice).toBeUndefined()
    expect(result.breakdown.find((l) => l.kind === 'minimum')).toMatchObject({ amount: 130, minimumCharge: 80 })
    expect(result.breakdown.some((l) => l.label === CREDIT_LIMIT_LABEL)).toBe(false)
  })

  it('a credit listed BEFORE the lines it offsets is not cut short: only the final figure is held at zero', () => {
    const { result } = price(rules({ workSteps: [step({ id: 'credit', costType: 'credit', defaultCost: 60 }), step({ id: 'work', costType: 'fixed', defaultCost: 100 })] }))
    expect(result.subtotal).toBe(40)
    expect(result.creditsOverPrice).toBeUndefined()
  })

  it('interval pricing obeys the same floor: the low end of a range is priced by the same function', () => {
    // 4 per unit of a measured size, less a credit of 100. Best 40 units, low 20, high 60.
    const banded = rules({
      workSteps: [
        step({ id: 'area', costType: 'per_unit', defaultCost: 4, unitLabel: 'units', quantitySource: { type: 'ai_signal', signalKey: 'size' } }),
        step({ id: 'credit', costType: 'credit', defaultCost: 100 }),
      ],
    })
    const at = (value: number) => price(banded, [], tax(10), { structured: structured([{ key: 'size', value, confidence: 0.7, source: 'vision' }]) }).result
    // low: 80 - 100 = -20 → 0, and flagged
    expect(at(20)).toMatchObject({ subtotal: 0, taxAmount: 0, total: 0, creditsOverPrice: { by: 20 } })
    // best: 160 - 100 = 60, tax 6
    expect(at(40)).toMatchObject({ subtotal: 60, taxAmount: 6, total: 66 })
    expect(at(40).creditsOverPrice).toBeUndefined()
    // high: 240 - 100 = 140, tax 14
    expect(at(60)).toMatchObject({ subtotal: 140, taxAmount: 14, total: 154 })
  })

  it('any line that takes more off than there is obeys it, not only a credit line (an add-on with a price below zero)', () => {
    const r = rules({ baseFee: 40, addons: [{ id: 'off', label: 'Money off', price: -75 }] })
    const { result } = price(r, [{ fieldId: 'off', value: true }], tax(20))
    expect(result).toMatchObject({ subtotal: 0, taxAmount: 0, total: 0, creditsOverPrice: { by: 35 } })
    expect(sumOf(result.breakdown)).toBe(0)
  })

  it('the sentence for the business names the amount, and tells it what to do', () => {
    const sentence = creditsOverPriceReason('$50.00')
    expect(sentence).toContain('$50.00 more than everything else')
    expect(sentence).toContain('no price was sent')
    expect(sentence).toMatch(/then approve\.$/)
    expect(sentence).not.toMatch(/[—–]/)
  })
})

// ---------------------------------------------------------------------------
describe('2. a number that arrives as text', () => {
  // An optional line with no trigger of its own is switched on by its quantity (the "smart default").
  const optionalByCount = () =>
    rules({
      workSteps: [
        step({ id: 'visit', costType: 'fixed', defaultCost: 60 }),
        step({ id: 'extra', costType: 'per_unit', defaultCost: 4, optional: true, unitLabel: 'metres', quantitySource: { type: 'form_field', fieldId: 'extra_metres' } }),
      ],
    })

  it('"50" switches the line on and prices it: 60 + 50 x 4 = 260 (before: the line was skipped, 60)', () => {
    const { result, trace } = price(optionalByCount(), [{ fieldId: 'extra_metres', value: '50' }])
    expect(result.subtotal).toBe(260)
    expect(trace.trace.find((t) => t.id === 'extra')).toMatchObject({ amount: 200, quantitySource: 'form_field', quantityTrusted: true })
  })

  it('"2,400" is 2400: 60 + 2400 x 4 = 9660', () => {
    expect(price(optionalByCount(), [{ fieldId: 'extra_metres', value: '2,400' }]).result.subtotal).toBe(9660)
  })

  it('the same answer as a number gives the same price as before', () => {
    expect(price(optionalByCount(), [{ fieldId: 'extra_metres', value: 50 }]).result.subtotal).toBe(260)
  })

  it('words, an empty answer, zero and no answer still switch nothing on', () => {
    for (const value of ['some', '', '0', 0]) {
      expect(price(optionalByCount(), [{ fieldId: 'extra_metres', value }]).result.subtotal).toBe(60)
    }
    expect(price(optionalByCount(), []).result.subtotal).toBe(60)
  })

  it('a credit counted by a text answer is given: 200 - 2 x 30 = 140 (before: no credit, 200)', () => {
    const r = rules({
      workSteps: [
        step({ id: 'work', costType: 'fixed', defaultCost: 200 }),
        step({ id: 'credit', costType: 'credit', defaultCost: 30, quantitySource: { type: 'form_field', fieldId: 'returned' } }),
      ],
    })
    expect(price(r, [{ fieldId: 'returned', value: '2' }]).result.subtotal).toBe(140)
    expect(price(r, [{ fieldId: 'returned', value: 2 }]).result.subtotal).toBe(140)
    expect(price(r, []).result.subtotal).toBe(200)
  })

  it('a reading the model returned as text switches a line on too', () => {
    const r = rules({
      workSteps: [step({ id: 'extra', costType: 'per_unit', defaultCost: 5, optional: true, unitLabel: 'units', quantitySource: { type: 'ai_signal', signalKey: 'count' } })],
    })
    const read = structured([{ key: 'count', value: '12' as unknown as number, confidence: 0.8, source: 'vision' }])
    expect(price(r, [], noTax, { structured: read }).result.subtotal).toBe(60)
  })
})

// ---------------------------------------------------------------------------
describe('3. the form quantity wins over a number read in the note (AD-002)', () => {
  // The older per-unit model: 100 a unit, the quantity asked by the form's own quantity question.
  const perUnit = () => rules({ measurementModel: { type: 'per_unit', unit: 'item', pricePerUnit: 100 } as PricingRules['measurementModel'] })

  it('form 3, note read as 5: priced on 3 (before: 5, so 500)', () => {
    const { result, trace } = price(perUnit(), [], noTax, { signals: signals({ customerStatedQuantity: 5 }), quantity: 3 })
    expect(result.subtotal).toBe(300)
    expect(trace.trace.find((t) => t.type === 'measurement')?.signalsUsed).toContainEqual({ key: 'source', value: 'form' })
  })

  it('no form quantity: the number in the note is used, as before', () => {
    const { result, trace } = price(perUnit(), [], noTax, { signals: signals({ customerStatedQuantity: 5 }) })
    expect(result.subtotal).toBe(500)
    expect(trace.trace.find((t) => t.type === 'measurement')?.signalsUsed).toContainEqual({ key: 'source', value: 'customer_notes' })
  })

  it('neither: what the photos showed, as before', () => {
    const fromPhotos = signals({ dimensions: { type: 'count', value: 4, unit: 'items', isEstimate: true } as ExtractedSignals['dimensions'] })
    expect(price(perUnit(), [], noTax, { signals: fromPhotos }).result.subtotal).toBe(400)
  })

  it('"using customer\'s count" is said only when the note\'s count was the one used', () => {
    const both = signals({ customerStatedQuantity: 5, dimensions: { type: 'count', value: 4, unit: 'items', isEstimate: true } as ExtractedSignals['dimensions'] })
    expect(price(perUnit(), [], noTax, { signals: both }).result.notes.some((n) => n.includes("using customer's count"))).toBe(true)
    expect(price(perUnit(), [], noTax, { signals: both, quantity: 3 }).result.notes.some((n) => n.includes("using customer's count"))).toBe(false)
  })
})

// ---------------------------------------------------------------------------
describe('4. adjustments: the prices are unchanged, the trace shows the sum that was done', () => {
  const twoAdjustments = () =>
    rules({
      baseFee: 1000,
      multipliers: [
        { when: { fieldId: 'a', operator: 'equals', equals: 'yes' }, multiplier: 1.2 },
        { when: { fieldId: 'b', operator: 'equals', equals: 'yes' }, multiplier: 1.1 },
      ],
    })
  const both: FormAnswer[] = [{ fieldId: 'a', value: 'yes' }, { fieldId: 'b', value: 'yes' }]

  it('two adjustments still apply one after the other: 1000 x 1.2 = 1200, x 1.1 = 1320', () => {
    const { result } = price(twoAdjustments(), both)
    expect(result.subtotal).toBe(1320)
    expect(result.breakdown.map((l) => l.amount)).toEqual([1000, 200, 120])
  })

  it('the second adjustment\'s sum starts from the price it multiplied (before: "1000 × 1.1 = 1320")', () => {
    const { trace } = price(twoAdjustments(), both)
    const sums = trace.trace.filter((t) => t.type === 'multiplier').map((t) => t.calculation)
    expect(sums).toEqual(['1000 × 1.2 = 1200', '1200 × 1.1 = 1320'])
  })

  it('one adjustment reads exactly as before', () => {
    const { trace } = price(twoAdjustments(), [{ fieldId: 'a', value: 'yes' }])
    expect(trace.trace.find((t) => t.type === 'multiplier')?.calculation).toBe('1000 × 1.2 = 1200')
  })

  it('two rules on the job total whose conditions both hold both apply: each is its own rule (left as it is, see the notes)', () => {
    const tiers = rules({
      baseFee: 6000,
      multipliers: [
        { when: { subject: 'subtotal', operator: 'gt', value: 1000 }, multiplier: 0.95 },
        { when: { subject: 'subtotal', operator: 'gt', value: 5000 }, multiplier: 0.9 },
      ],
    })
    // 6000 x 0.95 = 5700, still over 5000, x 0.9 = 5130
    expect(price(tiers).result.subtotal).toBe(5130)
  })
})

// ---------------------------------------------------------------------------
describe('5. tax: a clean rate, and a half penny rounds up', () => {
  it('the rate a quote keeps has no floating-point dust', () => {
    // what the worker passes for a stored rate of 0.07: 0.07 * 100
    expect(0.07 * 100).not.toBe(7)
    const { result, trace } = price(rules({ baseFee: 100 }), [], tax(0.07 * 100))
    expect(result.taxRate).toBe(7)
    expect(result.taxAmount).toBe(7)
    expect(trace.trace.find((t) => t.type === 'tax')?.calculation).toBe('100 × 7% = 7')
    expect(cleanTaxPercent(0.0725 * 100)).toBe(7.25)
    expect(taxRatePercent(0.0725)).toBe(7.25)
    expect(taxRatePercent(0.2)).toBe(20)
    expect(taxRatePercent(0.08875)).toBe(8.875)
  })

  it('10% of 10.35 is 1.035, which is 1.04 (before: 1.03, total 11.38)', () => {
    // the old sum, as it was written in the engine
    expect(Math.round(10.35 * (10 / 100) * 100) / 100).toBe(1.03)
    const { result } = price(rules({ baseFee: 10.35 }), [], tax(10))
    expect(result.taxAmount).toBe(1.04)
    expect(result.total).toBe(11.39)
  })

  it('the amount is exact for every subtotal: pennies times the rate, a half rounded up', () => {
    const exact = (pennies: number, thousandths: number) => {
      const product = BigInt(pennies) * BigInt(thousandths)
      const per = 100000n
      return Number(product / per + ((product % per) * 2n >= per ? 1n : 0n)) / 100
    }
    for (const rate of [5, 6.25, 7, 7.25, 7.5, 8.25, 8.875, 10, 15, 20, 25]) {
      for (let pennies = 1; pennies <= 200000; pennies += 7) {
        const got = taxAmountOn(pennies / 100, rate)
        if (got !== exact(pennies, Math.round(rate * 1000))) throw new Error(`${pennies / 100} at ${rate}%: ${got}`)
      }
    }
  })

  it('at 20%, 8% and 8.25% nothing changes at all: the old sum and the new agree on every subtotal to 2,000.00', () => {
    for (const rate of [20, 8, 8.25]) {
      for (let pennies = 1; pennies <= 200000; pennies++) {
        const amount = pennies / 100
        const old = Math.round(amount * (rate / 100) * 100) / 100
        if (taxAmountOn(amount, rate) !== old) throw new Error(`${amount} at ${rate}%`)
      }
    }
  })

  it('where the old sum differed, it was always one penny short of the half-up answer, never over', () => {
    let changed = 0
    for (let pennies = 1; pennies <= 200000; pennies++) {
      const amount = pennies / 100
      const old = Math.round(amount * (10 / 100) * 100) / 100
      const now = taxAmountOn(amount, 10)
      if (now === old) continue
      changed++
      expect(Math.round((now - old) * 100)).toBe(1)
      // only where the tax falls exactly on a half penny
      expect(pennies % 10).toBe(5)
    }
    expect(changed).toBeGreaterThan(0)
    expect(changed).toBeLessThan(2000)
  })

  it('tax is never below zero, and no rate or no tax means none', () => {
    expect(taxAmountOn(-50, 20)).toBe(0)
    expect(taxAmountOn(100, -5)).toBe(0)
    expect(taxAmountOn(100, 0)).toBe(0)
    expect(taxAmountOn(0, 20)).toBe(0)
    expect(price(rules({ baseFee: 100 }), [], { enabled: false, rate: 20, label: 'Tax' }).result).toMatchObject({ taxAmount: 0, total: 100 })
    expect(price(rules({ baseFee: 100 }), [], { enabled: false, rate: 20, label: 'Tax' }).result.taxRate).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
describe('6. no list of trade words decides whether an add-on applies', () => {
  const engine = readFileSync(path.join(__dirname, '..', 'pricing', 'rules-engine.ts'), 'utf8')

  it('the engine holds no keyword table and no "covered by the service" filter', () => {
    expect(engine).not.toMatch(/function getAddonKeyword\(/)
    expect(engine).not.toMatch(/function isAddonCoveredByService\(/)
    expect(engine).not.toMatch(/\['paint', 'scratch'/)
  })

  it('an add-on the business gave a trigger is applied when the trigger is met, whatever its id spells', () => {
    // Before: the id holds "coat", the service's scope holds "coat", so the add-on was dropped.
    const r = rules({ baseFee: 100, addons: [{ id: 'third_coat', label: 'Third layer', price: 45, triggerKeywords: ['third layer'] }] })
    const { result } = price(r, [], noTax, { description: 'Please add a third layer on the back wall', serviceName: 'Wall finishing', scope: ['Two coats on every wall'] })
    expect(result.subtotal).toBe(145)
    expect(result.recommendedAddons?.map((a) => a.id)).toEqual(['third_coat'])
  })

  it('an id with none of those words behaves exactly as before', () => {
    const r = rules({ baseFee: 100, addons: [{ id: 'addon_1784561134841_0', label: 'Third layer', price: 45, triggerKeywords: ['third layer'] }] })
    expect(price(r, [], noTax, { description: 'Please add a third layer', serviceName: 'Wall finishing', scope: ['Two coats on every wall'] }).result.subtotal).toBe(145)
    expect(price(r, [], noTax, { description: 'Nothing else', serviceName: 'Wall finishing' }).result.subtotal).toBe(100)
  })
})

// ---------------------------------------------------------------------------
describe('7. comparing an answer with a condition', () => {
  it('"< 7 days" is not "> 7 days" (before: equal)', () => {
    expect(compareAnswerValue('> 7 days', 'equals', '< 7 days')).toBe(false)
    expect(compareAnswerValue('< 7 days', 'equals', '< 7 days')).toBe(true)
    expect(compareAnswerValue('>_7_days', 'equals', '< 7 days')).toBe(false)
  })

  it('the format differences that were read as the same answer still are (T-126 FIX-3)', () => {
    expect(compareAnswerValue('urgent_(<7_days)', 'equals', 'Urgent (<7 days)')).toBe(true)
    expect(compareAnswerValue('urgent_(<_7_days)', 'equals', 'Urgent (<7 days)')).toBe(true)
    expect(compareAnswerValue('closet_/_interior_room', 'equals', 'Closet / Interior Room')).toBe(true)
    expect(compareAnswerValue('high_(9_ft_or_more)', 'equals', 'High (9 ft or more)')).toBe(true)
    // an answer that arrives without the sign is still the option that carries one
    expect(compareAnswerValue('urgent_7_days', 'equals', 'Urgent (<7 days)')).toBe(true)
  })

  it('a rush charge on "< 7 days" is not charged to a customer who answered "> 7 days"', () => {
    const r = rules({ baseFee: 200, multipliers: [{ when: { fieldId: 'when', operator: 'equals', equals: '< 7 days' }, multiplier: 1.25 }] })
    // before: 250 for both answers
    expect(price(r, [{ fieldId: 'when', value: '> 7 days' }]).result.subtotal).toBe(200)
    expect(price(r, [{ fieldId: 'when', value: '< 7 days' }]).result.subtotal).toBe(250)
  })

  it('yesOrNo reads a plain yes or no, in any case, and nothing else', () => {
    for (const yes of [true, 1, 'true', 'TRUE', 'Yes', ' yes ', 'Yes.', 'y', 'yeah', 'yep', '1', 'on']) expect(yesOrNo(yes)).toBe(true)
    for (const no of [false, 0, 'false', 'No', 'NO ', 'No.', 'n', 'nope', '0', 'off']) expect(yesOrNo(no)).toBe(false)
    for (const neither of ['', 'not sure', 'maybe', 'Monthly contract', 'no stairs at the front', 2, null, undefined, ['yes']]) expect(yesOrNo(neither)).toBeNull()
  })

  it('a condition on "no" is met by a no, and no longer by any text that is not a yes', () => {
    expect(compareAnswerValue('No', 'equals', false)).toBe(true)
    expect(compareAnswerValue('false', 'equals', false)).toBe(true)
    expect(compareAnswerValue('not sure', 'equals', false)).toBe(false) // before: true
    expect(compareAnswerValue('', 'equals', false)).toBe(false) // before: true
    expect(compareAnswerValue('y', 'equals', false)).toBe(false) // before: true, for a yes
    expect(compareAnswerValue('y', 'equals', true)).toBe(true) // before: false
    expect(compareAnswerValue('Yes', 'equals', true)).toBe(true)
    expect(compareAnswerValue('true', 'equals', true)).toBe(true)
    expect(compareAnswerValue('not sure', 'equals', true)).toBe(false)
  })

  it('a tick is compared with what the condition says: a yes, a no, or neither', () => {
    expect(compareAnswerValue(true, 'equals', 'Yes')).toBe(true)
    expect(compareAnswerValue(false, 'equals', 'No')).toBe(true)
    expect(compareAnswerValue(false, 'equals', 'Yes')).toBe(false)
    expect(compareAnswerValue(true, 'equals', true)).toBe(true)
    expect(compareAnswerValue(false, 'equals', false)).toBe(true)
    expect(compareAnswerValue(true, 'equals', 1)).toBe(true)
    // before: an UNTICKED box "equalled" any word that was not a yes, so the rule ran inverted
    expect(compareAnswerValue(false, 'equals', 'Monthly contract')).toBe(false)
    expect(compareAnswerValue(true, 'equals', 'Monthly contract')).toBe(false)
    expect(compareAnswerValue(false, 'equals', undefined)).toBe(false)
  })

  it('a line charged "when the answer is no" is not charged for an answer that is neither', () => {
    const r = rules({
      workSteps: [
        step({ id: 'work', costType: 'fixed', defaultCost: 100 }),
        step({ id: 'carry', costType: 'fixed', defaultCost: 40, when: { fieldId: 'parking', operator: 'equals', equals: false } }),
      ],
    })
    expect(price(r, [{ fieldId: 'parking', value: false }]).result.subtotal).toBe(140)
    expect(price(r, [{ fieldId: 'parking', value: 'No' }]).result.subtotal).toBe(140)
    expect(price(r, [{ fieldId: 'parking', value: true }]).result.subtotal).toBe(100)
    expect(price(r, [{ fieldId: 'parking', value: 'Yes' }]).result.subtotal).toBe(100)
    expect(price(r, [{ fieldId: 'parking', value: 'not sure' }]).result.subtotal).toBe(100) // before: 140
  })

  it('numbers, lists and plain words compare as they did', () => {
    expect(compareAnswerValue('3', 'gt', 2)).toBe(true)
    expect(compareAnswerValue(3, 'equals', '3')).toBe(true)
    expect(compareAnswerValue(['a', 'B'], 'equals', 'b')).toBe(true)
    expect(compareAnswerValue('attic', 'equals', 'Attic')).toBe(true)
    expect(compareAnswerValue('Basement', 'equals', 'Attic')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
describe('8. a line priced at one unit because its quantity was never given', () => {
  // 2.50 a unit from a question the customer did not answer; a minimum charge of 150.
  const lowRate = () =>
    rules({
      minimumCharge: 150,
      workSteps: [step({ id: 'area', costType: 'per_unit', defaultCost: 2.5, unitLabel: 'units', quantitySource: { type: 'form_field', fieldId: 'area' } })],
    })

  it('the engine prices it at 1 and says so in the trace (unchanged): 1 x 2.50, topped up to 150', () => {
    const { result, trace } = price(lowRate(), [])
    expect(result.subtotal).toBe(150)
    expect(trace.trace.find((t) => t.id === 'area')).toMatchObject({ amount: 2.5, quantitySource: 'legacy_fallback', quantityTrusted: false })
  })

  it('the gap: the "worth asking" bar the pipeline applies to it does not ask for a rate this low', () => {
    // quote-processor.ts today: priceAtHigh = total + defaultCost * 9
    const total = price(lowRate(), []).result.total
    expect(isQuestionWorthAsking({ priceAtLow: total, priceAtHigh: total + 2.5 * 9, bestTotal: total }).ask).toBe(false)
    // while a rate of 85 is asked about
    expect(isQuestionWorthAsking({ priceAtLow: 85, priceAtHigh: 85 + 85 * 9, bestTotal: 85 }).ask).toBe(true)
  })

  it('pricedAtPlaceholder tells such a line apart, for the pipeline to ask about it whatever its rate', () => {
    const r = lowRate()
    const line = price(r, []).trace.trace.find((t) => t.id === 'area')!
    expect(pricedAtPlaceholder(line, r.workSteps![0])).toBe(true)
    // answered: not a placeholder
    const answered = price(r, [{ fieldId: 'area', value: 400 }]).trace.trace.find((t) => t.id === 'area')!
    expect(pricedAtPlaceholder(answered, r.workSteps![0])).toBe(false)
    // an answer that is not a number is not a quantity either
    const words = price(r, [{ fieldId: 'area', value: 'not sure' }]).trace.trace.find((t) => t.id === 'area')!
    expect(pricedAtPlaceholder(words, r.workSteps![0])).toBe(true)
  })

  it('a formula a part of which nobody gave is one too', () => {
    const r = rules({ workSteps: [step({ id: 'run', costType: 'per_unit', defaultCost: 3, unitLabel: 'units', quantitySource: { type: 'derived', formula: 'length * width' } })] })
    const line = price(r, [{ fieldId: 'length', value: 10 }]).trace.trace.find((t) => t.id === 'run')!
    expect(line.quantitySource).toBe('derived_unresolved')
    expect(pricedAtPlaceholder(line, r.workSteps![0])).toBe(true)
  })

  it('not a line with no quantity source of its own (the editor says it "defaults to 1"), nor a size the photos measure, nor any other kind of line', () => {
    const none = rules({ workSteps: [step({ id: 'each', costType: 'per_unit', defaultCost: 3, unitLabel: 'units' })] })
    expect(pricedAtPlaceholder(price(none, []).trace.trace.find((t) => t.id === 'each')!, none.workSteps![0])).toBe(false)
    const measured = rules({ workSteps: [step({ id: 'm', costType: 'per_unit', defaultCost: 3, unitLabel: 'units', quantitySource: { type: 'ai_signal', signalKey: 'size' } })] })
    expect(pricedAtPlaceholder(price(measured, []).trace.trace.find((t) => t.id === 'm')!, measured.workSteps![0])).toBe(false)
    expect(pricedAtPlaceholder({ type: 'base_fee' }, undefined)).toBe(false)
    expect(pricedAtPlaceholder({ type: 'work_step', quantitySource: 'legacy_fallback' }, null)).toBe(false)
  })
})
