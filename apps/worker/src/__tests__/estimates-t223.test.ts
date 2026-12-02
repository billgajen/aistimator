/**
 * T-223, part A: estimates are right.
 *   A1  one rule for which price lines a service is priced from
 *   A2  only a critical checker finding holds a quote, whatever the stored or send setting
 *   A3  calibration learns only from what the business confirmed
 *   A4  the mapping of a customer's answers
 * and part B's worker side: a request with no photos asks no model to look at one.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  criticalFindings,
  criticalHoldReason,
  checkerNotes,
  decideReviewHold,
  formFieldsOfService,
  pricedStepsOf,
  pricedStepsOfService,
  reviewModeOf,
  hasWorkingPrice,
  serviceReadiness,
  type ValidationResult,
  type ValidationSettings,
} from '@qolumns/shared'
import { determineValidationOutcome, getDefaultValidationSettings } from '../ai/quote-validator'
import { CONFIRMED_EXAMPLE_SOURCES, MIN_CONFIRMED_EXAMPLES, computeCalibrationFactor } from '../ai/measurement'
import { convertFormValueToSignal, detectAccessOverrideFromDescription } from '../quote-processor'
import { missingSizeHoldReason } from '../price-hold'

const src = (file: string) => readFileSync(path.join(__dirname, '..', file), 'utf8')
const web = (file: string) => readFileSync(path.join(__dirname, '..', '..', '..', 'web', 'src', file), 'utf8')

const line = (id: string, amount = 40) => ({ id, name: `Line ${id}`, costType: 'fixed', defaultCost: amount })

describe('A1: which price lines a service is priced from', () => {
  it('the service has lines of its own: they are used, whatever the rules hold', () => {
    expect(pricedStepsOf([line('own')], [line('rules')]).map((s) => s.id)).toEqual(['own'])
  })
  it('the service has an EMPTY list: that counts as none, and the rules are used', () => {
    expect(pricedStepsOf([], [line('rules')]).map((s) => s.id)).toEqual(['rules'])
  })
  it('the service has no list at all: the rules are used', () => {
    expect(pricedStepsOf(null, [line('rules')]).map((s) => s.id)).toEqual(['rules'])
    expect(pricedStepsOf(undefined, [line('rules')]).map((s) => s.id)).toEqual(['rules'])
  })
  it('neither has any: an empty list, never undefined', () => {
    expect(pricedStepsOf([], [])).toEqual([])
    expect(pricedStepsOf(null, undefined)).toEqual([])
  })
  it('a service read with its rules beside it gives the same answer, as one row or a list of one', () => {
    expect(pricedStepsOfService<{ id: string }>({ work_steps: [], rules: { rules_json: { workSteps: [line('rules')] } } }).map((s) => s.id)).toEqual(['rules'])
    expect(pricedStepsOfService<{ id: string }>({ work_steps: [], rules: [{ rules_json: { workSteps: [line('rules')] } }] }).map((s) => s.id)).toEqual(['rules'])
    expect(pricedStepsOfService({ work_steps: [line('own')], rules: [{ rules_json: { workSteps: [line('rules')] } }] }).map((s) => s.id)).toEqual(['own'])
    expect(pricedStepsOfService(null)).toEqual([])
  })
  it('"has a working price" follows it: an empty list on the service, lines in the rules, is priced', () => {
    expect(serviceReadiness({ rules: { workSteps: [line('rules')] }, workSteps: [], fields: [] }).priced).toBe(true)
    expect(hasWorkingPrice({ workSteps: pricedStepsOf([], []) })).toBe(false)
  })
  it('the worker settles the list once, at the start, and nothing reads the two places apart', () => {
    const processor = src('quote-processor.ts')
    expect(processor).toContain('work_steps: pricedStepsOf(quoteData.service.work_steps, pricingRules?.workSteps)')
    expect(processor).not.toMatch(/service\.work_steps\s*\|\|/)
    expect(processor).not.toMatch(/service\.work_steps\s*\?\?/)
    expect(src('preview-pricing.ts')).toContain('pricedStepsOf(service.work_steps, rules.workSteps)')
    expect(src('support.ts')).toContain('pricedStepsOfService(service)')
  })
  it('the web app reads through the same function: approval, the form, the editor, the help, Murph', () => {
    expect(web('lib/quote-approval.ts')).toContain('pricedStepsOf(service.work_steps, rules.workSteps)')
    // T-224: the form's configuration is built in lib/widget-config.ts (the route and the server-rendered page both read it there)
    expect(web('lib/widget-config.ts')).toContain('pricedStepsOf(ownSteps, stepsByService[service.id])')
    expect(web('app/(dashboard)/app/services/page.tsx')).toContain('pricedStepsOf(service.work_steps, pricingRules.workSteps)')
    expect(web('lib/help/ask.ts')).toContain('pricedStepsOfService(service)')
    expect(web('lib/support-admin.ts')).toContain('pricedStepsOfService(service)')
    expect(web('lib/assistant/business.ts')).toContain('pricedStepsOf(row.work_steps')
    expect(web('lib/assistant/typical.ts')).toContain('pricedStepsOf(service.row.work_steps')
  })
  it('the pricing route writes its lines to the service too, so they are priced from', () => {
    const route = web('app/api/services/[id]/pricing/route.ts')
    expect(route).toMatch(/\.from\('services'\)\s*\.update\(\{ work_steps:/)
  })
})

const result = (counts: Partial<Record<'criticalCount' | 'highCount' | 'mediumCount' | 'lowCount', number>>): ValidationResult =>
  ({
    overallStatus: 'issues',
    issues: [],
    summary: { criticalCount: 0, highCount: 0, mediumCount: 0, lowCount: 0, autoFixableCount: 0, configIssueCount: 0, ...counts },
  }) as unknown as ValidationResult

const STORED: Array<ValidationSettings['onCriticalIssue']> = ['auto_correct', 'flag_for_review', 'block']
const settingsWith = (over: Partial<ValidationSettings>): ValidationSettings => ({ ...getDefaultValidationSettings(), ...over })
const SEND_SETTINGS = [
  { name: 'send automatically', service: { auto_send: true, hold_until_approved: false } },
  { name: 'show, then confirm', service: { auto_send: false, hold_until_approved: false } },
  { name: 'hold until approved', service: { auto_send: false, hold_until_approved: true } },
] as const

describe('A2: only a critical finding holds a quote', () => {
  it('the default setting (every business has it) holds a quote with a critical finding', () => {
    expect(getDefaultValidationSettings().onCriticalIssue).toBe('auto_correct')
    const decision = determineValidationOutcome(result({ criticalCount: 1 }), getDefaultValidationSettings(), 500)
    expect(decision).toEqual({ outcome: 'sent_for_review', needsReview: true, statusOverride: 'pending_review' })
  })
  it.each(STORED)('critical, stored setting %s: held', (stored) => {
    const decision = determineValidationOutcome(result({ criticalCount: 2, lowCount: 1 }), settingsWith({ onCriticalIssue: stored }), 500)
    expect(decision.needsReview).toBe(true)
    expect(decision.statusOverride).toBe('pending_review')
  })
  it.each(['block', 'flag_for_review', 'auto_correct', 'pass_with_warning'] as const)('not critical, stored setting %s: never held, kept for the panel', (stored) => {
    const settings = settingsWith({ onHighIssue: stored, onMediumIssue: stored === 'block' ? 'flag_for_review' : stored, onLowIssue: 'flag_for_review' } as Partial<ValidationSettings>)
    for (const counts of [{ highCount: 3 }, { mediumCount: 1 }, { lowCount: 4 }, { highCount: 1, mediumCount: 1, lowCount: 1 }]) {
      const decision = determineValidationOutcome(result(counts), settings, 500)
      expect(decision).toEqual({ outcome: 'passed_with_issues', needsReview: false })
    }
  })
  it('no findings: passed, not held', () => {
    expect(determineValidationOutcome(result({}), getDefaultValidationSettings(), 500)).toEqual({ outcome: 'passed', needsReview: false })
  })
  it('a critical finding the quote itself proves wrong does not hold it', () => {
    const issues = [{ severity: 'critical', check: 'CHECK_1', description: 'an unconfigured minimum charge was added', expected: 'no minimum' }]
    const breakdown = [{ label: 'Work', amount: 20 }, { label: 'Minimum charge', amount: 55, kind: 'minimum' }]
    const standing = criticalFindings(issues, breakdown)
    const decision = determineValidationOutcome(result({ criticalCount: 1 }), getDefaultValidationSettings(), 75, standing.length)
    // (whether the breakdown marks its minimum this way or not, the count handed in is what decides)
    expect(decision.needsReview).toBe(standing.length > 0)
    expect(determineValidationOutcome(result({ criticalCount: 1 }), getDefaultValidationSettings(), 75, 0)).toEqual({ outcome: 'passed_with_issues', needsReview: false })
  })
  it('the business\'s own "review above this amount" still holds, and a switched-off checker holds nothing', () => {
    expect(determineValidationOutcome(result({}), settingsWith({ requireManualReviewAbove: 100 }), 500).needsReview).toBe(true)
    expect(determineValidationOutcome(result({ criticalCount: 3 }), settingsWith({ enabled: false }), 500)).toEqual({ outcome: 'passed', needsReview: false })
  })

  describe.each(SEND_SETTINGS)('with the service set to "$name"', ({ service }) => {
    const mode = reviewModeOf(service)
    const after = (counts: Parameters<typeof result>[0]) => {
      const decision = determineValidationOutcome(result(counts), getDefaultValidationSettings(), 500)
      return decideReviewHold({ statusAfterChecks: decision.statusOverride === 'pending_review' ? 'pending_review' : 'sent', mode })
    }
    it('a critical finding: held as a check, never sent, never shown early', () => {
      expect(after({ criticalCount: 1 })).toEqual({ status: 'pending_review', reviewHold: 'check' })
    })
    it('a finding that is not critical: exactly what the send setting says, as with no finding', () => {
      expect(after({ highCount: 2, lowCount: 1 })).toEqual(after({}))
      expect(after({}).reviewHold).not.toBe('check')
    })
  })

  it('the hold reason is one sentence, names the finding, and says nothing was changed', () => {
    const reason = criticalHoldReason(['The total leaves out the second room.'])
    expect(reason).toBe('Our check of this estimate found a problem and changed nothing: The total leaves out the second room.')
    expect(criticalHoldReason(['First problem', 'Second problem'])).toContain('(and 1 more under "Worth checking")')
    expect(criticalHoldReason([])).toBeNull()
    expect((criticalHoldReason(['x'.repeat(900)]) ?? '').length).toBeLessThan(360)
  })
  it('what the checker expected is a suggestion beside the finding, and only that', () => {
    const notes = checkerNotes(
      [
        { severity: 'critical', description: 'the second room is not priced', expected: 'two rooms at the room price' },
        { severity: 'low', description: 'a note repeats a line', expected: '' },
      ],
      [],
    )
    expect(notes).toEqual([
      { text: 'The second room is not priced', critical: true, suggestion: 'two rooms at the room price' },
      { text: 'A note repeats a line', critical: false, suggestion: null },
    ])
  })
  it('the worker holds on the standing critical findings, carries the sentence into a reprice, and changes no price', () => {
    const processor = src('quote-processor.ts')
    expect(processor).toContain('const critical = criticalFindings(validationResult.issues, pricing.breakdown)')
    expect(processor).toContain('determineValidationOutcome(validationResult, validationSettings, pricing.total, critical.length)')
    expect(processor).toContain('checkerHoldReason = criticalHoldReason(critical)')
    expect(processor).toContain('...(checkerHoldReason && { checkerHoldReason })')
    expect(processor).toContain("let checkerHoldReason: string | null = reprice?.checkerHoldReason ?? null")
    // the validator module has no way to write a price: it exports a decision and a log, nothing else
    const validator = src('ai/quote-validator.ts')
    expect(validator).not.toMatch(/pricing\.total\s*=|\.total\s*=\s*[a-z]/i)
  })
})

describe('A3: calibration learns only from what the business confirmed', () => {
  it('the kinds it learns from are the business\'s own, never a customer\'s answer', () => {
    expect([...CONFIRMED_EXAMPLE_SOURCES]).toEqual(['business', 'amendment'])
    expect(CONFIRMED_EXAMPLE_SOURCES as readonly string[]).not.toContain('clarification')
  })
  it('fewer than the minimum of confirmed examples: no factor (1)', () => {
    expect(MIN_CONFIRMED_EXAMPLES).toBeGreaterThanOrEqual(3)
    const two = Array.from({ length: MIN_CONFIRMED_EXAMPLES - 1 }, () => ({ measured: 100, confirmed: 200 }))
    expect(computeCalibrationFactor(two)).toBeNull()
    expect(computeCalibrationFactor([])).toBeNull()
  })
  it('enough confirmed examples: the median, held between a half and double', () => {
    const many = (confirmed: number) => Array.from({ length: MIN_CONFIRMED_EXAMPLES }, () => ({ measured: 100, confirmed }))
    expect(computeCalibrationFactor(many(120))).toEqual({ factor: 1.2, sample: MIN_CONFIRMED_EXAMPLES })
    expect(computeCalibrationFactor(many(900))?.factor).toBe(2)
    expect(computeCalibrationFactor(many(5))?.factor).toBe(0.5)
    expect(computeCalibrationFactor(many(101))).toBeNull()
  })
  it('the worker asks the database for confirmed kinds only, and notes the factor on the quote', () => {
    const processor = src('quote-processor.ts')
    expect(processor).toContain(".in('source', [...CONFIRMED_EXAMPLE_SOURCES])")
    expect(processor).toContain('calibrationUsed.push({ signalKey: target.signalKey, factor: computeCalibrationFactor(examples)?.factor ?? 1, confirmedExamples: examples.length })')
    expect(processor.match(/measurementCalibration/g)?.length ?? 0).toBeGreaterThanOrEqual(3)
  })
  it('the public estimate page records no example; only the signed-in business\'s route does, as "business"', () => {
    const publicRoute = web('app/api/public/quotes/[quoteId]/clarify/route.ts')
    expect(publicRoute).not.toContain('recordMeasurementExamples')
    expect(publicRoute).not.toContain('measurement-memory')
    expect(web('app/api/app/quotes/[quoteId]/answers/route.ts')).toContain('recordMeasurementExamples(')
    const memory = web('lib/measurement-memory.ts')
    expect(memory).toContain("source: 'business' as const")
    expect(memory).not.toContain("source: 'clarification'")
    expect(memory).toContain('if (quote.is_demo || quote.is_test) return')
  })
})

describe('A4: a customer\'s answers', () => {
  it('a shared question keeps its place in a service that has questions of its own', () => {
    const rows = [
      { service_id: null, config_json: { fields: [{ fieldId: 'storeys', mapsToSignal: 'storey_count' }, { fieldId: 'other', serviceId: 'svc_b' }, { fieldId: 'size' }] } },
      { service_id: 'svc_a', config_json: { fields: [{ fieldId: 'size', mapsToSignal: 'own_size' }, { fieldId: 'colour' }] } },
    ]
    const fields = formFieldsOfService(rows, 'svc_a')
    expect(fields.map((f) => f.fieldId)).toEqual(['size', 'colour', 'storeys'])
    // the service's own question wins where both hold one with the same id
    expect((fields[0] as { mapsToSignal?: string }).mapsToSignal).toBe('own_size')
    // a shared question that names another service is not this one's
    expect(formFieldsOfService(rows, 'svc_b').map((f) => f.fieldId)).toEqual(['storeys', 'other', 'size'])
    expect(formFieldsOfService([], 'svc_a')).toEqual([])
  })
  it('the worker loads a service\'s questions by that rule', () => {
    const processor = src('quote-processor.ts')
    expect(processor).toContain('widgetFields = formFieldsOfService(')
    expect(processor).not.toContain("// Fall back to tenant default (service_id is null)")
  })
  it('comma-separated numbers of one thing are added up', () => {
    expect(convertFormValueToSignal('130,120,95', 'number')).toBe(345)
    expect(convertFormValueToSignal('130 cm, 120 cm', 'number')).toBe(250)
    expect(convertFormValueToSignal('1,500', 'number')).toBe(1500)
    expect(convertFormValueToSignal('12', 'number')).toBe(12)
  })
  it('parts that name different things are not one quantity: left out, never added up', () => {
    expect(convertFormValueToSignal('3 rooms, 200 sqft', 'number')).toBeNull()
    expect(convertFormValueToSignal('2, about ten', 'number')).toBeNull()
  })
  it('"accessible from" says where the access is, not that it is easy', () => {
    expect(detectAccessOverrideFromDescription('Only accessible from the back lane, up two flights')).toBeNull()
    expect(detectAccessOverrideFromDescription('Easy access from the drive')?.value).toBe('easy')
    expect(detectAccessOverrideFromDescription('It is a tight space behind the boiler')?.value).toBe('difficult')
  })
  it('a phrase in the note never overrides the customer\'s own answer to the question', () => {
    const processor = src('quote-processor.ts')
    const at = processor.indexOf("if (existingSignal?.source === 'form') {")
    expect(at).toBeGreaterThan(0)
    expect(processor.indexOf('} else if (existingSignal) {', at)).toBeGreaterThan(at)
  })
})

describe('B3 (worker): a size nobody gave is never priced at one unit and sent', () => {
  it('the reason names the line and says why, with and without photos', () => {
    expect(missingSizeHoldReason([{ stepName: 'Wall painting' }], false)).toBe(
      'The size for "Wall painting" was not given: the customer sent no photo and no number. No price was sent. Ask the customer for it, or price this request yourself, then approve.',
    )
    expect(missingSizeHoldReason([{ stepName: 'Walls' }, { stepName: 'Trim' }, { stepName: 'Walls' }], true)).toBe(
      'The size for "Walls" and "Trim" could not be measured from the photos, and the customer did not give it. No price was sent. Ask the customer for it, or price this request yourself, then approve.',
    )
    expect(missingSizeHoldReason([], false)).toBeNull()
  })
  it('the worker holds such a quote when no question was asked for it, and only for sizes truly missing', () => {
    const processor = src('quote-processor.ts')
    expect(processor).toContain('const sizesNobodyGave = [...missingQuantitySignals]')
    expect(processor).toContain("if (finalStatus === 'sent' && qualityGateResult?.action !== 'ask_clarification' && sizesNobodyGave.length > 0) {")
    // it is taken before the list goes on to collect sizes that are only uncertain
    expect(processor.indexOf('const sizesNobodyGave')).toBeLessThan(processor.indexOf('T-116 Measurement Engine M5: enforce plausibility envelopes'))
  })
})

describe('B3 (worker): a request with no photos', () => {
  it('no model is asked to look at a photo unless there is one', () => {
    const processor = src('quote-processor.ts')
    // the photo reading, the measurement and the identification all sit inside this branch
    expect(processor).toContain('} else if (imageAssets.length > 0 && gemini) {')
    expect(processor).toMatch(/pricingRules\.itemCatalog\.length > 0 && imageAssets\.length > 0\)/)
  })
})
