/**
 * T-225 (B1, B2), the web and setup side: the business says what a measured price line is
 * charged on, and that survives every path a price line takes.
 *
 *  - the setting and the words of the choice survive the draft normaliser, a recompile,
 *    `servicePayload`, a template added later, and the three places price lines are saved
 *    (cleaned; dropped when the line stops being measured);
 *  - an existing line with no setting is saved exactly as it was;
 *  - the control shows neither choice made for such a line, the template's own words for a
 *    template's line, and holds no trade, surface or unit word of its own;
 *  - the two painting templates' exterior line carries the choice and NO default (T-225: measured as before until chosen), and no other
 *    template has a measured line;
 *  - the plain-words description says what a line is charged on only when the business has said.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  CHARGED_ON_COPY,
  CHARGED_ON_LESS_MAX,
  COMPILE_SYSTEM_PROMPT,
  carryOverChargedOn,
  chargedOnChoiceOf,
  chargedOnOf,
  finishCompile,
  isMeasuredLine,
  normalizeChargedOnChoice,
  normalizeWorkSteps,
  pickChargedOn,
  setChargedOn,
  stepsAsSaved,
  validateAndNormalizeDraft,
  withChargedOn,
  type ServiceDraftConfig,
  type WorkStepConfig,
} from '@qolumns/shared'
import { ChargedOnChoice } from '@/components/services/ChargedOnChoice'
import { demoServiceBodies } from '@/lib/demo/demo-services'
import { applyCompile, packServices, servicePayload } from '@/lib/onboarding-service'
import { applyPriceList, toPriceList } from '@/lib/price-list'
import { customerReadLines } from '@/lib/customer-read'
import { describePricingRules } from '@/lib/pricing-describe'
import { quoteUnderstanding } from '@/lib/quote-understanding'
import { measuredLines } from '@/lib/sample-price'
import { draftAsSaved, pricingRulesRow, serviceInsertRow, type ServiceCreateBody } from '@/lib/service-rows'
import { templateGroups, templatePayload } from '@/lib/service-templates'
import { getPack, listPacks } from '@/lib/vertical-packs'

const source = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8')

// Neutral fixtures: "Surface A" measured from photos, charged whole or less "openings".
const CHOICE = { whole: 'All of surface A', less: 'Surface A less openings', takenOff: 'openings' }
const measured = (extra: Partial<WorkStepConfig> = {}): WorkStepConfig => ({
  id: 'step_a',
  name: 'Surface A',
  description: 'Surface A, per unit',
  costType: 'per_unit',
  defaultCost: 10,
  optional: false,
  unitLabel: 'unit',
  quantitySource: { type: 'ai_signal', signalKey: 'area_a' },
  ...extra,
})
const counted = (extra: Partial<WorkStepConfig> = {}): WorkStepConfig => ({
  id: 'step_b',
  name: 'Item B',
  description: 'Item B, each',
  costType: 'per_unit',
  defaultCost: 5,
  optional: false,
  quantitySource: { type: 'form_field', fieldId: 'how_many' },
  ...extra,
})
const draftOf = (workSteps: WorkStepConfig[]): ServiceDraftConfig => ({
  scope: { included: ['Surface A'], excluded: [], assumptions: [] },
  media: { minPhotos: 1, maxPhotos: 8, photoGuidance: 'A photo of surface A', requiredAngles: [] },
  pricing: { pricingModel: 'per_unit', unitType: null, baseFee: 0, minimumCharge: 0, workSteps, addOns: [], siteVisit: { alwaysRecommend: false, confidenceBelowPct: 60, estimateAbove: 1000 } },
  expectedSignals: [{ signalKey: 'area_a', type: 'number', description: 'The area of surface A' }],
  suggestedFields: [{ fieldId: 'how_many', label: 'How many of item B?', type: 'number', required: true, criticalForPricing: true }],
} as unknown as ServiceDraftConfig)

describe('the words of the choice and what a pick stores', () => {
  it('a line\'s own words are used only whole, cleaned, and only on a measured line', () => {
    expect(normalizeChargedOnChoice(CHOICE)).toEqual(CHOICE)
    expect(normalizeChargedOnChoice({ whole: 'All of it', less: 'Less openings' })).toBeUndefined()
    expect(normalizeChargedOnChoice({ ...CHOICE, takenOff: '   ' })).toBeUndefined()
    expect(normalizeChargedOnChoice('whole')).toBeUndefined()
    expect(normalizeChargedOnChoice({ whole: ' All <b>of</b> it ', less: 'Less "openings"', takenOff: '{openings}\n' })).toEqual({ whole: 'All b of /b it', less: 'Less openings', takenOff: 'openings' })
    expect(chargedOnChoiceOf(measured({ chargedOnChoice: CHOICE }))).toEqual(CHOICE)
    expect(chargedOnChoiceOf(counted({ chargedOnChoice: CHOICE }))).toBeUndefined()
  })

  it('"whole" stores whole; "less" stores the line\'s own words for what is taken off; null stores nothing', () => {
    const step = measured({ chargedOnChoice: CHOICE })
    expect(pickChargedOn(step, 'whole')).toEqual({ basis: 'whole' })
    expect(pickChargedOn(step, 'less')).toEqual({ basis: 'less', less: 'openings' })
    expect(pickChargedOn(step, 'less', 'gaps and openings')).toEqual({ basis: 'less', less: 'gaps and openings' })
    expect(pickChargedOn(step, null)).toBeUndefined()
    // a line with no words of its own: "less" with nothing named yet is not a setting
    const bare = pickChargedOn(measured(), 'less')
    expect(bare).toEqual({ basis: 'less', less: '' })
    expect(chargedOnOf(measured({ chargedOn: bare }))).toBeUndefined()
    // what is typed is kept up to the limit
    expect(pickChargedOn(measured(), 'less', 'x'.repeat(200))!.less).toHaveLength(CHARGED_ON_LESS_MAX)
  })

  it('putting a setting on a line, and taking it off, touches that line only and leaves no key behind', () => {
    const steps = [measured(), counted()]
    const set = setChargedOn(steps, 'step_a', { basis: 'whole' })
    expect(set[0]).toEqual({ ...steps[0], chargedOn: { basis: 'whole' } })
    expect(set[1]).toBe(steps[1])
    const cleared = setChargedOn(set, 'step_a', undefined)
    expect(cleared[0]).toEqual(steps[0])
    expect('chargedOn' in cleared[0]!).toBe(false)
    expect('chargedOn' in withChargedOn(measured({ chargedOn: { basis: 'whole' } }), undefined)).toBe(false)
  })
})

describe('the draft normaliser keeps the setting and the words (every AI setup finisher goes through it)', () => {
  it('on a measured line, cleaned', () => {
    const [step] = normalizeWorkSteps([{ ...measured(), chargedOn: { basis: 'less', less: '  openings <and> "gaps"  ' }, chargedOnChoice: CHOICE }])
    expect(step!.chargedOn).toEqual({ basis: 'less', less: 'openings and gaps' })
    expect(step!.chargedOnChoice).toEqual(CHOICE)
    expect(normalizeWorkSteps([{ ...measured(), chargedOn: { basis: 'whole' } }])[0]!.chargedOn).toEqual({ basis: 'whole' })
  })

  it('not on a line that is not measured, and never an unusable one', () => {
    const [notMeasured] = normalizeWorkSteps([{ ...counted(), chargedOn: { basis: 'whole' }, chargedOnChoice: CHOICE }])
    expect('chargedOn' in notMeasured!).toBe(false)
    expect('chargedOnChoice' in notMeasured!).toBe(false)
    for (const bad of [{ basis: 'less' }, { basis: 'less', less: '  ' }, { basis: 'half' }, 'whole', 7, null]) {
      const [step] = normalizeWorkSteps([{ ...measured(), chargedOn: bad, chargedOnChoice: { whole: 'x' } }])
      expect('chargedOn' in step!).toBe(false)
      expect('chargedOnChoice' in step!).toBe(false)
    }
  })

  it('a draft that says nothing gets nothing: no key is added to any line', () => {
    const steps = normalizeWorkSteps([measured(), counted()])
    for (const step of steps) {
      expect('chargedOn' in step).toBe(false)
      expect('chargedOnChoice' in step).toBe(false)
    }
    const whole = validateAndNormalizeDraft(draftOf([measured({ chargedOn: { basis: 'whole' }, chargedOnChoice: CHOICE }), counted()]))
    expect(whole.pricing.workSteps[0]).toMatchObject({ chargedOn: { basis: 'whole' }, chargedOnChoice: CHOICE })
  })
})

describe('a recompile keeps what the business chose', () => {
  const before = [measured({ chargedOn: { basis: 'less', less: 'openings' }, chargedOnChoice: CHOICE }), counted()]

  it('by the line\'s id, else by the quantity it measures; a new line that states its own keeps its own', () => {
    const sameId = carryOverChargedOn(before, [measured({ defaultCost: 12 }), counted()])
    expect(sameId[0]).toMatchObject({ defaultCost: 12, chargedOn: { basis: 'less', less: 'openings' }, chargedOnChoice: CHOICE })
    expect('chargedOn' in sameId[1]!).toBe(false)

    const renamed = carryOverChargedOn(before, [measured({ id: 'step_new', name: 'Surface A (two coats)' })])
    expect(renamed[0]).toMatchObject({ id: 'step_new', chargedOn: { basis: 'less', less: 'openings' }, chargedOnChoice: CHOICE })

    const own = carryOverChargedOn(before, [measured({ chargedOn: { basis: 'whole' } })])
    expect(own[0]!.chargedOn).toEqual({ basis: 'whole' })
    expect(own[0]!.chargedOnChoice).toEqual(CHOICE)
  })

  it('nothing for a line that is no longer measured, another quantity, or a service that had no setting', () => {
    const notMeasured = carryOverChargedOn(before, [{ ...measured(), quantitySource: { type: 'form_field', fieldId: 'how_many' } }])
    expect('chargedOn' in notMeasured[0]!).toBe(false)
    const other = carryOverChargedOn(before, [measured({ id: 'step_c', quantitySource: { type: 'ai_signal', signalKey: 'length_c' } })])
    expect('chargedOn' in other[0]!).toBe(false)
    const next = [measured(), counted()]
    const plain = carryOverChargedOn([measured(), counted()], next)
    expect(plain[0]).toBe(next[0])
    expect(carryOverChargedOn(undefined, next)).toEqual(next)
  })

  it('through the real finisher of "Describe your pricing": the model\'s answer drops the setting, the result has it', () => {
    const answer = (step: Record<string, unknown>) =>
      JSON.stringify({
        instructions: [{ instruction: 'surface A is 12 a unit', action: 'applied', target: 'step_a' }],
        updatedConfig: {
          pricing: { pricingModel: 'per_unit', baseFee: 0, minimumCharge: 0, workSteps: [step] },
          expectedSignals: [{ signalKey: 'area_a', type: 'number', description: 'The area of surface A' }],
          suggestedFields: [],
        },
        addons: [],
        multipliers: [],
        ambiguities: [],
      })
    const plainStep = { id: 'step_a', name: 'Surface A', costType: 'per_unit', defaultCost: 12, unitLabel: 'unit', optional: false, quantitySource: { type: 'ai_signal', signalKey: 'area_a' } }
    const body = { description: 'surface A is 12 a unit', currentConfig: draftOf(before) }

    const kept = finishCompile(answer(plainStep), body).updatedConfig.pricing.workSteps[0]!
    expect(kept).toMatchObject({ defaultCost: 12, chargedOn: { basis: 'less', less: 'openings' }, chargedOnChoice: CHOICE })

    // the owner's own words settled it: the model's answer states a setting, and that one is kept
    const stated = finishCompile(answer({ ...plainStep, chargedOn: { basis: 'whole' } }), body).updatedConfig.pricing.workSteps[0]!
    expect(stated.chargedOn).toEqual({ basis: 'whole' })

    // a first compile (no service yet): the draft's own words come through, and no setting is invented
    const first = finishCompile(answer({ ...plainStep, chargedOnChoice: CHOICE }), { description: 'surface A is 12 a unit' }).updatedConfig.pricing.workSteps[0]!
    expect(first.chargedOnChoice).toEqual(CHOICE)
    expect('chargedOn' in first).toBe(false)

    // an existing service with no setting stays without one
    const none = finishCompile(answer(plainStep), { description: 'surface A is 12 a unit', currentConfig: draftOf([measured(), counted()]) }).updatedConfig.pricing.workSteps[0]!
    expect('chargedOn' in none).toBe(false)
    expect('chargedOnChoice' in none).toBe(false)
  })

  it('the compile prompt asks for the words of the choice and forbids a guessed setting', () => {
    expect(COMPILE_SYSTEM_PROMPT).toContain('"chargedOnChoice"')
    expect(COMPILE_SYSTEM_PROMPT).toMatch(/Add "chargedOn" to the step ONLY when the owner's own words settle it/)
    expect(COMPILE_SYSTEM_PROMPT).toContain('NEVER guess it')
    // the schema's measured example carries the words and no setting (a model copies its example)
    const example = COMPILE_SYSTEM_PROMPT.split('\n').find((line) => line.includes('"measured_example"'))!
    expect(example).toContain('"chargedOnChoice"')
    expect(example).not.toContain('"chargedOn":')
  })
})

describe('the three places price lines are saved', () => {
  const dirty = measured({ chargedOn: { basis: 'less', less: `  openings <script> ${'x'.repeat(200)}` }, chargedOnChoice: { ...CHOICE, less: ' Surface A less  openings ' } })
  const stopped = counted({ chargedOn: { basis: 'whole' }, chargedOnChoice: CHOICE })
  const body = (workSteps: WorkStepConfig[]): ServiceCreateBody => ({ ...servicePayload({ name: 'Service A', description: 'Surface A', draft: draftOf(workSteps), addons: [], multipliers: [] }) })

  it('`servicePayload` (setup, a template, the review\'s examples) carries a line whole, to all three', () => {
    const step = measured({ chargedOn: { basis: 'less', less: 'openings' }, chargedOnChoice: CHOICE })
    const payload = servicePayload({ name: 'Service A', description: '', draft: draftOf([step]), addons: [], multipliers: [] })
    expect(payload.workSteps[0]).toEqual(step)
    expect(payload.pricingRules.workSteps[0]).toEqual(step)
    expect(payload.draftConfig.pricing.workSteps[0]).toEqual(step)
  })

  it('a new service: the service\'s own lines, its rules\' lines and its draft\'s lines are stored cleaned', () => {
    const row = serviceInsertRow('tenant-1', body([dirty, stopped]))
    const rules = pricingRulesRow('tenant-1', 'service-1', body([dirty, stopped]))
    const stores = [row.work_steps, rules.rules_json.workSteps, (row.draft_config as ServiceDraftConfig).pricing.workSteps] as WorkStepConfig[][]
    for (const steps of stores) {
      expect(steps[0]!.chargedOn!.basis).toBe('less')
      expect(steps[0]!.chargedOn!.less).toMatch(/^openings script x+$/)
      expect(steps[0]!.chargedOn!.less!.length).toBeLessThanOrEqual(CHARGED_ON_LESS_MAX)
      expect(steps[0]!.chargedOnChoice).toEqual(CHOICE)
      // the line that is not measured loses both
      expect('chargedOn' in steps[1]!).toBe(false)
      expect('chargedOnChoice' in steps[1]!).toBe(false)
      expect(steps[1]).toEqual(counted())
    }
  })

  it('an unusable setting is not stored at all', () => {
    const saved = stepsAsSaved([measured({ chargedOn: { basis: 'less', less: ' ' } }), measured({ chargedOn: 'whole' as never }), measured({ chargedOnChoice: { whole: 'x' } as never })])
    for (const step of saved) expect(step).toEqual(measured())
  })

  it('an existing service with no setting is saved exactly as it was (the same objects, nothing added)', () => {
    const existing = [measured(), counted()]
    const before = JSON.parse(JSON.stringify(existing)) as WorkStepConfig[]
    const saved = stepsAsSaved(existing)
    expect(saved).toEqual(before)
    saved.forEach((step, i) => expect(step).toBe(existing[i]))
    const sent = body(existing)
    expect(serviceInsertRow('tenant-1', sent).work_steps).toEqual(before)
    expect(pricingRulesRow('tenant-1', 'service-1', sent).rules_json.workSteps).toEqual(before)
    expect((serviceInsertRow('tenant-1', sent).draft_config as ServiceDraftConfig).pricing.workSteps).toEqual(before)
    // and what is not a list of lines is passed through for the route's own checks
    expect(stepsAsSaved(undefined)).toBeUndefined()
    expect(stepsAsSaved(null)).toBeNull()
    expect(stepsAsSaved(['x', null, 3] as never[])).toEqual(['x', null, 3])
    expect(draftAsSaved(null)).toBeNull()
    expect(draftAsSaved(undefined)).toBeUndefined()
  })

  it('both routes that change a service run every list of lines they write through the same cleaner', () => {
    const service = source('app/api/services/[id]/route.ts')
    expect(service).toContain('updates.work_steps = stepsAsSaved(workSteps)')
    expect(service).toContain('updates.draft_config = draftAsSaved(draftConfig)')
    expect(service).toContain('workSteps: stepsAsSaved(pricingRules.workSteps || workSteps || [])')
    // no write of a list of lines is left that goes round it
    expect(service).not.toMatch(/updates\.work_steps = workSteps\b/)
    expect(service).not.toMatch(/updates\.draft_config = draftConfig\b/)

    const pricing = source('app/api/services/[id]/pricing/route.ts')
    const cleaned = pricing.indexOf('stepsAsSaved((rules as { workSteps: unknown[] }).workSteps)')
    expect(cleaned).toBeGreaterThan(-1)
    // cleaned before the rules are stored and before the service's own lines are kept in step
    expect(cleaned).toBeLessThan(pricing.indexOf('rules_json: rules'))
    expect(cleaned).toBeLessThan(pricing.indexOf('.update({ work_steps:'))

    const create = source('app/api/services/route.ts')
    expect(create).toContain('serviceInsertRow(profile.tenant_id, body)')
    expect(create).toContain('pricingRulesRow(profile.tenant_id, service.id, body)')
  })
})

describe('the templates', () => {
  const allSteps = listPacks().flatMap((pack) => pack.services.flatMap((svc) => svc.draft.pricing.workSteps.map((step) => ({ pack: pack.id, service: svc.name, step }))))

  it('the exterior line of the two painting templates carries the choice, and no setting until the business chooses', () => {
    const gb = allSteps.find((s) => s.step.id === 'step_walls_sqm')!
    const us = allSteps.find((s) => s.step.id === 'step_walls_sqft')!
    expect(gb.step.chargedOnChoice).toEqual({ whole: 'The whole wall', less: 'The wall less windows and doors', takenOff: 'windows and doors' })
    expect(us.step.chargedOnChoice).toEqual({ whole: 'The whole wall', less: 'The wall minus windows and doors', takenOff: 'windows and doors' })
    for (const { step } of [gb, us]) {
      expect(isMeasuredLine(step)).toBe(true)
      expect('chargedOn' in step).toBe(false)
      // the words are usable as they are written (nothing is lost when they are saved)
      expect(stepsAsSaved([step])[0]).toEqual(step)
      expect(pickChargedOn(step, 'less')).toEqual({ basis: 'less', less: 'windows and doors' })
    }
  })

  it('no other template has a measured line, and none carries a setting without being one', () => {
    const measuredIds = allSteps.filter((s) => isMeasuredLine(s.step)).map((s) => s.step.id)
    expect(measuredIds.sort()).toEqual(['step_walls_sqft', 'step_walls_sqm'])
    for (const { step } of allSteps) {
      if (isMeasuredLine(step)) continue
      expect('chargedOn' in step).toBe(false)
      expect('chargedOnChoice' in step).toBe(false)
    }
  })

  it('the two keys travel: setup\'s offer, its price check, the request that creates the service, a template added later, the demo', () => {
    for (const [packId, stepId, region] of [['painting-us', 'step_walls_sqft', 'US'], ['painting', 'step_walls_sqm', 'GB']] as const) {
      const pack = getPack(packId) ?? listPacks().find((p) => p.services.some((svc) => svc.draft.pricing.workSteps.some((s) => s.id === stepId)))!
      const template = pack.services.flatMap((svc) => svc.draft.pricing.workSteps).find((s) => s.id === stepId)!
      const offered = packServices([pack]).find((svc) => svc.draft.pricing.workSteps.some((s) => s.id === stepId))!
      // "Check your prices": a changed amount changes the amount and nothing else
      const list = toPriceList(offered)
      const edited = { ...offered, ...applyPriceList(offered, { ...list, items: list.items.map((item) => (item.key === `step:${stepId}` ? { ...item, amount: item.amount + 1 } : item)) }) }
      const line = edited.draft.pricing.workSteps.find((s) => s.id === stepId)!
      expect(line).toEqual({ ...template, defaultCost: template.defaultCost + 1 })
      // the request that creates it, and the rows it becomes
      const payload = servicePayload(edited)
      const row = serviceInsertRow('tenant-1', payload)
      expect((row.work_steps as WorkStepConfig[]).find((s) => s.id === stepId)).toMatchObject({ chargedOnChoice: template.chargedOnChoice })
      expect((pricingRulesRow('tenant-1', 'service-1', payload).rules_json.workSteps as WorkStepConfig[]).find((s) => s.id === stepId)).toMatchObject({ chargedOnChoice: template.chargedOnChoice })
      // "Add from a template"
      const group = templateGroups(region, [], String).find((g) => g.packId === pack.id)!
      const key = group.services[pack.services.findIndex((svc) => svc.name === offered.name)]!.key
      expect(templatePayload(region, key, [])!.workSteps.find((s) => s.id === stepId)).toEqual(template)
      // a compile applied in setup keeps a line whole
      const applied = applyCompile(offered, { updatedConfig: { ...offered.draft, pricing: { ...offered.draft.pricing, workSteps: setChargedOn(offered.draft.pricing.workSteps, stepId, { basis: 'less', less: 'windows and doors' }) } }, addons: [], multipliers: [] })
      expect(applied.draft.pricing.workSteps.find((s) => s.id === stepId)!.chargedOn).toEqual({ basis: 'less', less: 'windows and doors' })
    }
    // the demo's services are the templates' own, through the same request (today none of them has a measured line)
    const demoMeasured = demoServiceBodies({ maxPhotos: 4 }).flatMap((body) => body.workSteps ?? []).filter((step) => isMeasuredLine(step))
    for (const step of demoMeasured) expect(step).toMatchObject({ chargedOn: { basis: 'whole' }, chargedOnChoice: { takenOff: 'windows and doors' } })
  })
})

describe('the control', () => {
  const render = (step: WorkStepConfig, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(ChargedOnChoice, { step, onChange: () => undefined, ...props }))
  /** One input's own tag, by its test id (the order of a tag's attributes is the renderer's) */
  const tag = (html: string, testId: string) => (html.match(/<input[^>]*>/g) ?? []).find((t) => t.includes(`data-testid="${testId}"`)) ?? ''
  const checked = (html: string, testId: string) => tag(html, testId).includes('checked=""')

  it('is a named group with the question and its one-line explanation, and is not drawn for a line that is not measured', () => {
    const html = render(measured())
    expect(html).toMatch(/^<fieldset/)
    expect(html).toContain(`<legend`)
    expect(html).toContain(CHARGED_ON_COPY.legend)
    expect(html).toContain('The size is measured from the customer&#x27;s photos.')
    expect(html.match(/type="radio"/g)).toHaveLength(2)
    expect(render(counted({ chargedOn: { basis: 'whole' }, chargedOnChoice: CHOICE }))).toBe('')
  })

  it('an existing line with no setting: neither choice is made, and it says so', () => {
    const html = render(measured())
    expect(html).toContain('data-basis="unset"')
    expect(html).not.toContain('checked=""')
    expect(html).toContain('Not set: measured as it always has been.')
    expect(html).toContain(CHARGED_ON_COPY.whole)
    expect(html).toContain(CHARGED_ON_COPY.less)
    expect(html).not.toContain('data-testid="charged-on-taken-off"')
    expect(html).not.toContain('data-testid="charged-on-clear"')
    // the review says it in its own words
    expect(render(measured(), { unsetNote: 'Not chosen.' })).toContain('Not chosen.')
  })

  it('a line with its own words shows them, and the choice that is stored', () => {
    const whole = render(measured({ chargedOn: { basis: 'whole' }, chargedOnChoice: CHOICE }))
    expect(whole).toContain('All of surface A')
    expect(whole).toContain('Surface A less openings')
    expect(checked(whole, 'charged-on-whole')).toBe(true)
    expect(checked(whole, 'charged-on-less')).toBe(false)
    expect(whole).not.toContain('data-testid="charged-on-unset"')
    expect(whole).toContain('data-testid="charged-on-clear"')
    const less = render(measured({ chargedOn: { basis: 'less', less: 'openings' }, chargedOnChoice: CHOICE }))
    expect(checked(less, 'charged-on-less')).toBe(true)
    expect(less).toContain('Surface A less openings')
    expect(less).not.toContain('data-testid="charged-on-taken-off"')
  })

  it('the business\'s own words for what is taken off are shown in a box, with the general options', () => {
    for (const step of [measured({ chargedOn: { basis: 'less', less: 'gaps' } }), measured({ chargedOn: { basis: 'less', less: 'gaps' }, chargedOnChoice: CHOICE })]) {
      const html = render(step)
      expect(checked(html, 'charged-on-less')).toBe(true)
      expect(html).toContain(CHARGED_ON_COPY.less)
      expect(html).not.toContain('Surface A less openings')
      expect(tag(html, 'charged-on-taken-off')).toContain('value="gaps"')
      expect(html).toContain(`<label for=`)
      expect(html).not.toContain('data-testid="charged-on-unnamed"')
    }
    // "less" picked with nothing named yet: it says that nothing is set
    const unnamed = render(measured({ chargedOn: { basis: 'less', less: '' } }))
    expect(unnamed).toContain(CHARGED_ON_COPY.lessUnnamed)
  })

  it('the line\'s name is read out with the question, and shown where nothing else names it', () => {
    expect(render(measured(), { lineName: 'Surface A' })).toContain('<span class="sr-only">Surface A: </span>')
    expect(render(measured(), { lineName: 'Surface A', showName: true })).toContain('<span class="text-text-primary">Surface A: </span>')
  })

  it('holds no trade, surface or unit word, and no yellow', () => {
    const file = source('components/services/ChargedOnChoice.tsx')
    for (const word of ['window', 'door', 'wall', 'paint', 'roof', 'sq']) expect(file.toLowerCase()).not.toContain(word)
    for (const text of Object.values(CHARGED_ON_COPY)) for (const word of ['window', 'door', 'wall', 'paint', 'roof', 'sq']) expect(text.toLowerCase()).not.toContain(word)
    expect(file).not.toMatch(/accent\b(?!-\[var\(--color-primary\)\])|butter|tape/)
  })

  it('is used on the services page editor, in "Check your prices" and in the review, for measured lines only', () => {
    const editor = source('components/WorkStepEditor.tsx')
    expect(editor).toMatch(/\{isMeasuredLine\(step\) && \(\s*<ChargedOnChoice/)
    const check = source('components/onboarding/CheckPricesStep.tsx')
    expect(check).toContain('isMeasuredLine(step)')
    expect(check).toContain('<ChargedOnChoice')
    const review = source('components/services/CompileReview.tsx')
    expect(review).toContain('config.pricing.workSteps.filter((step) => isMeasuredLine(step))')
    expect(review).toContain('<ChargedOnChoice')
    // the review asks; it does not hold the business at it
    expect(source('../../../packages/shared/src/setup/compile.ts').split('export function reviewBlocker')[1]!.split('\n}')[0]).not.toMatch(/charged/i)
  })
})

describe('what the business reads about a line', () => {
  const pricing = (step: WorkStepConfig) => ({ baseFee: 0, minimumCharge: 0, workSteps: [step], addons: [], multipliers: [], suggestedFields: [], expectedSignals: [{ signalKey: 'area_a', type: 'number' as const, description: 'The area of surface A' }] })
  const lineOf = (step: WorkStepConfig) => describePricingRules(pricing(step), '$').find((s) => s.title === 'Price breakdown')!.lines[0]!

  it('the plain-words description says what it is charged on only when the business has said', () => {
    const plain = lineOf(measured())
    expect(plain).toBe('Surface A: $10 per unit — quantity estimated by AI from photos (The area of surface A)')
    expect(lineOf(measured({ chargedOn: { basis: 'whole' } }))).toBe(`${plain}, charged on the whole of it, with nothing taken off`)
    expect(lineOf(measured({ chargedOn: { basis: 'less', less: 'openings' } }))).toBe(`${plain}, charged on what is measured, less openings`)
    // an unusable setting, the words of the choice alone, or a line that is not measured: nothing
    expect(lineOf(measured({ chargedOn: { basis: 'less', less: '' } }))).toBe(plain)
    expect(lineOf(measured({ chargedOnChoice: CHOICE }))).toBe(plain)
    expect(lineOf(counted({ chargedOn: { basis: 'whole' } }))).not.toContain('charged on')
  })

  it('the pricing test names it beside "Measured from the customer\'s photos", and only when set', () => {
    const service = (step: WorkStepConfig) => ({ workSteps: [step], expectedSignals: pricing(step).expectedSignals })
    expect('chargedOn' in measuredLines(service(measured()), {})[0]!).toBe(false)
    expect(measuredLines(service(measured({ chargedOn: { basis: 'less', less: 'openings' } })), {})[0]!.chargedOn).toBe('less openings')
    expect(source('components/services/PricingTest.tsx')).toContain("Measured from the customer's photos${line.chargedOn ? ` (${line.chargedOn})` : ''}.")
  })
})

describe('a measurement whose evidence ends with what it was charged on (the worker adds the words)', () => {
  const evidence = (tail: string) => `Measured across 3 photos${tail}`
  const understood = (tail: string) =>
    quoteUnderstanding({
      photoCount: 3,
      signals: { signals: [{ key: 'area_a', value: 42, basis: 'measured', evidence: evidence(tail) }] },
      content: {},
      pricing: {},
      questions: [],
      answers: [],
      expectedSignals: [{ signalKey: 'area_a', type: 'number', description: 'The area of surface A' }],
      checker: null,
    })
  const item = (tail: string) => JSON.stringify(understood(tail)).includes('From the photos: about 42') && JSON.stringify(understood(tail))

  it('is still recognised as a measurement on the business\'s quote page, and the words are shown there', () => {
    expect(item('')).toContain('Measured across 3 photos.')
    expect(item('; the whole of it, nothing taken off')).toContain('Measured across 3 photos; the whole of it, nothing taken off.')
    expect(item('; less openings')).toContain('Measured across 3 photos; less openings.')
    // and it is not taken for a note about what the photos show
    expect(JSON.stringify(understood('; less openings'))).not.toContain('Noted from the photos')
  })

  it('the customer\'s own lines are made from the quantity, never from that text', () => {
    const lines = customerReadLines({
      signals: { signals: [{ key: 'area_a', value: 42, basis: 'measured', evidence: evidence('; less openings') }] },
      questions: [],
      answers: [],
      takeoff: [{ item: 'Surface A', quantity: 42, unit: 'unit', method: 'From your photos', evidence: evidence('; less openings') }],
      locale: 'en-US',
    })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('From your photos: about 42')
    expect(lines.join(' ')).not.toContain('less openings')
  })
})
