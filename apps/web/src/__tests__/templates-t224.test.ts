/**
 * T-224 (Part G): seven more US templates (cleaning, moving, pest control, roofing, handyman, landscaping and
 * lawn care, tree care), and EVERY template, old and new, held to the same rules a saved service is:
 *
 *   - a working price (T-222: `workingPriceOf`), questions and prices that match (`matchProblems`), every
 *     question that drives a price required (`requireDrivingQuestions`), and "ready" (`serviceReadiness`);
 *   - the photo rule (T-223: `photoNeed`, `decideMinPhotos`, `photoChoiceProblem`): a template asks for a photo
 *     exactly when a price can come from nowhere else;
 *   - the save checks of the route that creates a service, on the very body setup and "Add from a template" send.
 *
 * The new templates are then priced by the real pricing engine (the worker's, the one a quote uses) from their
 * own rates. Every expected figure is worked out by hand from the template, so a rate changed in a template is
 * a rate changed here.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  decideMinPhotos,
  hasWorkingPrice,
  matchProblems,
  menuQuestions,
  photoChoiceProblem,
  photoNeed,
  requireDrivingQuestions,
  serviceReadiness,
  settleDraftPhotos,
  workingPriceOf,
  type ExtractedSignalsV2,
  type MatchField,
  type MatchStep,
} from '@qolumns/shared'
import { calculatePricingWithTrace, type FormAnswer, type PricingRules, type TaxConfig } from '../../../worker/src/pricing/rules-engine'
import type { ExtractedSignals } from '../../../worker/src/ai/signals'
import { getPack, listPacks, type VerticalPack } from '@/lib/vertical-packs'
import { servicePayload } from '@/lib/onboarding-service'
import { settleServiceBody } from '@/lib/service-rows'
import { priceLinesProblem } from '@/lib/service-questions'
import { startingPrice, templateGroups, templatePayload } from '@/lib/service-templates'

type Service = VerticalPack['services'][number]
const ROOT = join(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

/** The seven trades of the ticket, in its order, each with the services it names */
const NEW: ReadonlyArray<{ id: string; name: string; file: string; services: string[] }> = [
  { id: 'cleaning-us', name: 'Cleaning (US)', file: 'cleaning-us.ts', services: ['House Cleaning', 'Deep or Move-Out Cleaning', 'Recurring House Cleaning'] },
  { id: 'moving-us', name: 'Moving (US)', file: 'moving-us.ts', services: ['Local Move', 'Packing Service', 'Labor-Only Moving Help'] },
  { id: 'pest-control-us', name: 'Pest control (US)', file: 'pest-control-us.ts', services: ['General Pest Treatment', 'Rodent Control', 'Termite Inspection'] },
  { id: 'roofing-us', name: 'Roofing (US)', file: 'roofing-us.ts', services: ['Roof Repair', 'Roof Replacement', 'Roof Inspection'] },
  { id: 'handyman-us', name: 'Handyman (US)', file: 'handyman-us.ts', services: ['Handyman by the Hour', 'Small Jobs'] },
  { id: 'landscaping-us', name: 'Landscaping and lawn care (US)', file: 'landscaping-us.ts', services: ['Lawn Mowing Plan', 'Yard Cleanup', 'Planting'] },
  { id: 'tree-care-us', name: 'Tree care (US)', file: 'tree-care-us.ts', services: ['Tree Trimming', 'Tree Removal', 'Stump Grinding'] },
]
const newPacks = (): VerticalPack[] => NEW.map((n) => getPack(n.id)!)
const service = (packId: string, name: string): Service => getPack(packId)!.services.find((s) => s.name === name)!

const ALL = listPacks().flatMap((pack) => pack.services.map((svc) => ({ pack, svc, label: `${pack.id} / ${svc.name}` })))
const NEW_SERVICES = ALL.filter(({ pack }) => NEW.some((n) => n.id === pack.id))

const configOf = (svc: Service) => ({
  workSteps: svc.draft.pricing.workSteps as unknown as MatchStep[],
  fields: svc.draft.suggestedFields as unknown as MatchField[],
  multipliers: svc.multipliers ?? [],
  expectedSignals: svc.draft.expectedSignals,
})
const draftOf = (svc: Service) => ({ name: svc.name, description: svc.description, draft: svc.draft, addons: svc.addons ?? [], multipliers: svc.multipliers ?? [] })
const money = (n: number) => `$${n % 1 === 0 ? n.toLocaleString('en-US') : n.toFixed(2)}`

// ───────────────────────────── the registry ─────────────────────────────

describe('T-224 G1: seven more US trades, in the ticket’s order', () => {
  it('they follow the nine there were, before the UK pack, each with the services the ticket names', () => {
    const us = listPacks('US').filter((p) => p.region === 'US')
    expect(us).toHaveLength(16)
    expect(us.slice(9).map((p) => [p.id, p.name])).toEqual(NEW.map((n) => [n.id, n.name]))
    for (const wanted of NEW) expect(getPack(wanted.id)!.services.map((s) => s.name), wanted.id).toEqual(wanted.services)
    expect(NEW_SERVICES).toHaveLength(20)
    for (const pack of newPacks()) expect(pack).toMatchObject({ region: 'US', rateCurrency: 'USD' })
    // 39 services in all (19 before): no name twice in a region ("You have this" is decided by name)
    const names = us.flatMap((p) => p.services.map((s) => s.name.toLowerCase()))
    expect(new Set(names).size).toBe(names.length)
    expect(ALL).toHaveLength(39)
  })

  it('a template is data only: the seven files import types, and nothing in the registry but a line each', () => {
    for (const { file } of NEW) {
      const source = read(`apps/web/src/lib/vertical-packs/${file}`)
      const imports = source.split('\n').filter((line) => line.startsWith('import '))
      expect(imports.every((line) => line.startsWith('import type ')), file).toBe(true)
      expect(source, file).not.toMatch(/\bfunction\b|\bawait\b|fetch\(|process\.env/)
    }
  })
})

// ───────────────────────────── every template, old and new ─────────────────────────────

describe('T-224 G2: every template passes the rules a saved service must (T-222)', () => {
  it('there are templates to check', () => {
    expect(ALL.length).toBeGreaterThan(30)
  })

  it.each(ALL.map(({ label, svc }) => [label, svc] as const))('%s has a working price, matching questions, and is ready', (_label, svc) => {
    const rules = { baseFee: svc.draft.pricing.baseFee, minimumCharge: svc.draft.pricing.minimumCharge, workSteps: svc.draft.pricing.workSteps }
    // a price step of its own: never only a minimum or a base fee
    expect(hasWorkingPrice(rules)).toBe(true)
    expect(workingPriceOf(rules)).toBe('steps')
    // no line points at a missing question; no question is left that changes no price and is not marked
    expect(matchProblems(configOf(svc))).toEqual([])
    // every question a price is worked out from is already required: saving makes no question required that was not
    expect(requireDrivingQuestions(configOf(svc)).changed).toEqual([])
    expect(serviceReadiness({ rules: { ...rules, multipliers: svc.multipliers ?? [] }, workSteps: svc.draft.pricing.workSteps, fields: svc.draft.suggestedFields, expectedSignals: svc.draft.expectedSignals })).toEqual({
      state: 'ready',
      priced: true,
      problem: null,
      undecided: [],
    })
  })

  it.each(ALL.map(({ label, svc }) => [label, svc] as const))('%s: every question drives a price or says "information only"; a menu is counts only', (_label, svc) => {
    const config = configOf(svc)
    const menu = menuQuestions(config)
    for (const fieldId of menu) {
      const field = svc.draft.suggestedFields.find((f) => f.fieldId === fieldId)!
      // a count the customer may leave empty: never required, never "needed for the price"
      expect(field).toMatchObject({ type: 'number', required: false })
      expect(field.criticalForPricing).toBeFalsy()
    }
    for (const field of svc.draft.suggestedFields) {
      if (field.infoOnly !== true) continue
      // marked information only, and it really changes nothing: no line and no adjustment reads it
      const reads = JSON.stringify([svc.draft.pricing.workSteps, svc.multipliers ?? []])
      expect(reads.includes(`"${field.fieldId}"`), field.label).toBe(false)
    }
  })
})

describe('T-224 G2: every template follows the photo rule (T-223)', () => {
  it.each(ALL.map(({ label, svc }) => [label, svc] as const))('%s asks for a photo exactly when a price needs one, by the shared function', (_label, svc) => {
    const config = { workSteps: configOf(svc).workSteps, fields: configOf(svc).fields, expectedSignals: svc.draft.expectedSignals }
    const need = photoNeed(config)
    const asked = svc.draft.media.minPhotos
    expect(asked > 0).toBe(need.needed)
    // the number in the template is the one the rule decides: whatever a draft proposes, and as a choice already made
    expect(decideMinPhotos({ ...config, chosen: asked })).toBe(asked)
    if (!need.needed) expect(decideMinPhotos({ ...config, proposed: 3 })).toBe(0)
    else expect(decideMinPhotos({ ...config, proposed: asked })).toBe(asked)
    expect(photoChoiceProblem({ ...config, minPhotos: asked })).toBeNull()
    expect(settleDraftPhotos(svc.draft, asked)).toBe(svc.draft)
  })

  it('none of the twenty new templates needs a photo: no price in them is multiplied by something only a photo can measure', () => {
    for (const { label, svc } of NEW_SERVICES) {
      expect(svc.draft.media.minPhotos, label).toBe(0)
      expect(svc.draft.expectedSignals, label).toEqual([])
      expect(svc.draft.pricing.workSteps.filter((s) => s.quantitySource?.type === 'ai_signal' || s.triggerSignal), label).toEqual([])
      // the photos a customer may add are still asked for in words, and the model is told what they are for
      expect(svc.draft.media.photoGuidance.length, label).toBeGreaterThan(10)
      expect(svc.draft.media.requiredAngles!.length, label).toBeGreaterThan(0)
      expect(svc.promptContext, label).toMatch(/^The price comes from the customer's answers\..*never /)
    }
  })
})

describe('T-224 G2: the route’s own save checks, on the body setup and "Add from a template" send', () => {
  it.each(ALL.map(({ label, pack, svc }) => [label, pack, svc] as const))('%s is created as it is: nothing refused, nothing changed, ready to switch on', (_label, pack, svc) => {
    const fromSetup = servicePayload(draftOf(svc))
    const fromPicker = templatePayload(pack.region, `${pack.id}:${pack.services.indexOf(svc)}`, [])!
    expect(fromPicker).toEqual({ ...fromSetup, active: false })
    for (const body of [fromSetup, fromPicker]) {
      // POST /api/services: a line that could never be charged, then the T-222 and T-223 checks
      expect(priceLinesProblem(body.pricingRules?.workSteps ?? body.workSteps)).toBeNull()
      const settled = settleServiceBody(body)
      expect(settled.photoProblem).toBeNull()
      expect(settled.readiness).toEqual({ state: 'ready', priced: true, problem: null, undecided: [] })
      // the questions are saved as they are, but for the "needed for the price" mark a save puts on a required one
      const plain = (fields: readonly { criticalForPricing?: boolean }[] | undefined) => (fields ?? []).map(({ criticalForPricing: _mark, ...rest }) => rest)
      expect(plain(settled.body.draftConfig?.suggestedFields)).toEqual(plain(svc.draft.suggestedFields))
      expect(settled.body.mediaConfig?.minPhotos).toBe(svc.draft.media.minPhotos)
    }
  })
})

// ───────────────────────────── the new templates: what a customer is asked, and what a business reads ─────────────────────────────

describe('T-224 G2: the new templates, as a customer and a business meet them', () => {
  it.each(NEW_SERVICES.map(({ label, svc }) => [label, svc] as const))('%s: what is included, questions a customer can answer on a phone', (_label, svc) => {
    const { scope } = svc.draft
    for (const list of [scope.included, scope.excluded, scope.assumptions]) {
      expect(list.length).toBeGreaterThan(0)
      // the draft's own limit (validateAndNormalizeDraft keeps six of each)
      expect(list.length).toBeLessThanOrEqual(6)
    }
    // tap a choice, or type a number: nothing a homeowner has to measure, look up or write out
    for (const field of svc.draft.suggestedFields) {
      expect(['dropdown', 'number'], field.label).toContain(field.type)
      if (field.type === 'dropdown') expect(field.options!.length, field.label).toBeGreaterThanOrEqual(2)
      expect(field.label.endsWith('?'), field.label).toBe(true)
    }
    const ids = svc.draft.suggestedFields.map((f) => f.fieldId)
    expect(new Set(ids).size).toBe(ids.length)
    // a new template is saved exactly as written: every question that drives a price already says so
    expect(requireDrivingQuestions(configOf(svc)).fields).toEqual(svc.draft.suggestedFields)
    expect(settleServiceBody(servicePayload(draftOf(svc))).body.draftConfig?.suggestedFields).toEqual(svc.draft.suggestedFields)
    const stepIds = svc.draft.pricing.workSteps.map((s) => s.id)
    expect(new Set(stepIds).size).toBe(stepIds.length)
    expect(stepIds.length).toBeLessThanOrEqual(10)
    // an add-on is the same in the draft and in the pricing rules
    expect(svc.draft.pricing.addOns.map((a) => [a.name, a.price])).toEqual((svc.addons ?? []).map((a) => [a.label, a.price]))
  })

  it('every rate is marked a starting price in the data, and the screens say so in words', () => {
    for (const { file } of NEW) {
      const source = read(`apps/web/src/lib/vertical-packs/${file}`)
      expect(source, file).toContain('STARTING PRICES: every rate below is a typical US starting price')
      const rates = source.split('\n').filter((line) => /\bdefaultCost:/.test(line) || /\bminimumCharge: [1-9]/.test(line))
      expect(rates.length, file).toBeGreaterThan(3)
      for (const line of rates) expect(line, file).toMatch(/\/\/ starting (price|percentage|hourly rate)/)
    }
    // the same notes every template has had: setup's price check, the picker, the service opened from a template
    expect(read('apps/web/src/components/onboarding/CheckPricesStep.tsx')).toContain('These are typical starting prices. Change them to yours.')
    expect(read('apps/web/src/components/services/TemplatePicker.tsx')).toContain('example prices. A service you add starts switched off.')
    expect(read('apps/web/src/app/(dashboard)/app/services/page.tsx')).toContain('These are the template&apos;s example prices. Change them to yours.')
  })

  it('"Add from a template" shows each with a starting price that is the template’s own number', () => {
    const shown = Object.fromEntries(NEW_SERVICES.map(({ svc }) => [svc.name, startingPrice(svc, money)]))
    expect(shown).toEqual({
      'House Cleaning': 'From $60',
      'Deep or Move-Out Cleaning': '$55 per bedroom',
      'Recurring House Cleaning': 'From $60',
      // T-225: the owner's 2026 figures; each is still the price of the service's smallest job
      'Local Move': 'From $550',
      'Packing Service': 'From $375',
      'Labor-Only Moving Help': 'From $240',
      'General Pest Treatment': 'From $150',
      'Rodent Control': 'From $225',
      'Termite Inspection': 'From $95',
      'Roof Repair': 'From $350',
      'Roof Replacement': 'From $5,000',
      'Roof Inspection': 'From $150',
      'Handyman by the Hour': '$75 per hour',
      'Small Jobs': '$125 per TV',
      'Lawn Mowing Plan': 'From $45',
      'Yard Cleanup': 'From $200',
      'Planting': '$40 per shrub',
      'Tree Trimming': '$200 per tree',
      'Tree Removal': '$400 per tree',
      'Stump Grinding': '$100 per stump',
    })
  })
})

// ───────────────────────────── G3: where a business meets them ─────────────────────────────

describe('T-224 G3: the first setup screen, "Add from a template" and the help guide', () => {
  it('both screens list templates from the registry, so the seven appear by themselves, in order', () => {
    // setup's first screen: the region's packs, as the registry orders them
    const flow = read('apps/web/src/components/onboarding/OnboardingFlow.tsx')
    // T-226: the market's templates through packsForBusiness (= listPacks(region) filtered to the region, priced for the country)
    expect(flow).toContain('const availablePacks = useMemo(() => packsForBusiness(region, country, currency), [region, country, currency])')
    expect(flow).toContain('packs={availablePacks}')
    const step = read('apps/web/src/components/onboarding/TradeStep.tsx')
    expect(step).toContain('{packs.map((pack) => (')
    for (const { name } of NEW) expect(step, 'no trade is typed into the screen').not.toContain(name.replace(' (US)', ''))
    // "Add from a template"
    const groups = templateGroups('US', [], money)
    expect(groups.slice(9).map((g) => [g.packId, g.packName, g.services.map((s) => s.name)])).toEqual(NEW.map((n) => [n.id, n.name, n.services]))
    for (const group of groups.slice(9)) for (const choice of group.services) expect(choice.price, choice.name).toMatch(/^(From )?\$\d/)
    // a UK business is not offered them (their UK versions are T-226)
    expect(templateGroups('GB', [], money).map((g) => g.packId)).toEqual(['painting-decorating'])
  })

  it('the help guide’s list names every template and every service, for each country, and how many there are', () => {
    const page = read('Docs/help/03-templates.md')
    const built = read('apps/web/src/lib/help/guide-pages.generated.ts')
    const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
    expect(page).toContain(`There are ${words[listPacks().length]} today.`)
    const lines = page.split('\n')
    const listed = lines.filter((line) => /^- "[^"]+ \((US|UK)\)": /.test(line))
    // the guide's list IS the registry: same templates, same order, same services
    expect(listed).toEqual(listPacks().map((pack) => `- "${pack.name}": ${pack.services.map((s) => s.name).join(', ')}.`))
    for (const pack of listPacks()) expect(built, pack.name).toContain(`\\"${pack.name}\\": ${pack.services.map((s) => s.name).join(', ')}.`)
  })
})

// ───────────────────────────── the new templates, priced by the real engine ─────────────────────────────

const signals = (): ExtractedSignals => ({
  category: 'test',
  materials: [],
  condition: { rating: 'good' },
  complexity: { level: 'medium', factors: [] },
  access: { difficulty: 'easy' },
  observations: [],
  warnings: [],
  confidence: 0.9,
  siteVisitRecommended: false,
})
const structured = (): ExtractedSignalsV2 => ({ extractedAt: new Date().toISOString(), overallConfidence: 0.95, signals: [], complexity: { level: 'medium', factors: [] }, siteVisitRecommended: false, lowConfidenceSignals: [] })
const noTax: TaxConfig = { enabled: false, rate: 0, label: 'Tax' }

/** The rules a service made from the template is saved with (lib/service-rows.ts `pricingRulesRow`) */
const rulesOf = (svc: Service): PricingRules => ({
  baseFee: svc.draft.pricing.baseFee,
  minimumCharge: svc.draft.pricing.minimumCharge,
  addons: (svc.addons ?? []) as PricingRules['addons'],
  multipliers: (svc.multipliers ?? []) as PricingRules['multipliers'],
  workSteps: svc.draft.pricing.workSteps,
})

function price(svc: Service, answers: Record<string, string | number>) {
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const formAnswers: FormAnswer[] = Object.entries(answers).map(([fieldId, value]) => ({ fieldId, value }))
  const result = calculatePricingWithTrace(rulesOf(svc), signals(), structured(), formAnswers, noTax, 'USD')
  vi.restoreAllMocks()
  // the line's name, without the sum the engine writes after it ("Bedroom  $30 × 3 bedrooms")
  const lines = result.trace.trace.filter((t) => t.type === 'work_step').map((t) => [t.description.split('  ')[0]!, t.amount] as [string, number])
  return { lines, total: result.result.total }
}

describe('T-224: Cleaning', () => {
  it('House Cleaning: 3 bedrooms and 2 bathrooms, tidy; then a home not cleaned for a while', () => {
    const svc = service('cleaning-us', 'House Cleaning')
    const tidy = price(svc, { hc_bedrooms: 3, hc_bathrooms: 2, hc_condition: 'Tidy, cleaned regularly', hc_pets: 'Yes' })
    // 60 + 3 × 30 + 2 × 35
    expect(tidy.lines).toEqual([['Kitchen and living areas', 60], ['Bedroom', 90], ['Bathroom', 70]])
    expect(tidy.total).toBe(220)
    const heavier = price(svc, { hc_bedrooms: 1, hc_bathrooms: 1, hc_condition: 'Not cleaned for a while', hc_pets: 'No' })
    // 60 + 30 + 35 = 125; +25% = 31.25
    expect(heavier.lines).toEqual([['Kitchen and living areas', 60], ['Bedroom', 30], ['Bathroom', 35], ['Heavier clean', 31.25]])
    expect(heavier.total).toBe(156.25)
  })

  it('Deep or Move-Out Cleaning: each kind has its own line, so one of them is always charged', () => {
    const svc = service('cleaning-us', 'Deep or Move-Out Cleaning')
    // 120 + 3 × 55 + 2 × 65
    expect(price(svc, { dc_type: 'Deep clean (lived-in home)', dc_bedrooms: 3, dc_bathrooms: 2 }).total).toBe(415)
    const moveOut = price(svc, { dc_type: 'Move-out clean (empty home)', dc_bedrooms: 2, dc_bathrooms: 1 })
    // 180 + 2 × 55 + 65
    expect(moveOut.lines).toEqual([['Kitchen and living areas, move-out clean', 180], ['Bedroom', 110], ['Bathroom', 65]])
    expect(moveOut.total).toBe(355)
  })

  it('Recurring House Cleaning: the price of one visit, less for every week and every two weeks', () => {
    const svc = service('cleaning-us', 'Recurring House Cleaning')
    const home = { rc_bedrooms: 3, rc_bathrooms: 2, rc_pets: 'No' }
    // 220 a visit; −15% = −33; −10% = −22
    expect(price(svc, { ...home, rc_often: 'Every four weeks' }).total).toBe(220)
    expect(price(svc, { ...home, rc_often: 'Every two weeks' }).total).toBe(198)
    const weekly = price(svc, { ...home, rc_often: 'Every week' })
    expect(weekly.lines.at(-1)).toEqual(['Every-week rate', -33])
    expect(weekly.total).toBe(187)
    expect(svc.draft.scope.assumptions).toContain('The price is for each visit')
  })
})

describe('T-224: Moving', () => {
  it('Local Move: by the size of the home, with stairs and distance; a piano is an optional extra', () => {
    const svc = service('moving-us', 'Local Move')
    expect(price(svc, { mv_size: 'Studio or 1 bedroom', mv_stairs: 'No stairs, or an elevator', mv_distance: 'Under 10 miles' }).lines).toEqual([['Local move, studio or 1 bedroom', 550]])
    const bigger = price(svc, { mv_size: '2 bedrooms', mv_stairs: 'One flight', mv_distance: '10 to 30 miles' })
    expect(bigger.lines).toEqual([['Local move, 2 bedrooms', 950], ['Stairs, one flight', 75], ['Travel, 10 to 30 miles', 60]])
    expect(bigger.total).toBe(1085)
    expect(svc.addons).toEqual([{ id: 'addon_heavy_item', label: 'Piano, safe or pool table', price: 150, triggerKeywords: ['piano', 'gun safe', 'pool table'] }])
  })

  it('Packing Service: materials are 30% of the packing when the business brings them', () => {
    const svc = service('moving-us', 'Packing Service')
    expect(price(svc, { pk_size: '3 bedrooms', pk_supplies: 'I have my own' }).total).toBe(850)
    const all = price(svc, { pk_size: '3 bedrooms', pk_supplies: 'Please bring them' })
    // 850 + 30% of 850
    expect(all.lines).toEqual([['Packing, 3 bedrooms', 850], ['Boxes and packing materials', 255]])
    expect(all.total).toBe(1105)
  })

  it('Labor-Only Moving Help: the crew’s hourly rate times the hours booked, never under the two-hour minimum', () => {
    const svc = service('moving-us', 'Labor-Only Moving Help')
    expect(price(svc, { lb_crew: '2 movers', lb_hours: 3 }).lines).toEqual([['Two movers', 360]])
    expect(price(svc, { lb_crew: '3 movers', lb_hours: 4 }).total).toBe(680)
    expect(price(svc, { lb_crew: '2 movers', lb_hours: 1 }).total).toBe(240)
  })
})

describe('T-224: Pest control', () => {
  it('General Pest Treatment: by the size of the home; outside only is 20% less; the pest changes nothing', () => {
    const svc = service('pest-control-us', 'General Pest Treatment')
    expect(price(svc, { gp_size: '1,500 to 2,500 sq ft', gp_where: 'Inside and outside', gp_pest: 'Ants' }).total).toBe(185)
    expect(price(svc, { gp_size: '1,500 to 2,500 sq ft', gp_where: 'Inside and outside', gp_pest: 'Roaches' }).total).toBe(185)
    // 275 − 20% = 220
    expect(price(svc, { gp_size: 'Over 4,000 sq ft', gp_where: 'Outside only', gp_pest: 'Spiders' }).total).toBe(220)
  })

  it('Rodent Control: a first visit everyone pays, the attic or crawl space, and sealing', () => {
    const svc = service('pest-control-us', 'Rodent Control')
    expect(price(svc, { rd_where: 'Kitchen or living areas', rd_seal: 'No, treatment only', rd_kind: 'Mice' }).lines).toEqual([['Inspection and first treatment', 225]])
    const attic = price(svc, { rd_where: 'Attic', rd_seal: 'Yes, seal them', rd_kind: 'Rats' })
    expect(attic.lines).toEqual([['Inspection and first treatment', 225], ['Attic access', 75], ['Sealing entry points', 250]])
    expect(attic.total).toBe(550)
  })

  it('Termite Inspection: by what it is for, and a crawl space', () => {
    const svc = service('pest-control-us', 'Termite Inspection')
    expect(price(svc, { ti_purpose: 'A check of my own home', ti_crawl_space: 'Not sure' }).total).toBe(95)
    expect(price(svc, { ti_purpose: 'A home sale or loan (official report)', ti_crawl_space: 'Yes' }).total).toBe(200)
  })
})

describe('T-224: Roofing', () => {
  it('Roof Repair: by the kind of problem the customer picks, never by an area', () => {
    const svc = service('roofing-us', 'Roof Repair')
    expect(price(svc, { rr_problem: 'A few missing or damaged shingles', rr_stories: 'One', rr_steep: 'No, you could walk on it', rr_water_now: 'No' }).lines).toEqual([['Shingle repair', 350]])
    const leak = price(svc, { rr_problem: 'A leak, and I do not know where from', rr_stories: 'Two', rr_steep: 'Yes, steep', rr_water_now: 'Yes' })
    // 550 + 100 + 15% of 550
    expect(leak.lines).toEqual([['Leak find and repair', 550], ['Two-story home', 100], ['Steep roof', 82.5]])
    expect(leak.total).toBe(732.5)
    expect(svc.draft.suggestedFields.every((f) => f.type === 'dropdown')).toBe(true)
  })

  it('Roof Replacement: on the home’s floor area, at a rate for its stories; steep and a second layer add a share', () => {
    const svc = service('roofing-us', 'Roof Replacement')
    const flat = { rp_steep: 'No, you could walk on it', rp_layers: 'One' }
    // 2,000 sq ft × $7
    expect(price(svc, { rp_home_sqft: 2000, rp_stories: 'One story', ...flat }).total).toBe(14000)
    const tall = price(svc, { rp_home_sqft: 2400, rp_stories: 'Two stories', rp_steep: 'Yes, steep', rp_layers: 'Two or more' })
    // 2,400 × 3.60 = 8,640; +15% = 1,296; +10% = 864
    expect(tall.lines).toEqual([['New shingle roof, two-story home', 8640], ['Steep roof', 1296], ['Second layer of old shingles', 864]])
    expect(tall.total).toBe(10800)
    // the same roof over the same floor: a two-story home of twice the size costs about the same as a one-story one
    const rate = (stories: string) => svc.draft.pricing.workSteps.find((s) => s.when?.equals === stories)!.defaultCost
    expect(rate('One story') / rate('Two stories')).toBeCloseTo(2, 0)
    expect(rate('One story') / rate('Three stories')).toBeCloseTo(3, 0)
    // a small home is never under the minimum
    expect(price(svc, { rp_home_sqft: 1000, rp_stories: 'Three stories', ...flat }).total).toBe(5000)
  })

  it('Roof Inspection: by what it is for', () => {
    const svc = service('roofing-us', 'Roof Inspection')
    expect(price(svc, { ri_purpose: 'A general check-up', ri_stories: 'One' }).total).toBe(150)
    expect(price(svc, { ri_purpose: 'Storm damage (insurance claim)', ri_stories: 'Two' }).total).toBe(195)
    expect(price(svc, { ri_purpose: 'A home sale (written report)', ri_stories: 'Three or more' }).total).toBe(325)
  })
})

describe('T-224: Handyman', () => {
  it('Handyman by the Hour: the hourly rate times the hours booked, never under two hours', () => {
    const svc = service('handyman-us', 'Handyman by the Hour')
    expect(price(svc, { hh_hours: 3, hh_materials: 'Not sure' }).lines).toEqual([['Handyman labor', 225]])
    expect(price(svc, { hh_hours: 1, hh_materials: 'I have everything' }).total).toBe(150)
  })

  it('Small Jobs: a price list; a job left blank is not charged, and the form asks for at least one', () => {
    const svc = service('handyman-us', 'Small Jobs')
    const some = price(svc, { sj_tv_count: 2, sj_hang_count: 3 })
    expect(some.lines).toEqual([['TV wall mounting', 250], ['Shelf, mirror or curtain rod hung', 120]])
    expect(some.total).toBe(370)
    expect(price(svc, { sj_hang_count: 1 }).total).toBe(125)
    expect(menuQuestions(configOf(svc))).toEqual(svc.draft.suggestedFields.map((f) => f.fieldId))
  })
})

describe('T-224: Landscaping and lawn care', () => {
  it('Lawn Mowing Plan: the price of one visit by the size of the lawn; every two weeks is 20% more', () => {
    const svc = service('landscaping-us', 'Lawn Mowing Plan')
    expect(price(svc, { lm_size: 'Medium (5,000 to 10,000 sq ft)', lm_often: 'Every week' }).lines).toEqual([['Mowing, medium lawn', 60]])
    expect(price(svc, { lm_size: 'Large (10,000 to 20,000 sq ft)', lm_often: 'Every two weeks' }).total).toBe(102)
    expect(svc.draft.scope.assumptions).toContain('The price is for each visit')
  })

  it('Yard Cleanup: by the size of the yard, how much there is, and haul-away', () => {
    const svc = service('landscaping-us', 'Yard Cleanup')
    expect(price(svc, { yc_size: 'Small (up to 5,000 sq ft)', yc_amount: 'Light: leaves and a few branches', yc_haul: 'No, bag it for the city to collect' }).total).toBe(200)
    const heavy = price(svc, { yc_size: 'Large (10,000 to 20,000 sq ft)', yc_amount: 'Heavy: thick leaves, overgrowth or storm debris', yc_haul: 'Yes, haul it away' })
    // 500 + 75 + 40% of 500
    expect(heavy.lines).toEqual([['Yard cleanup, large yard', 500], ['Haul-away', 75], ['Heavy cleanup', 200]])
    expect(heavy.total).toBe(775)
  })

  it('Planting: a price for each plant, and the plant itself when the business supplies it', () => {
    const svc = service('landscaping-us', 'Planting')
    const own = price(svc, { pl_shrub_count: 5, pl_tree_count: 1, pl_supply: 'I will supply them' })
    expect(own.lines).toEqual([['Shrub planting', 200], ['Small tree planting', 175]])
    expect(own.total).toBe(375)
    // 10 × 12 + 10 × 10
    expect(price(svc, { pl_flower_count: 10, pl_supply: 'Please supply them' }).total).toBe(220)
    expect(price(svc, { pl_flower_count: 2, pl_supply: 'I will supply them' }).total).toBe(150)
    expect(menuQuestions(configOf(svc))).toEqual(['pl_shrub_count', 'pl_tree_count', 'pl_flower_count'])
  })
})

describe('T-224: Tree care', () => {
  it('Tree Trimming: a price for each tree by its height; close to power lines or a building is 25% more', () => {
    const svc = service('tree-care-us', 'Tree Trimming')
    expect(price(svc, { tt_medium_count: 1, tt_hazard_near: 'No' }).lines).toEqual([['Medium tree trimming', 450]])
    const near = price(svc, { tt_small_count: 2, tt_large_count: 1, tt_hazard_near: 'Yes' })
    // 2 × 200 + 850 = 1,250; +25% = 312.50
    expect(near.lines).toEqual([['Small tree trimming', 400], ['Large tree trimming', 850], ['Close to power lines or a building', 312.5]])
    expect(near.total).toBe(1562.5)
    expect(menuQuestions(configOf(svc))).toEqual(['tt_small_count', 'tt_medium_count', 'tt_large_count'])
  })

  it('Tree Removal: the same, and 10% less when the wood is left', () => {
    const svc = service('tree-care-us', 'Tree Removal')
    expect(price(svc, { tr_large_count: 1, tr_hazard_near: 'No', tr_wood: 'Haul everything away' }).total).toBe(1800)
    // 900 + 25% − 10%
    expect(price(svc, { tr_medium_count: 1, tr_hazard_near: 'Yes', tr_wood: 'Leave the wood for me' }).total).toBe(1035)
  })

  it('Stump Grinding: a price for each stump by its width, hauling the grindings away, and a minimum', () => {
    const svc = service('tree-care-us', 'Stump Grinding')
    expect(price(svc, { sg_small_count: 2, sg_grindings: 'Leave them to fill the hole' }).total).toBe(200)
    expect(price(svc, { sg_large_count: 1, sg_grindings: 'Haul them away' }).lines).toEqual([['Large stump grinding', 300], ['Grindings hauled away', 60]])
    expect(price(svc, { sg_small_count: 1, sg_grindings: 'Leave them to fill the hole' }).total).toBe(125)
  })
})
