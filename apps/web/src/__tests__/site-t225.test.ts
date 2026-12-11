/**
 * T-225, part C: templates and the site.
 *
 *   C1  Moving (US): the owner's 2026 starting prices. Every figure is priced by the real engine.
 *   C2  Roof Replacement: an attached garage adds its floor, and a roof size the customer knows (square feet
 *       or squares) takes the place of what is worked out. All of it is the template's DATA: the engine is
 *       the worker's, unchanged, and is the one a quote uses.
 *   C3  "Who it's for" and the footer: a card and a footer link for each of the seven templates of T-224,
 *       going to sign-up with that template picked. They are links, not pages: the one list of pages, the
 *       sitemap and /llms.txt list nothing new.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { extractFormulaIdentifiers, matchProblems, menuQuestions, optionalNumberQuestions, photoNeed, requireDrivingQuestions, type ExtractedSignalsV2, type MatchField, type MatchStep, type WorkStepConfig } from '@qolumns/shared'
import { calculatePricingWithTrace, type FormAnswer, type PricingRules, type TaxConfig } from '../../../worker/src/pricing/rules-engine'
import type { ExtractedSignals } from '../../../worker/src/ai/signals'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { llmsText } from '@/lib/marketing/llms'
import { SIGNUP_PATH, sitePages, sitemapUrls } from '@/lib/marketing/site-pages'
import { footerTemplateLinks, signupWithTemplate, templateHref } from '@/lib/marketing/template-links'
import { TRADES, templateTrades, tradeHref } from '@/lib/marketing/trades'
import { TEMPLATE_CARDS, WHO_OTHER } from '@/lib/marketing/who-its-for'
import { SIGNUP_TEMPLATE_PARAM, TEMPLATE_METADATA_KEY, cleanTemplateId, pickedTemplate, templateInQuery } from '@/lib/signup-template'
import { getPack, listPacks, type VerticalPack } from '@/lib/vertical-packs'

type Service = VerticalPack['services'][number]
const ROOT = join(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
/** A file's code, without its comments */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const service = (packId: string, name: string): Service => getPack(packId)!.services.find((s) => s.name === name)!

// ───────────────────────────── the real engine, as a quote uses it ─────────────────────────────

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
const rulesOf = (svc: Service, workSteps: WorkStepConfig[] = svc.draft.pricing.workSteps): PricingRules => ({
  baseFee: svc.draft.pricing.baseFee,
  minimumCharge: svc.draft.pricing.minimumCharge,
  addons: (svc.addons ?? []) as PricingRules['addons'],
  multipliers: (svc.multipliers ?? []) as PricingRules['multipliers'],
  workSteps,
})

type Answers = Record<string, string | number>

/** Priced as the quote pipeline prices: the service's own questions are handed to the engine with its rules */
function price(svc: Service, answers: Answers, rules: PricingRules = rulesOf(svc)) {
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const formAnswers: FormAnswer[] = Object.entries(answers).map(([fieldId, value]) => ({ fieldId, value }))
  const context = { name: svc.name, fields: svc.draft.suggestedFields as never }
  const out = calculatePricingWithTrace(rules, signals(), structured(), formAnswers, noTax, 'USD', undefined, undefined, undefined, context)
  vi.restoreAllMocks()
  const steps = out.trace.trace.filter((t) => t.type === 'work_step')
  return {
    // the line's name, without the sum the engine writes after it ("New shingle roof  $7 × 2,000 sq ft")
    lines: steps.map((t) => [t.description.split('  ')[0]!, t.amount] as [string, number]),
    ids: steps.map((t) => t.id),
    total: out.result.total,
    trusted: steps.every((t) => t.quantityTrusted !== false),
    placeholders: steps.filter((t) => t.quantitySource === 'legacy_fallback' || t.quantitySource === 'derived_unresolved').map((t) => t.id),
    stillToAsk: out.result.unansweredOptional ?? [],
  }
}

// ───────────────────────────── C1: Moving (US) ─────────────────────────────

describe('T-225 C1: Moving (US), the owner’s 2026 starting prices', () => {
  const SIZES = ['Studio or 1 bedroom', '2 bedrooms', '3 bedrooms', '4 bedrooms or more']
  /** The prices before this ticket (T-224), kept here as the record the packing prices are scaled from */
  const BEFORE = { move: [450, 750, 1150, 1700], packing: [300, 450, 650, 900] }
  const MOVE = [550, 950, 1500, 2200]
  const PACKING = [375, 575, 850, 1175]

  it('a local move is $550, $950, $1,500 and $2,200 by the size of the home', () => {
    const svc = service('moving-us', 'Local Move')
    const totals = SIZES.map((size) => price(svc, { mv_size: size, mv_stairs: 'No stairs, or an elevator', mv_distance: 'Under 10 miles' }).total)
    expect(totals).toEqual(MOVE)
    // stairs and distance are as they were
    expect(price(svc, { mv_size: '3 bedrooms', mv_stairs: 'Two flights or more', mv_distance: '30 to 50 miles' }).total).toBe(1500 + 150 + 120)
  })

  it('packing keeps the share of the move’s price it had for each size, to the nearest $25', () => {
    const svc = service('moving-us', 'Packing Service')
    const nearest25 = (n: number) => Math.round(n / 25) * 25
    // 300 × 550/450 = 366.67 → 375; 450 × 950/750 = 570 → 575; 650 × 1500/1150 = 847.83 → 850; 900 × 2200/1700 = 1164.71 → 1175
    expect(BEFORE.packing.map((packing, i) => nearest25((packing * MOVE[i]!) / BEFORE.move[i]!))).toEqual(PACKING)
    expect(SIZES.map((size) => price(svc, { pk_size: size, pk_supplies: 'I have my own' }).total)).toEqual(PACKING)
    // materials are still 30% of the packing
    expect(price(svc, { pk_size: '2 bedrooms', pk_supplies: 'Please bring them' }).lines).toEqual([['Packing, 2 bedrooms', 575], ['Boxes and packing materials', 172.5]])
  })

  it('a labor-only crew is $120, $170 and $220 an hour', () => {
    const svc = service('moving-us', 'Labor-Only Moving Help')
    expect(['2 movers', '3 movers', '4 movers'].map((crew) => price(svc, { lb_crew: crew, lb_hours: 3 }).total)).toEqual([360, 510, 660])
  })

  it('each minimum charge follows the service’s smallest job', () => {
    const pack = getPack('moving-us')!
    const minimum = (name: string) => pack.services.find((s) => s.name === name)!.draft.pricing.minimumCharge
    expect(minimum('Local Move')).toBe(MOVE[0])
    expect(minimum('Packing Service')).toBe(PACKING[0])
    // two movers, for the two hours the service says is its least
    expect(minimum('Labor-Only Moving Help')).toBe(2 * 120)
    expect(price(service('moving-us', 'Labor-Only Moving Help'), { lb_crew: '2 movers', lb_hours: 1 }).total).toBe(240)
    expect(service('moving-us', 'Labor-Only Moving Help').draft.scope.assumptions).toContain('A two-hour minimum')
  })

  it('they are still marked as starting prices, the way every template’s are', () => {
    const source = read('apps/web/src/lib/vertical-packs/moving-us.ts')
    expect(source).toContain('STARTING PRICES: every rate below is a typical US starting price')
    const rates = source.split('\n').filter((line) => /\bdefaultCost:/.test(line) || /\bminimumCharge: [1-9]/.test(line))
    expect(rates.length).toBeGreaterThan(5)
    for (const line of rates) expect(line).toMatch(/\/\/ starting (price|percentage|hourly rate)/)
    // data only: the file imports types and nothing else
    expect(source.split('\n').filter((line) => line.startsWith('import ')).every((line) => line.startsWith('import type '))).toBe(true)
  })
})

// ───────────────────────────── C2: Roof Replacement ─────────────────────────────

describe('T-225 C2: Roof Replacement, the garage and a roof size the customer knows', () => {
  const svc = service('roofing-us', 'Roof Replacement')
  const steps = svc.draft.pricing.workSteps
  const fields = svc.draft.suggestedFields
  const field = (id: string) => fields.find((f) => f.fieldId === id)!
  const step = (id: string) => steps.find((s) => s.id === id)!
  const STORIES = ['One story', 'Two stories', 'Three stories']
  const STORY_IDS = ['rp_one', 'rp_two', 'rp_three']
  const GARAGES = [
    { answer: '1-car garage', id: 'rp_garage_one', sqft: 12 * 20 },
    { answer: '2-car garage', id: 'rp_garage_two', sqft: 20 * 20 },
    { answer: '3-car garage', id: 'rp_garage_three', sqft: 30 * 20 },
  ]
  /** No garage, and no roof size: the unit question is required, so it has an answer either way */
  const plain = { rp_garage: 'No garage', rp_roof_unit: 'Square feet' }
  const flat = { rp_steep: 'No, you could walk on it', rp_layers: 'One' }

  /**
   * The service as it was before this ticket (T-224): the three per-story lines multiplied by the home's size
   * as the customer typed it, and the two shares on those three lines. Built from today's own rates, so a
   * rate the owner changes is changed in both.
   */
  const asBefore = (): PricingRules =>
    rulesOf(svc, [
      ...STORY_IDS.map((id) => ({ ...step(id), quantitySource: { type: 'form_field' as const, fieldId: 'rp_home_sqft' } })),
      ...steps.filter((s) => s.costType === 'percent').map((s) => ({ ...s, percentOf: STORY_IDS })),
    ])

  it('the questions: a garage to pick, a roof size that may be left empty, and the unit it is in', () => {
    expect(fields.map((f) => f.fieldId)).toEqual(['rp_home_sqft', 'rp_stories', 'rp_garage', 'rp_steep', 'rp_layers', 'rp_roof_size', 'rp_roof_unit'])
    expect(field('rp_garage')).toMatchObject({ label: 'Is there an attached garage?', type: 'dropdown', required: true, options: ['No garage', '1-car garage', '2-car garage', '3-car garage'] })
    expect(field('rp_roof_size')).toMatchObject({ label: 'Do you know your roof size?', type: 'number', required: false })
    expect(field('rp_roof_size').criticalForPricing).toBeFalsy()
    expect(field('rp_roof_size').helpText).toMatch(/Leave it empty/)
    expect(field('rp_roof_unit')).toMatchObject({ type: 'dropdown', required: true, options: ['Square feet', 'Squares'] })
    expect(field('rp_roof_unit').helpText).toContain('A roofing square is 100 square feet.')
    // the home's own questions are as they were
    expect(field('rp_home_sqft')).toMatchObject({ type: 'number', required: true, criticalForPricing: true })
    expect(field('rp_stories').options).toEqual(STORIES)
  })

  it('it is saved as written: the rules of a saved service hold, and the roof size stays optional', () => {
    const config = { workSteps: steps as unknown as MatchStep[], fields: fields as unknown as MatchField[], multipliers: svc.multipliers ?? [], expectedSignals: svc.draft.expectedSignals }
    expect(matchProblems(config)).toEqual([])
    const required = requireDrivingQuestions(config)
    expect(required.changed).toEqual([])
    expect(required.fields).toEqual(fields)
    // one of the three per-story lines is always charged, so the optional roof size is not "a menu" the form must have an answer for
    expect(menuQuestions(config)).toEqual([])
    expect(photoNeed(config).needed).toBe(false)
    expect(svc.draft.media.minPhotos).toBe(0)
    // the roof size left empty is "none" by the lines' own configuration: the pipeline never asks for it afterwards
    expect([...optionalNumberQuestions(fields as unknown as MatchField[], steps as unknown as MatchStep[])]).toEqual(['rp_roof_size'])
    for (const id of ['rp_known_sqft', 'rp_known_squares']) expect(step(id).quantitySource).toEqual({ type: 'form_field', fieldId: 'rp_roof_size', missingMeansZero: true })
    expect(steps.length).toBeLessThanOrEqual(10)
    expect(svc.draft.pricing.minimumCharge).toBe(5000)
  })

  it('no garage and no roof size: exactly the price, and the lines, of before', () => {
    const before = asBefore()
    for (const sqft of [900, 1000, 1850, 2000, 2400, 3275.5]) {
      for (const stories of STORIES) {
        for (const steep of ['No, you could walk on it', 'Yes, steep', 'Not sure']) {
          for (const layers of ['One', 'Two or more', 'Not sure']) {
            const answers = { rp_home_sqft: sqft, rp_stories: stories, rp_steep: steep, rp_layers: layers }
            const was = price(svc, answers, before)
            const now = price(svc, { ...answers, ...plain })
            const label = `${sqft} sq ft, ${stories}, ${steep}, ${layers}`
            expect(now.total, label).toBe(was.total)
            expect(now.lines, label).toEqual(was.lines)
            expect(now.trusted, label).toBe(true)
            expect(now.placeholders, label).toEqual([])
            expect(now.stillToAsk, label).toEqual([])
          }
        }
      }
    }
    // the two figures the T-224 checks name
    expect(price(svc, { rp_home_sqft: 2000, rp_stories: 'One story', ...flat, ...plain }).total).toBe(14000)
    expect(price(svc, { rp_home_sqft: 2400, rp_stories: 'Two stories', rp_steep: 'Yes, steep', rp_layers: 'Two or more', ...plain }).total).toBe(10800)
    // an empty box, as a form may send it, is no roof size; nor is 0
    for (const empty of ['', '   ', 0, '0']) expect(price(svc, { rp_home_sqft: 2000, rp_stories: 'One story', ...flat, ...plain, rp_roof_size: empty }).total, JSON.stringify(empty)).toBe(14000)
    // and "Squares" picked with no size given changes nothing either
    expect(price(svc, { rp_home_sqft: 2000, rp_stories: 'One story', ...flat, rp_garage: 'No garage', rp_roof_unit: 'Squares' }).total).toBe(14000)
  })

  it('each garage adds its own floor, at the one-story rate: 240, 400 and 600 sq ft', () => {
    const oneStoryRate = step('rp_one').defaultCost
    expect(oneStoryRate).toBe(7)
    for (const stories of STORIES) {
      const home = { rp_home_sqft: 2400, rp_stories: stories, ...flat, rp_roof_unit: 'Square feet' }
      const none = price(svc, { ...home, rp_garage: 'No garage' })
      expect(none.ids).toHaveLength(1)
      for (const garage of GARAGES) {
        const withGarage = price(svc, { ...home, rp_garage: garage.answer })
        // the garage is a line of its own: its floor × the rate, whatever the home's stories (its roof is one story of roof)
        expect(withGarage.ids, `${stories}, ${garage.answer}`).toEqual([none.ids[0], garage.id])
        expect(withGarage.lines[1]![1]).toBe(garage.sqft * oneStoryRate)
        expect(withGarage.total - none.total).toBe(garage.sqft * oneStoryRate)
        expect(step(garage.id)).toMatchObject({ costType: 'per_unit', defaultCost: oneStoryRate, unitLabel: 'sq ft', when: { fieldId: 'rp_garage', operator: 'equals', equals: garage.answer } })
        expect(step(garage.id).description).toContain(`${garage.sqft} sq ft`)
        expect(withGarage.trusted).toBe(true)
      }
    }
    // 2,000 sq ft one-story with a 2-car garage: 14,000 + 400 × 7
    expect(price(svc, { rp_home_sqft: 2000, rp_stories: 'One story', ...flat, rp_garage: '2-car garage', rp_roof_unit: 'Square feet' }).lines).toEqual([
      ['New shingle roof, one-story home', 14000],
      ['Attached garage roof, 2-car', 2800],
    ])
    // a steep roof and a second layer are shares of the garage's roof too: (8,640 + 1,680) × 15% and × 10%
    const steep = price(svc, { rp_home_sqft: 2400, rp_stories: 'Two stories', rp_garage: '1-car garage', rp_steep: 'Yes, steep', rp_layers: 'Two or more', rp_roof_unit: 'Square feet' })
    expect(steep.lines).toEqual([
      ['New shingle roof, two-story home', 8640],
      ['Attached garage roof, 1-car', 1680],
      ['Steep roof', 1548],
      ['Second layer of old shingles', 1032],
    ])
    expect(steep.total).toBe(12900)
  })

  it('a roof size the customer knows takes the place of everything worked out, and is the same in square feet and in squares', () => {
    const perSqFt = step('rp_known_sqft').defaultCost
    const perSquare = step('rp_known_squares').defaultCost
    // 1 square = 100 sq ft, said once, in the template's two rates
    expect(perSquare).toBe(perSqFt * 100)
    const inSqFt = price(svc, { rp_home_sqft: 2000, rp_stories: 'One story', rp_garage: 'No garage', ...flat, rp_roof_size: 2600, rp_roof_unit: 'Square feet' })
    const inSquares = price(svc, { rp_home_sqft: 2000, rp_stories: 'One story', rp_garage: 'No garage', ...flat, rp_roof_size: 26, rp_roof_unit: 'Squares' })
    expect(inSqFt.ids).toEqual(['rp_known_sqft'])
    expect(inSquares.ids).toEqual(['rp_known_squares'])
    expect(inSqFt.total).toBe(2600 * perSqFt)
    expect(inSquares.total).toBe(inSqFt.total)
    expect(inSqFt.total).toBe(14300)
    expect(inSqFt.trusted && inSquares.trusted).toBe(true)

    // the worked-out area is ignored: the home's size, its stories and its garage change nothing
    for (const sqft of [900, 2000, 6000]) {
      for (const stories of STORIES) {
        for (const garage of ['No garage', ...GARAGES.map((g) => g.answer)]) {
          const home = { rp_home_sqft: sqft, rp_stories: stories, rp_garage: garage, ...flat }
          const label = `${sqft} sq ft, ${stories}, ${garage}`
          const a = price(svc, { ...home, rp_roof_size: 2600, rp_roof_unit: 'Square feet' })
          const b = price(svc, { ...home, rp_roof_size: 26, rp_roof_unit: 'Squares' })
          expect(a.lines, label).toEqual([['New shingle roof, on the roof size you gave', 14300]])
          expect(b.lines, label).toEqual([['New shingle roof, on the squares you gave', 14300]])
          expect(a.total, label).toBe(14300)
          expect(b.total, label).toBe(14300)
          expect(a.placeholders.concat(b.placeholders), label).toEqual([])
        }
      }
    }
    // a number typed as text, with its comma, is that number
    expect(price(svc, { rp_home_sqft: 2000, rp_stories: 'One story', rp_garage: '3-car garage', ...flat, rp_roof_size: '2,600', rp_roof_unit: 'Square feet' }).total).toBe(14300)
    // steep and a second layer are shares of the given roof: 14,300 × 15% and × 10%
    const steep = price(svc, { rp_home_sqft: 2000, rp_stories: 'Two stories', rp_garage: '2-car garage', rp_steep: 'Yes, steep', rp_layers: 'Two or more', rp_roof_size: 26, rp_roof_unit: 'Squares' })
    expect(steep.lines).toEqual([['New shingle roof, on the squares you gave', 14300], ['Steep roof', 2145], ['Second layer of old shingles', 1430]])
    // a small roof is never under the minimum
    expect(price(svc, { rp_home_sqft: 2000, rp_stories: 'One story', rp_garage: 'No garage', ...flat, rp_roof_size: 8, rp_roof_unit: 'Squares' }).total).toBe(5000)
  })

  it('it is all the template’s data: one formula switch, no trade or unit named in code', () => {
    // every line worked out from the home or the garage carries the same switch, which reads only the roof size
    const workedOut = [...STORY_IDS, ...GARAGES.map((g) => g.id)]
    const SWITCH = '(1 - min(1, max(0, ceil(rp_roof_size))))'
    for (const id of STORY_IDS) expect(step(id).quantitySource).toEqual({ type: 'derived', formula: `rp_home_sqft * ${SWITCH}` })
    for (const garage of GARAGES) {
      expect(step(garage.id).quantitySource).toEqual({ type: 'derived', formula: `${garage.sqft} * ${SWITCH}` })
      expect(extractFormulaIdentifiers(step(garage.id).quantitySource!.formula!)).toEqual(['rp_roof_size'])
    }
    // the two shares are of every roof line, however the roof's size was arrived at
    for (const share of steps.filter((s) => s.costType === 'percent')) expect(share.percentOf).toEqual([...workedOut, 'rp_known_sqft', 'rp_known_squares'])
    const source = read('apps/web/src/lib/vertical-packs/roofing-us.ts')
    expect(source.split('\n').filter((line) => line.startsWith('import ')).every((line) => line.startsWith('import type '))).toBe(true)
    expect(source).not.toMatch(/\bfunction\b|\bawait\b|fetch\(|process\.env/)
    // the engine and the shared rules know nothing of it
    for (const file of ['apps/worker/src/pricing/rules-engine.ts', 'packages/shared/src/formula.ts', 'packages/shared/src/pricing-match.ts', 'packages/shared/src/pricing-links.ts']) {
      expect(code(file), file).not.toMatch(/garage|rp_roof|roofing square|squares you gave/i)
    }
    // every new rate is marked a starting price
    const rates = source.split('\n').filter((line) => /\bdefaultCost:/.test(line))
    for (const line of rates) expect(line).toMatch(/\/\/ starting (price|percentage)/)
  })
})

// ───────────────────────────── C3: "Who it's for" and the footer ─────────────────────────────

const SEVEN: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'cleaning-us', label: 'Cleaning' },
  { id: 'moving-us', label: 'Moving' },
  { id: 'pest-control-us', label: 'Pest control' },
  { id: 'roofing-us', label: 'Roofing' },
  { id: 'handyman-us', label: 'Handyman' },
  { id: 'landscaping-us', label: 'Landscaping and lawn care' },
  { id: 'tree-care-us', label: 'Tree care' },
]
const SHOWN = { ASSISTANT_OPEN: 'all', CALENDAR_OPEN: 'all', NEXT_PUBLIC_APP_URL: 'https://site.example/' }
const HIDDEN = { NEXT_PUBLIC_APP_URL: 'https://site.example' }

describe('T-225 C3: seven more cards on "Who it’s for"', () => {
  it('every US template has a card, in the template order; the seven are the last', () => {
    const us = listPacks('US').filter((p) => p.region === 'US').map((p) => p.id)
    expect(TEMPLATE_CARDS.map((c) => c.packId)).toEqual(us)
    expect(TEMPLATE_CARDS).toHaveLength(16)
    expect(TEMPLATE_CARDS.slice(9).map((c) => ({ id: c.packId, label: c.label }))).toEqual(SEVEN)
  })

  it('each of the seven goes to sign-up with its own template picked; a template with a page still goes to its page', () => {
    for (const { id } of SEVEN) {
      expect(templateHref(id)).toBe(`/signup?template=${id}`)
      const address = new URL(templateHref(id), 'https://site.example')
      expect(address.pathname).toBe(SIGNUP_PATH)
      // the address carries a real template, and sign-up reads it back
      expect(getPack(address.searchParams.get(SIGNUP_TEMPLATE_PARAM)!)!.id).toBe(id)
      expect(templateInQuery(address.search)).toBe(id)
    }
    for (const trade of TRADES) expect(templateHref(trade.packId)).toBe(tradeHref(trade))
    // the three older templates with no page (fence, junk removal, pressure washing) get the same link now
    for (const id of ['fencing-us', 'junk-removal-us', 'pressure-washing-us']) expect(templateHref(id)).toBe(signupWithTemplate(id))
  })

  it('the page draws them with the card it already had: one loop, no new card and no new picture', () => {
    const page = read('apps/web/src/app/trades/page.tsx')
    expect(page.match(/data-testid="template-card"/g)).toHaveLength(1)
    expect(page).toContain('{TEMPLATE_CARDS.map((card) => {')
    expect(page).toContain('<Link href={signupWithTemplate(card.packId)} prefetch={false} className={CARD_LINK} data-testid="template-start">')
    expect(page).not.toMatch(/<img|<Image|ScenePhoto/)
    // one yellow button per screen, as before: the page's two bands each have theirs, and no card has one
    expect(page.match(/data-cta="main"/g)).toHaveLength(2)
  })

  it('each new card’s line says what its template really asks', () => {
    const asks = (id: string) => getPack(id)!.services.flatMap((s) => s.draft.suggestedFields.map((f) => `${f.label} ${(f.options ?? []).join(' ')}`.toLowerCase())).join(' | ')
    expect(asks('cleaning-us')).toMatch(/how many bedrooms.*how many bathrooms/s)
    expect(asks('cleaning-us')).toMatch(/which clean do you need/)
    expect(asks('moving-us')).toMatch(/how big is the home.*stairs.*how far apart/s)
    expect(asks('pest-control-us')).toMatch(/how big is your home.*where should we treat/s)
    expect(asks('roofing-us')).toMatch(/what is the problem/)
    expect(asks('roofing-us')).toMatch(/how big is your home/)
    expect(asks('handyman-us')).toMatch(/how many hours do you want to book/)
    expect(asks('landscaping-us')).toMatch(/how big is the (lawn|yard)/)
    expect(asks('landscaping-us')).toMatch(/how many shrubs/)
    expect(asks('tree-care-us')).toMatch(/small trees \(under 25 ft/)
    expect(asks('tree-care-us')).toMatch(/small stumps \(under 12 inches across/)
    for (const card of TEMPLATE_CARDS.slice(9)) expect(card.customer).not.toMatch(/\bexact|!/i)
  })

  it('"Businesses like:" names ten businesses with no template', () => {
    expect(WHO_OTHER.like).toHaveLength(10)
    const taken = [...TEMPLATE_CARDS.map((c) => c.label.toLowerCase()), 'tree work', 'lawn care', 'handyman jobs']
    for (const business of WHO_OTHER.like) expect(taken, business).not.toContain(business.toLowerCase())
    expect(new Set(WHO_OTHER.like).size).toBe(10)
  })
})

describe('T-225 C3: seven more links in the footer’s "Who it’s for"', () => {
  const html = renderToStaticMarkup(createElement(SiteFooter))
  const column = /<div[^>]*data-testid="footer-trades"[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1] ?? ''
  const links = [...column.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => ({ href: m[1]!.replace(/&amp;/g, '&'), label: m[2]! }))

  it('seven links, in the template order, each carrying its own template', () => {
    expect(footerTemplateLinks()).toEqual(SEVEN.map(({ id, label }) => ({ packId: id, label, href: `/signup?template=${id}` })))
    const drawn = [...column.matchAll(/<a[^>]*data-testid="footer-template-link"[^>]*>/g)]
    expect(drawn).toHaveLength(7)
    expect(links.slice(-8, -1)).toEqual(SEVEN.map(({ id, label }) => ({ href: `/signup?template=${id}`, label })))
    for (const link of links.slice(-8, -1)) expect(getPack(new URL(link.href, 'https://site.example').searchParams.get('template')!)).toBeTruthy()
  })

  it('after the trades with a page, and before "Any other business": fourteen links in all', () => {
    const withPage = templateTrades(listPacks().map((p) => p.id))
    expect(links.map((l) => l.label)).toEqual([...withPage.map((t) => t.label), ...SEVEN.map((s) => s.label), 'Any other business'])
    expect(links.slice(0, withPage.length).map((l) => l.href)).toEqual(withPage.map(tradeHref))
    expect(links.at(-1)!.href).toBe('/trades#other')
    expect(links).toHaveLength(14)
  })

  it('the long list is two links across where there is room, and the other three columns are as they were', () => {
    const nav = /<nav[^>]*data-testid="footer-columns"[^>]*>/.exec(html)?.[0] ?? ''
    // a phone: the column takes the full width, two links across, each still a 44 px tap target
    expect(/<div[^>]*data-testid="footer-trades"[^>]*>/.exec(html)![0]).toMatch(/class="col-span-2 sm:col-span-1"/)
    expect(column).toMatch(/<ul class="mt-3 grid grid-cols-2 gap-x-6 text-sm sm:grid-cols-1 sm:gap-y-2 xl:grid-cols-2">/)
    for (const anchor of column.matchAll(/<a[^>]*>/g)) expect(anchor[0]).toMatch(/inline-flex min-h-\[44px\] items-center/)
    // from sm: four columns as before; from xl the long one is double width, the others as wide as they are at sm
    expect(nav).toMatch(/class="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-4 xl:grid-cols-\[1fr_2fr_1fr_1fr\]"/)
    const footer = read('apps/web/src/components/marketing/SiteFooter.tsx')
    // the other three lists are written as they were
    expect(footer.match(/<ul className="mt-3 text-sm sm:space-y-2">/g)).toHaveLength(3)
    // nothing yellow, and no picture, among the links
    expect(column).not.toMatch(/bg-accent|<img|<svg/)
  })
})

describe('T-225 C3: sign-up carries the template to setup’s first screen', () => {
  it('only an id’s shape is kept from the address, and only a real template is ticked', () => {
    expect(templateInQuery('?template=roofing-us')).toBe('roofing-us')
    expect(templateInQuery('?plan=plan_us_pro&template=tree-care-us')).toBe('tree-care-us')
    expect(templateInQuery('?plan=plan_us_pro')).toBeNull()
    for (const bad of ['', 'Roofing', 'roofing us', '../x', '<script>', 'a'.repeat(61), 42, null, undefined, {}]) expect(cleanTemplateId(bad), String(bad)).toBeNull()
    const isTemplate = (id: string) => Boolean(getPack(id))
    for (const { id } of SEVEN) expect(pickedTemplate({ [TEMPLATE_METADATA_KEY]: id }, isTemplate)).toBe(id)
    expect(pickedTemplate({ [TEMPLATE_METADATA_KEY]: 'not-a-template' }, isTemplate)).toBeNull()
    expect(pickedTemplate({ [TEMPLATE_METADATA_KEY]: ['roofing-us'] }, isTemplate)).toBeNull()
    expect(pickedTemplate({}, isTemplate)).toBeNull()
    expect(pickedTemplate(undefined, isTemplate)).toBeNull()
  })

  it('it rides the way the plan does: the page, the route, the new user’s details, then setup', () => {
    const page = code('apps/web/src/app/(signup)/signup/page.tsx')
    expect(page).toContain('const template = templateInQuery(window.location.search)')
    expect(page).toContain('...(template && { template }),')
    // the sign-up page is drawn in the browser: it is handed no template list
    expect(page).not.toMatch(/vertical-packs/)
    expect(code('apps/web/src/lib/signup-template.ts')).not.toMatch(/^import /m)
    expect(code('apps/web/src/app/api/auth/signup/route.ts')).toContain('selectedTemplate: cleanTemplateId(body.template),')
    expect(code('apps/web/src/lib/auth-flow.ts')).toContain('...(input.selectedTemplate && { [TEMPLATE_METADATA_KEY]: input.selectedTemplate }),')
    // setup: only until the business has answered the first question itself, and only as a tick it can remove
    const setup = code('apps/web/src/app/(dashboard)/app/onboarding/page.tsx')
    expect(setup).toContain('pickedTemplate={tenant?.trade ? null : pickedTemplate(user.user_metadata, (id) => Boolean(getPack(id)))}')
    const flow = code('apps/web/src/components/onboarding/OnboardingFlow.tsx')
    expect(flow).toContain('initialTrade={initialTrade ?? pickedTemplate}')
    // the region still follows the time zone for a business that has not answered (T-220): that rule reads the saved answer only
    expect(flow).toContain('if (initialTrade !== null || initialRegion !== DEFAULT_REGION) return')
    // a template of another region is unticked when the region changes
    expect(code('apps/web/src/components/onboarding/TradeStep.tsx')).toContain('}, [packs])')
  })
})

describe('T-225 C3: they are links, not pages', () => {
  it('the list of pages, the sitemap and /llms.txt list nothing new', () => {
    for (const env of [SHOWN, HIDDEN]) {
      const pages = sitePages(env)
      // sign-up is one page, whatever follows its "?"; it was never in the sitemap
      expect(pages.filter((p) => p.path.startsWith(SIGNUP_PATH))).toHaveLength(1)
      expect(pages.find((p) => p.path === SIGNUP_PATH)!.sitemap).toBe(false)
      const urls = sitemapUrls(env)
      // Home, Features, Pricing, "Who it's for", a page for each trade that has one, Support, Privacy, Terms,
      // Cookies (T-226); and the assistant's once she is shown
      // T-232: and the Affiliate Terms
      expect(urls).toHaveLength(9 + TRADES.length + (env === SHOWN ? 1 : 0))
      for (const url of urls) expect(url).not.toMatch(/\?|template|signup/)
      for (const { id } of SEVEN) expect(urls.some((url) => url.includes(id.replace(/-us$/, ''))), id).toBe(false)
      const text = llmsText(new Date('2026-12-02T12:00:00Z'), env)
      expect(text).not.toMatch(/template=/)
      expect((text.match(/^- \[[^\]]+\]\(https:\/\/site\.example[^)]*\): /gm) ?? []).length).toBe(urls.length)
    }
    // no page was made for any of the seven
    expect(TRADES.map((t) => t.packId).filter((id) => SEVEN.some((s) => s.id === id))).toEqual([])
    expect(TRADES).toHaveLength(6)
  })
})
