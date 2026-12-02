/**
 * Roofing pack — United States (T-224).
 *
 * PURE DATA. Priced only from the customer's answers. A customer rarely knows
 * the area of a roof, and a photo taken from the ground cannot measure one, so:
 *   - a repair is priced by the kind of problem the customer picks;
 *   - a replacement is priced on the home's floor area (a figure homeowners
 *     know) at a rate for its number of stories. The rates assume a roof of
 *     about 1.3 times the floor it covers (pitch and overhang), so a two-story
 *     home has about half the roof of a one-story home of the same size.
 *     T-225: an attached garage adds the floor it covers, at the one-story
 *     rate (its own roof is one story of roof, with the same 1.3 inside the
 *     rate). A customer who knows the roof's size gives it, in square feet or
 *     in squares (1 square = 100 sq ft), and it takes the place of everything
 *     worked out: the price is then that size at the rate for a square foot
 *     of roof;
 *   - an inspection is priced by what it is for.
 * Nothing is measured from a photo, so photos are optional (the photo rule,
 * T-223); they show the business the damage before the visit.
 *
 * STARTING PRICES: every rate below is a typical US starting price for the
 * business to check and change to its own before it goes live. They are
 * round national figures, not a quote for any area (OWNER-TODO.md, T-224).
 */

import type { WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

const STEEP = 'Yes, steep'
const STEEP_OPTIONS = ['No, you could walk on it', STEEP, 'Not sure']

const PROBLEMS = [
  { key: 'shingles', answer: 'A few missing or damaged shingles', name: 'Shingle repair', description: 'Up to 10 missing or damaged shingles replaced', cost: 350 },
  { key: 'flashing', answer: 'A leak around a vent, pipe, skylight or chimney', name: 'Flashing or pipe boot repair', description: 'New flashing or pipe boot at one vent, pipe, skylight or chimney, sealed', cost: 450 },
  { key: 'leak', answer: 'A leak, and I do not know where from', name: 'Leak find and repair', description: 'The leak traced, and one area of up to 10 sq ft repaired', cost: 550 },
  { key: 'area', answer: 'A larger damaged area', name: 'Roof repair, larger area', description: 'One area of up to 100 sq ft repaired, with new underlayment and shingles', cost: 1100 },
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
    name: 'Two-story home',
    description: 'Taller ladders and more time to set up safely',
    costType: 'fixed',
    defaultCost: 100, // starting price, for the business to change
    optional: true,
    when: { fieldId: 'rr_stories', operator: 'equals', equals: 'Two' },
  },
  {
    id: 'rr_three_story',
    name: 'Three-story home',
    description: 'Taller ladders and more time to set up safely',
    costType: 'fixed',
    defaultCost: 200, // starting price, for the business to change
    optional: true,
    when: { fieldId: 'rr_stories', operator: 'equals', equals: 'Three or more' },
  },
  {
    id: 'rr_steep',
    name: 'Steep roof',
    description: 'Roof jacks and harnesses on a roof too steep to walk',
    costType: 'percent',
    defaultCost: 15, // starting percentage, for the business to change
    percentOf: REPAIR_STEPS,
    optional: true,
    when: { fieldId: 'rr_steep', operator: 'equals', equals: STEEP },
  },
]

/** A new roof, priced on the home's floor area at a rate for its number of stories */
const STORIES = [
  { key: 'one', answer: 'One story', line: 'one-story home', rate: 7 },
  { key: 'two', answer: 'Two stories', line: 'two-story home', rate: 3.6 },
  { key: 'three', answer: 'Three stories', line: 'three-story home', rate: 2.4 },
] as const

/**
 * T-225: an attached garage, by the cars it holds. `sqft` is the floor it covers, the common
 * US builder size for each: 12 ft by 20 ft, 20 ft by 20 ft and 30 ft by 20 ft. Its roof is
 * one story of roof, so it is charged at the one-story rate (the 1.3 for pitch and overhang
 * is already inside that rate).
 */
const NO_GARAGE = 'No garage'
const GARAGES = [
  { key: 'one', answer: '1-car garage', line: '1-car', size: '12 ft by 20 ft', sqft: 240 },
  { key: 'two', answer: '2-car garage', line: '2-car', size: '20 ft by 20 ft', sqft: 400 },
  { key: 'three', answer: '3-car garage', line: '3-car', size: '30 ft by 20 ft', sqft: 600 },
] as const
const GARAGE_RATE = STORIES[0].rate

/**
 * T-225: the roof's own size, when the customer knows it. One number and the unit it is in.
 * `rate` is the starting price for that unit of ROOF: the figure the per-story rates above
 * were worked out from (about $5.50 a square foot of roof; a square is 100 of them).
 */
const ROOF_UNITS = [
  { key: 'sqft', answer: 'Square feet', name: 'New shingle roof, on the roof size you gave', unitLabel: 'sq ft', rate: 5.5 },
  { key: 'squares', answer: 'Squares', name: 'New shingle roof, on the squares you gave', unitLabel: 'squares', rate: 550 },
] as const

/**
 * The home's size and the garage count only while no roof size is given: 1 when the roof size
 * is empty (it then counts as 0), 0 once it is a number. So a roof size takes the place of
 * what is worked out, and never adds to it.
 */
const UNLESS_ROOF_SIZE_GIVEN = '(1 - min(1, max(0, ceil(rp_roof_size))))'

const ROOF_STEPS = [...STORIES.map((s) => `rp_${s.key}`), ...GARAGES.map((g) => `rp_garage_${g.key}`), ...ROOF_UNITS.map((u) => `rp_known_${u.key}`)]

const replacementSteps: WorkStepConfig[] = [
  ...STORIES.map((stories) => ({
    id: `rp_${stories.key}`,
    name: `New shingle roof, ${stories.line}`,
    description: 'Tear-off, underlayment, architectural shingles, flashing and clean-up, on the home\'s floor area',
    costType: 'per_unit' as const,
    defaultCost: stories.rate, // starting price for each square foot of the home, for the business to change
    optional: true,
    unitLabel: 'sq ft',
    when: { fieldId: 'rp_stories', operator: 'equals' as const, equals: stories.answer },
    quantitySource: { type: 'derived' as const, formula: `rp_home_sqft * ${UNLESS_ROOF_SIZE_GIVEN}` },
  })),
  ...GARAGES.map((garage) => ({
    id: `rp_garage_${garage.key}`,
    name: `Attached garage roof, ${garage.line}`,
    description: `The garage's own roof, on a floor of about ${garage.sqft} sq ft (${garage.size})`,
    costType: 'per_unit' as const,
    defaultCost: GARAGE_RATE, // starting price for each square foot of the garage, for the business to change
    optional: true,
    unitLabel: 'sq ft',
    when: { fieldId: 'rp_garage', operator: 'equals' as const, equals: garage.answer },
    quantitySource: { type: 'derived' as const, formula: `${garage.sqft} * ${UNLESS_ROOF_SIZE_GIVEN}` },
  })),
  ...ROOF_UNITS.map((unit) => ({
    id: `rp_known_${unit.key}`,
    name: unit.name,
    description: 'Tear-off, underlayment, architectural shingles, flashing and clean-up, on the roof size the customer gave',
    costType: 'per_unit' as const,
    defaultCost: unit.rate, // starting price for each square foot (or square) of roof, for the business to change
    optional: true,
    unitLabel: unit.unitLabel,
    when: { fieldId: 'rp_roof_unit', operator: 'equals' as const, equals: unit.answer },
    quantitySource: { type: 'form_field' as const, fieldId: 'rp_roof_size', missingMeansZero: true },
  })),
  {
    id: 'rp_steep',
    name: 'Steep roof',
    description: 'Roof jacks, harnesses and slower work on a roof too steep to walk',
    costType: 'percent',
    defaultCost: 15, // starting percentage, for the business to change
    percentOf: ROOF_STEPS,
    optional: true,
    when: { fieldId: 'rp_steep', operator: 'equals', equals: STEEP },
  },
  {
    id: 'rp_second_layer',
    name: 'Second layer of old shingles',
    description: 'Tearing off and disposing of a second layer',
    costType: 'percent',
    defaultCost: 10, // starting percentage, for the business to change
    percentOf: ROOF_STEPS,
    optional: true,
    when: { fieldId: 'rp_layers', operator: 'equals', equals: 'Two or more' },
  },
]

const GENERAL = 'A general check-up'
const STORM = 'Storm damage (insurance claim)'
const HOME_SALE = 'A home sale (written report)'

const PROMPT = 'The price comes from the customer\'s answers. Describe what the photos show of the roof and the damage; never estimate an area, a roof size or a price from a photo.'

export const roofingPackUS: VerticalPack = {
  id: 'roofing-us',
  name: 'Roofing (US)',
  description: 'Roof repairs, shingle roof replacement and inspections, priced from the problem and the size of the home.',
  icon: '🏠',
  rateCurrency: 'USD',
  region: 'US',
  services: [
    {
      name: 'Roof Repair',
      description: 'Repair of a leak or of damaged shingles on a shingle roof.',
      draft: {
        scope: {
          included: [
            'Finding where the problem comes from',
            'New shingles or flashing in the repair area',
            'Sealing, and a water test where one is possible',
            'Clean-up and haul-away of the debris',
          ],
          excluded: ['Rotted roof decking (priced if found)', 'Repairs to ceilings or walls inside', 'Flat, tile, slate and metal roofs', 'A whole new roof (a separate service)'],
          assumptions: ['An asphalt shingle roof', 'New shingles are matched as closely as possible; an exact color match is not promised', 'The price is confirmed on site before work starts'],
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
          minimumCharge: 350, // starting price, for the business to change: the smallest repair
          workSteps: repairSteps,
          addOns: [{ name: 'Emergency tarp', price: 250, description: 'A tarp fixed over the damage until the repair' }],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1500 },
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'What is the problem?', fieldId: 'rr_problem', type: 'dropdown', required: true, criticalForPricing: true, options: PROBLEMS.map((p) => p.answer) },
          { label: 'How many stories is the home?', fieldId: 'rr_stories', type: 'dropdown', required: true, criticalForPricing: true, options: ['One', 'Two', 'Three or more'] },
          { label: 'Is the roof steep?', fieldId: 'rr_steep', type: 'dropdown', required: true, criticalForPricing: true, options: STEEP_OPTIONS },
          // it changes no price; the business needs to know how soon to come
          { label: 'Is water coming in right now?', fieldId: 'rr_water_now', type: 'dropdown', required: true, options: ['No', 'Yes'], infoOnly: true },
        ],
      },
      addons: [{ id: 'addon_tarp', label: 'Emergency tarp', price: 250, triggerKeywords: ['tarp', 'emergency'] }],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Roof Replacement',
      description: 'A new asphalt shingle roof: the old one torn off and replaced.',
      draft: {
        scope: {
          included: [
            'Tear-off and disposal of the old shingles',
            'New underlayment, drip edge and flashing',
            'Architectural asphalt shingles and ridge caps',
            'A magnet sweep for nails, and clean-up',
          ],
          excluded: ['Rotted roof decking (priced by the sheet if found)', 'Metal, tile, slate and flat roofs', 'Gutters, skylights and chimney work', 'Permit fees where the city charges them separately'],
          assumptions: [
            'The roof\'s size is worked out from the home\'s size, stories and garage, or is the size you give, and is measured on site before the price is final',
            'One layer of old shingles unless you say otherwise',
            'The roof decking is sound',
          ],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 8,
          photoGuidance: 'From the ground: the front of the home with its whole roof, then the back.',
          requiredAngles: [
            { id: 'front', label: 'The front, with the whole roof', guidance: 'Step back across the street if you can' },
            { id: 'back', label: 'The back, with the whole roof', guidance: 'From the far end of the yard' },
          ],
        },
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'sq ft',
          baseFee: 0,
          minimumCharge: 5000, // starting price, for the business to change
          workSteps: replacementSteps,
          addOns: [{ name: 'Ridge vent', price: 450, description: 'A vent along the ridge, in place of box vents' }],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 5000 },
        },
        expectedSignals: [],
        suggestedFields: [
          {
            label: 'Roughly how big is your home (square feet of living space)?',
            fieldId: 'rp_home_sqft',
            type: 'number',
            required: true,
            criticalForPricing: true,
            helpText: 'The figure on your listing or tax record is fine. Leave out the garage.',
          },
          { label: 'How many stories is the home?', fieldId: 'rp_stories', type: 'dropdown', required: true, criticalForPricing: true, options: STORIES.map((s) => s.answer) },
          {
            label: 'Is there an attached garage?',
            fieldId: 'rp_garage',
            type: 'dropdown',
            required: true,
            criticalForPricing: true,
            options: [NO_GARAGE, ...GARAGES.map((g) => g.answer)],
            helpText: 'Its roof is replaced with the home\'s.',
          },
          { label: 'Is the roof steep?', fieldId: 'rp_steep', type: 'dropdown', required: true, criticalForPricing: true, options: STEEP_OPTIONS },
          { label: 'How many layers of shingles are on the roof now?', fieldId: 'rp_layers', type: 'dropdown', required: true, criticalForPricing: true, options: ['One', 'Two or more', 'Not sure'] },
          {
            label: 'Do you know your roof size?',
            fieldId: 'rp_roof_size',
            type: 'number',
            required: false,
            helpText: 'Only if a roofer or a report has given it to you, in square feet or in squares (the next question asks which). Leave it empty and we work it out from your home\'s size.',
          },
          {
            label: 'Is that roof size in square feet or in squares?',
            fieldId: 'rp_roof_unit',
            type: 'dropdown',
            required: true,
            criticalForPricing: true,
            options: ROOF_UNITS.map((u) => u.answer),
            helpText: 'A roofing square is 100 square feet. If you left the roof size empty, either answer is fine.',
          },
        ],
      },
      addons: [{ id: 'addon_ridge_vent', label: 'Ridge vent', price: 450, triggerKeywords: ['ridge vent', 'ventilation'] }],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Roof Inspection',
      description: 'An inspection of the roof, with photos and a written report when you need one.',
      draft: {
        scope: {
          included: [
            'A walk of the roof where it is safe, or a close look from a ladder',
            'Shingles, flashing, vents and gutters checked',
            'Photos of anything found',
            'What we found, and what it would cost to put right',
          ],
          excluded: ['Repairs (quoted after the inspection)', 'Drone or infrared surveys', 'Inside the attic unless you ask'],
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
          minimumCharge: 150, // starting price, for the business to change: the plain inspection
          workSteps: [
            {
              id: 'ri_general',
              name: 'Roof inspection',
              description: 'An inspection of the roof, with photos of anything found',
              costType: 'fixed',
              defaultCost: 150, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'ri_purpose', operator: 'equals', equals: GENERAL },
            },
            {
              id: 'ri_storm',
              name: 'Storm damage inspection',
              description: 'With photos and a written report for an insurance claim',
              costType: 'fixed',
              defaultCost: 195, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'ri_purpose', operator: 'equals', equals: STORM },
            },
            {
              id: 'ri_sale',
              name: 'Roof inspection for a home sale',
              description: 'With a written report on the roof\'s condition and the years it has left',
              costType: 'fixed',
              defaultCost: 250, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'ri_purpose', operator: 'equals', equals: HOME_SALE },
            },
            {
              id: 'ri_tall',
              name: 'Three-story home',
              description: 'Taller ladders and more time to set up safely',
              costType: 'fixed',
              defaultCost: 75, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'ri_stories', operator: 'equals', equals: 'Three or more' },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 800 },
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'What is the inspection for?', fieldId: 'ri_purpose', type: 'dropdown', required: true, criticalForPricing: true, options: [GENERAL, STORM, HOME_SALE] },
          { label: 'How many stories is the home?', fieldId: 'ri_stories', type: 'dropdown', required: true, criticalForPricing: true, options: ['One', 'Two', 'Three or more'] },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
  ],
}
