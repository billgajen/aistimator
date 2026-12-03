/**
 * Roofing pack — United Kingdom (T-226), the UK version of roofing-us.ts.
 *
 * PURE DATA. Priced only from the customer's answers. A customer rarely knows
 * the area of a roof, and a photo taken from the ground cannot measure one, so:
 *   - a repair is priced by the kind of problem the customer picks;
 *   - a replacement of a pitched tiled roof is priced on the home's floor area
 *     in square metres (the figure on its Energy Performance Certificate) at a
 *     rate for its number of storeys. The rates assume a roof of about 1.3
 *     times the floor it covers (pitch and overhang), so a two-storey home has
 *     about half the roof of a bungalow of the same floor area. An attached
 *     garage adds the floor it covers, at the one-storey rate. A customer who
 *     knows the roof's own area gives it in square metres, and it takes the
 *     place of everything worked out: the price is then that area at the rate
 *     for a square metre of roof. Natural slate in place of concrete tiles is
 *     a percentage on top;
 *   - an inspection is priced by what it is for.
 * The rates include the scaffolding a UK reroof needs. Nothing is measured from
 * a photo, so photos are optional (the photo rule, T-223); they show the
 * business the damage before the visit.
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 * They include VAT, as UK cost guides show them, and are round national
 * figures outside London; the business checks and changes them to its own
 * before it goes live.
 */

import type { WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

const STEEP = 'Yes, steep'
const STEEP_OPTIONS = ['No, it has a gentle slope', STEEP, 'Not sure']

const PROBLEMS = [
  { key: 'tiles', answer: 'A few slipped, broken or missing tiles or slates', name: 'Tile or slate repair', description: 'Up to 10 slipped, broken or missing tiles or slates replaced', cost: 250 }, // src: RF-MJQ-REP
  { key: 'flashing', answer: 'A leak around a chimney, vent or roof window', name: 'Lead flashing repair', description: 'The lead flashing at one chimney, vent or roof window repaired or renewed, and sealed', cost: 450 }, // src: RF-MJQ-REP
  { key: 'leak', answer: 'A leak, and I do not know where from', name: 'Leak find and repair', description: 'The leak traced, and one area of up to 1 m² repaired', cost: 400 }, // src: RF-MJQ-REP
  { key: 'area', answer: 'A larger damaged area', name: 'Roof repair, larger area', description: 'One area of up to 10 m² repaired, with new membrane, battens and tiles', cost: 1200 }, // src: RF-MJQ-REP
] as const
const REPAIR_STEPS = PROBLEMS.map((p) => `rr_${p.key}`)

const repairSteps: WorkStepConfig[] = [
  ...PROBLEMS.map((problem) => ({
    id: `rr_${problem.key}`,
    name: problem.name,
    description: problem.description,
    costType: 'fixed' as const,
    defaultCost: problem.cost, // starting price, for the business to change
    optional: true,
    when: { fieldId: 'rr_problem', operator: 'equals' as const, equals: problem.answer },
  })),
  {
    id: 'rr_two_story',
    name: 'Two-storey home',
    description: 'Longer ladders, a roof ladder and more time to set up safely',
    costType: 'fixed',
    defaultCost: 100, // src: RF-MJQ-REP (about 2.5 hours at £30 to £45 an hour)
    optional: true,
    when: { fieldId: 'rr_stories', operator: 'equals', equals: 'Two' },
  },
  {
    id: 'rr_three_story',
    name: 'Three-storey home',
    description: 'A scaffold tower or access platform, and more time to set up safely',
    costType: 'fixed',
    defaultCost: 300, // src: RF-MJQ-SURV (access platform hire £150 to £300 a day), RF-MJQ-REP (taller homes add several hundred pounds)
    optional: true,
    when: { fieldId: 'rr_stories', operator: 'equals', equals: 'Three or more' },
  },
  {
    id: 'rr_steep',
    name: 'Steep roof',
    description: 'Roof ladders, harnesses and slower work on a steep roof',
    costType: 'percent',
    defaultCost: 15, // starting percentage, for the business to change
    percentOf: REPAIR_STEPS,
    optional: true,
    when: { fieldId: 'rr_steep', operator: 'equals', equals: STEEP },
  },
]

/** A new roof, priced on the home's floor area at a rate for its number of storeys */
const STORIES = [
  { key: 'one', answer: 'One storey (bungalow)', line: 'bungalow', rate: 195 }, // src: RF-BB-M2 (£150 a m² of roof x 1.3)
  { key: 'two', answer: 'Two storeys', line: 'two-storey home', rate: 100 }, // src: RF-BB-M2 (£150 a m² of roof x 1.3 / 2)
  { key: 'three', answer: 'Three storeys', line: 'three-storey home', rate: 65 }, // src: RF-BB-M2 (£150 a m² of roof x 1.3 / 3)
] as const

/**
 * An attached garage, by the cars it holds. `m2` is the floor it covers, the common UK sizes:
 * 3 m by 6 m, 6 m by 6 m and 9 m by 6 m. Its roof is one storey of roof, so it is charged at
 * the bungalow rate (the 1.3 for pitch and overhang is already inside that rate).
 */
const NO_GARAGE = 'No attached garage'
const GARAGES = [
  { key: 'one', answer: 'Single garage', line: 'single', size: '3 m by 6 m', m2: 18 },
  { key: 'two', answer: 'Double garage', line: 'double', size: '6 m by 6 m', m2: 36 },
  { key: 'three', answer: 'Triple garage', line: 'triple', size: '9 m by 6 m', m2: 54 },
] as const
const GARAGE_RATE = STORIES[0].rate

/**
 * The roof's own area, when the customer knows it, in square metres: the starting price for a
 * square metre of ROOF, the figure the per-storey rates above were worked out from.
 */
const ROOF_RATE = 150 // src: RF-BB-M2, RF-BB-SEMI

/**
 * The home's floor area and the garage count only while no roof area is given: 1 when the roof
 * area is empty (it then counts as 0), 0 once it is a number. So a roof area takes the place of
 * what is worked out, and never adds to it.
 */
const UNLESS_ROOF_SIZE_GIVEN = '(1 - min(1, max(0, ceil(rp_roof_size))))'

const ROOF_STEPS = [...STORIES.map((s) => `rp_${s.key}`), ...GARAGES.map((g) => `rp_garage_${g.key}`), 'rp_known_m2']

const replacementSteps: WorkStepConfig[] = [
  ...STORIES.map((stories) => ({
    id: `rp_${stories.key}`,
    name: `New tiled roof, ${stories.line}`,
    description: 'Scaffolding, strip-off, breathable membrane, new battens, concrete tiles, ridge and lead flashing, and clean-up, on the home\'s floor area',
    costType: 'per_unit' as const,
    defaultCost: stories.rate, // starting price for each square metre of the home's floor, for the business to change
    optional: true,
    unitLabel: 'm²',
    when: { fieldId: 'rp_stories', operator: 'equals' as const, equals: stories.answer },
    quantitySource: { type: 'derived' as const, formula: `rp_home_m2 * ${UNLESS_ROOF_SIZE_GIVEN}` },
  })),
  ...GARAGES.map((garage) => ({
    id: `rp_garage_${garage.key}`,
    name: `Attached garage roof, ${garage.line}`,
    description: `The garage's own pitched roof, on a floor of about ${garage.m2} m² (${garage.size})`,
    costType: 'per_unit' as const,
    defaultCost: GARAGE_RATE, // starting price for each square metre of the garage, for the business to change
    optional: true,
    unitLabel: 'm²',
    when: { fieldId: 'rp_garage', operator: 'equals' as const, equals: garage.answer },
    quantitySource: { type: 'derived' as const, formula: `${garage.m2} * ${UNLESS_ROOF_SIZE_GIVEN}` },
  })),
  {
    id: 'rp_known_m2',
    name: 'New tiled roof, on the roof area you gave',
    description: 'Scaffolding, strip-off, breathable membrane, new battens, concrete tiles, ridge and lead flashing, and clean-up, on the roof area the customer gave',
    costType: 'per_unit',
    defaultCost: ROOF_RATE, // starting price for each square metre of roof, for the business to change
    optional: false,
    unitLabel: 'm²',
    quantitySource: { type: 'form_field', fieldId: 'rp_roof_size', missingMeansZero: true },
  },
  {
    id: 'rp_steep',
    name: 'Steep roof',
    description: 'Roof ladders, harnesses and slower work on a steep roof',
    costType: 'percent',
    defaultCost: 15, // starting percentage, for the business to change
    percentOf: ROOF_STEPS,
    optional: true,
    when: { fieldId: 'rp_steep', operator: 'equals', equals: STEEP },
  },
  {
    id: 'rp_slate',
    name: 'Natural slate in place of concrete tiles',
    description: 'Natural slates, fixed with nails or hooks, in place of concrete tiles',
    costType: 'percent',
    defaultCost: 60, // starting percentage, for the business to change (RF-BB-M2: slate £140 to £280 a m², concrete £85 to £170)
    percentOf: ROOF_STEPS,
    optional: true,
    when: { fieldId: 'rp_covering', operator: 'equals', equals: 'Natural slate' },
  },
]

const GENERAL = 'A general check-up'
const STORM = 'Storm damage (insurance claim)'
const HOME_SALE = 'A home sale or purchase (written report)'

const PROMPT = 'The price comes from the customer\'s answers. Describe what the photos show of the roof and the damage; never estimate an area, a roof size or a price from a photo.'

export const roofingPackUK: VerticalPack = {
  id: 'roofing-uk',
  name: 'Roofing (UK)',
  description: 'Roof repairs, tiled roof replacement and roof inspections, priced from the problem and the size of the home.',
  icon: '🏠',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Roof Repair',
      description: 'Repair of a leak, or of slipped or broken tiles or slates, on a pitched roof.',
      draft: {
        scope: {
          included: [
            'Finding where the problem comes from',
            'New tiles, slates or lead flashing in the repair area',
            'Sealing, and a water test where one is possible',
            'Clean-up and removal of the debris',
          ],
          excluded: ['Rotten rafters or roof boards (priced if found)', 'Repairs to ceilings or walls inside', 'Flat roofs (felt, rubber or fibreglass)', 'A whole new roof (a separate service)', 'Scaffolding, where the roof cannot be reached by ladder'],
          assumptions: ['A pitched roof of tiles or slates', 'New tiles are matched as closely as possible; an exact colour match is not promised', 'The price is confirmed on site before work starts'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 8,
          photoGuidance: 'From the ground: the damage, then the whole side of the roof it is on. Inside: any stain on the ceiling.',
          requiredAngles: [
            { id: 'damage', label: 'The damage, from the ground', guidance: 'Zoom in from the ground; do not go on the roof' },
            { id: 'roof_side', label: 'That whole side of the roof', guidance: 'Step back so the roof edge and the ridge are in frame' },
            { id: 'ceiling', label: 'Any stain on the ceiling inside', guidance: 'Only if water has come through' },
          ],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 250, // src: RF-MJQ-REP (the smallest repair)
          workSteps: repairSteps,
          addOns: [{ name: 'Emergency temporary cover', price: 250, description: 'A tarpaulin or temporary patch fixed over the damage until the repair' }], // src: RF-MJQ-EMG
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1500 }, // src: derived, above the larger-area repair in RF-MJQ-REP
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'What is the problem?', fieldId: 'rr_problem', type: 'dropdown', required: true, criticalForPricing: true, options: PROBLEMS.map((p) => p.answer) },
          { label: 'How many storeys is the home?', fieldId: 'rr_stories', type: 'dropdown', required: true, criticalForPricing: true, options: ['One', 'Two', 'Three or more'] },
          { label: 'Is the roof steep?', fieldId: 'rr_steep', type: 'dropdown', required: true, criticalForPricing: true, options: STEEP_OPTIONS },
          // it changes no price; the business needs to know how soon to come
          { label: 'Is water coming in right now?', fieldId: 'rr_water_now', type: 'dropdown', required: true, options: ['No', 'Yes'], infoOnly: true },
        ],
      },
      addons: [{ id: 'addon_tarp', label: 'Emergency temporary cover', price: 250, triggerKeywords: ['tarpaulin', 'tarp', 'emergency'] }], // src: RF-MJQ-EMG
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Tiled Roof Replacement',
      description: 'A new pitched roof: the old tiles stripped off and the roof re-covered.',
      draft: {
        scope: {
          included: [
            'Scaffolding for the job',
            'Strip-off and disposal of the old tiles, battens and felt',
            'Breathable membrane, new battens and lead flashing',
            'Concrete interlocking tiles, ridge and verge',
            'Clean-up, with the gutters cleared of debris',
          ],
          excluded: ['Rotten rafters (priced if found)', 'Flat roofs', 'Fascias, soffits, gutters, roof windows and chimney work', 'Building control fees, where the council charges one'],
          assumptions: [
            'The roof\'s area is worked out from the home\'s floor area, storeys and garage, or is the area you give, and is measured on site before the price is final',
            'Concrete tiles unless you choose natural slate',
            'The roof timbers are sound',
          ],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 8,
          photoGuidance: 'From the ground: the front of the home with its whole roof, then the back.',
          requiredAngles: [
            { id: 'front', label: 'The front, with the whole roof', guidance: 'Step back across the road if you can' },
            { id: 'back', label: 'The back, with the whole roof', guidance: 'From the far end of the garden' },
          ],
        },
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'sqm',
          baseFee: 0,
          minimumCharge: 5000, // src: derived, about 33 m² of roof (a small bungalow) at the RF-BB-M2 rate
          workSteps: replacementSteps,
          addOns: [{ name: 'Dry ridge and verge', price: 700, description: 'A mortar-free ridge and verge system, in place of mortar bedding' }], // src: RF-BB-M2 (dry ridge and verge £450 to £1,400)
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 5000 }, // src: derived, as the US pack: at the minimum, so every reroof is seen before the price is final
        },
        expectedSignals: [],
        suggestedFields: [
          {
            label: 'Roughly how big is your home (floor area in square metres)?',
            fieldId: 'rp_home_m2',
            type: 'number',
            required: true,
            criticalForPricing: true,
            helpText: 'The total floor area on your Energy Performance Certificate is fine. Leave out the garage.',
          },
          { label: 'How many storeys is the home?', fieldId: 'rp_stories', type: 'dropdown', required: true, criticalForPricing: true, options: STORIES.map((s) => s.answer) },
          {
            label: 'Is there an attached garage with a pitched roof?',
            fieldId: 'rp_garage',
            type: 'dropdown',
            required: true,
            criticalForPricing: true,
            options: [NO_GARAGE, ...GARAGES.map((g) => g.answer)],
            helpText: 'Its roof is replaced with the home\'s.',
          },
          { label: 'Is the roof steep?', fieldId: 'rp_steep', type: 'dropdown', required: true, criticalForPricing: true, options: STEEP_OPTIONS },
          {
            label: 'What should the new roof be covered with?',
            fieldId: 'rp_covering',
            type: 'dropdown',
            required: true,
            criticalForPricing: true,
            options: ['Concrete tiles', 'Natural slate', 'Not sure'],
          },
          {
            label: 'Do you know your roof area in square metres?',
            fieldId: 'rp_roof_size',
            type: 'number',
            required: false,
            helpText: 'Only if a roofer or a survey has given it to you. Leave it empty and we work it out from your home\'s floor area.',
          },
        ],
      },
      addons: [{ id: 'addon_ridge_vent', label: 'Dry ridge and verge', price: 700, triggerKeywords: ['dry ridge', 'dry verge', 'ridge'] }], // src: RF-BB-M2
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Roof Inspection',
      description: 'An inspection of the roof, with photos and a written report when you need one.',
      draft: {
        scope: {
          included: [
            'A close look from a ladder, or on the roof where it is safe',
            'Tiles, ridge, flashing, valleys and gutters checked',
            'Photos of anything found',
            'What we found, and what it would cost to put right',
          ],
          excluded: ['Repairs (quoted after the inspection)', 'Drone or thermal surveys', 'Inside the loft unless you ask'],
          assumptions: ['The roof can be reached with a ladder from the ground'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance: 'Optional: the roof from the ground, front and back, and anything that worries you.',
          requiredAngles: [{ id: 'roof', label: 'The roof from the ground', guidance: 'Front and back, the whole roof in frame' }],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 150, // src: RF-MJQ-SURV (the plain inspection)
          workSteps: [
            {
              id: 'ri_general',
              name: 'Roof inspection',
              description: 'An inspection of the roof, with photos of anything found',
              costType: 'fixed',
              defaultCost: 150, // src: RF-MJQ-SURV
              optional: true,
              when: { fieldId: 'ri_purpose', operator: 'equals', equals: GENERAL },
            },
            {
              id: 'ri_storm',
              name: 'Storm damage inspection',
              description: 'With photos and a written report for an insurance claim',
              costType: 'fixed',
              defaultCost: 275, // src: RF-MJQ-SURV
              optional: true,
              when: { fieldId: 'ri_purpose', operator: 'equals', equals: STORM },
            },
            {
              id: 'ri_sale',
              name: 'Roof survey for a home sale or purchase',
              description: 'With a written report on the roof\'s condition and the years it has left',
              costType: 'fixed',
              defaultCost: 325, // src: RF-MJQ-SURV
              optional: true,
              when: { fieldId: 'ri_purpose', operator: 'equals', equals: HOME_SALE },
            },
            {
              id: 'ri_tall',
              name: 'Three-storey home',
              description: 'Longer ladders and more time to set up safely',
              costType: 'fixed',
              defaultCost: 100, // src: RF-MJQ-REP (about 2.5 hours at £30 to £45 an hour)
              optional: true,
              when: { fieldId: 'ri_stories', operator: 'equals', equals: 'Three or more' },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 600 }, // src: derived, about 2x the full survey in RF-MJQ-SURV
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'What is the inspection for?', fieldId: 'ri_purpose', type: 'dropdown', required: true, criticalForPricing: true, options: [GENERAL, STORM, HOME_SALE] },
          { label: 'How many storeys is the home?', fieldId: 'ri_stories', type: 'dropdown', required: true, criticalForPricing: true, options: ['One', 'Two', 'Three or more'] },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
  ],
}
