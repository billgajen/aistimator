/**
 * Landscaping and lawn care pack — United States (T-224).
 *
 * PURE DATA. Priced only from the customer's answers: the size of the lawn or
 * yard in plain sizes, how often, how much there is to clear, and how many
 * plants. A lawn cannot be measured from a photo, so nothing is, and photos
 * are optional (the photo rule, T-223).
 *
 * STARTING PRICES: every rate below is a typical US starting price for the
 * business to check and change to its own before it goes live. They are
 * round national figures, not a quote for any area (OWNER-TODO.md, T-224).
 */

import type { SuggestedField, WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

/** The yard sizes a customer picks from, with each service's starting price for that size */
const SIZES = [
  { key: 'small', answer: 'Small (up to 5,000 sq ft)', line: 'small', mowing: 45, cleanup: 200 },
  { key: 'medium', answer: 'Medium (5,000 to 10,000 sq ft)', line: 'medium', mowing: 60, cleanup: 325 },
  { key: 'large', answer: 'Large (10,000 to 20,000 sq ft)', line: 'large', mowing: 85, cleanup: 500 },
] as const
const SIZE_HELP = 'A typical suburban yard is small or medium. Half an acre is about 20,000 sq ft.'

const TWO_WEEKS = 'Every two weeks'
const HEAVY = 'Heavy: thick leaves, overgrowth or storm debris'
const HAUL = 'Yes, haul it away'
const WE_SUPPLY = 'Please supply them'

const mowingSteps: WorkStepConfig[] = [
  ...SIZES.map((size) => ({
    id: `lm_${size.key}`,
    name: `Mowing, ${size.line} lawn`,
    description: 'Mowing, edging, trimming and blowing off the walks',
    costType: 'fixed' as const,
    defaultCost: size.mowing, // starting price for each visit, for the business to change
    optional: true,
    when: { fieldId: 'lm_size', operator: 'equals' as const, equals: size.answer },
  })),
  {
    id: 'lm_two_weeks',
    name: 'Every-two-weeks visit',
    description: 'Longer grass takes more time to cut',
    costType: 'percent',
    defaultCost: 20, // starting percentage, for the business to change
    percentOf: SIZES.map((size) => `lm_${size.key}`),
    optional: true,
    when: { fieldId: 'lm_often', operator: 'equals', equals: TWO_WEEKS },
  },
]

const cleanupSteps: WorkStepConfig[] = [
  ...SIZES.map((size) => ({
    id: `yc_${size.key}`,
    name: `Yard cleanup, ${size.line} yard`,
    description: 'Leaves, fallen branches and dead growth cleared from the lawn and beds',
    costType: 'fixed' as const,
    defaultCost: size.cleanup, // starting price, for the business to change
    optional: true,
    when: { fieldId: 'yc_size', operator: 'equals' as const, equals: size.answer },
  })),
  {
    id: 'yc_heavy',
    name: 'Heavy cleanup',
    description: 'More time for thick leaves, overgrowth or storm debris',
    costType: 'percent',
    defaultCost: 40, // starting percentage, for the business to change
    percentOf: SIZES.map((size) => `yc_${size.key}`),
    optional: true,
    when: { fieldId: 'yc_amount', operator: 'equals', equals: HEAVY },
  },
  {
    id: 'yc_haul_away',
    name: 'Haul-away',
    description: 'Loading the yard waste and disposing of it',
    costType: 'fixed',
    defaultCost: 75, // starting price, for the business to change
    optional: true,
    when: { fieldId: 'yc_haul', operator: 'equals', equals: HAUL },
  },
]

/** Planting is a price list: the labor for each plant, and the plant itself when the business supplies it */
const PLANTS = [
  { key: 'shrub', label: 'Shrub', ask: 'How many shrubs?', unit: 'shrub', labor: 40, supply: 45 },
  { key: 'tree', label: 'Small tree', ask: 'How many small trees (up to 8 ft tall)?', unit: 'tree', labor: 175, supply: 180 },
  { key: 'flower', label: 'Flower or perennial', ask: 'How many flowers or perennials?', unit: 'plant', labor: 12, supply: 10 },
] as const

const plantingSteps: WorkStepConfig[] = PLANTS.flatMap((plant) => [
  {
    id: `pl_${plant.key}_planting`,
    name: `${plant.label} planting`,
    description: 'Dug in at the right depth, with soil amendment and a first watering',
    costType: 'per_unit' as const,
    defaultCost: plant.labor, // starting price, for the business to change
    optional: false,
    unitLabel: plant.unit,
    quantitySource: { type: 'form_field' as const, fieldId: `pl_${plant.key}_count`, missingMeansZero: true },
  },
  {
    id: `pl_${plant.key}_supply`,
    name: `${plant.label} (supplied)`,
    description: 'A healthy plant of a common variety, supplied by us',
    costType: 'per_unit' as const,
    defaultCost: plant.supply, // starting price, for the business to change
    optional: true,
    unitLabel: plant.unit,
    when: { fieldId: 'pl_supply', operator: 'equals' as const, equals: WE_SUPPLY },
    quantitySource: { type: 'form_field' as const, fieldId: `pl_${plant.key}_count`, missingMeansZero: true },
  },
])

const plantingFields: SuggestedField[] = [
  ...PLANTS.map((plant) => ({
    label: plant.ask,
    fieldId: `pl_${plant.key}_count`,
    type: 'number' as const,
    required: false,
    // Not criticalForPricing: a price list must accept "just the shrubs" (blank = none, T-131)
    helpText: 'Leave blank for none.',
  })),
  { label: 'Who supplies the plants?', fieldId: 'pl_supply', type: 'dropdown', required: true, criticalForPricing: true, options: ['I will supply them', WE_SUPPLY] },
]

const PROMPT = 'The price comes from the customer\'s answers. Describe what the photos show of the yard; never estimate the size of a lawn or a yard from a photo.'

const YARD_PHOTOS = {
  minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
  maxPhotos: 6,
  photoGuidance: 'Optional: the front yard and the back yard, each from a corner.',
  requiredAngles: [
    { id: 'front', label: 'The front yard', guidance: 'From a corner, so the whole yard is in frame' },
    { id: 'back', label: 'The back yard', guidance: 'From a corner, so the whole yard is in frame' },
  ],
}

export const landscapingPackUS: VerticalPack = {
  id: 'landscaping-us',
  name: 'Landscaping and lawn care (US)',
  description: 'Lawn mowing plans, yard cleanups and planting, priced by the size of the yard and what goes in it.',
  icon: '🌿',
  rateCurrency: 'USD',
  region: 'US',
  services: [
    {
      name: 'Lawn Mowing Plan',
      description: 'Regular mowing through the season. The price is for each visit, by the size of your lawn.',
      draft: {
        scope: {
          included: ['Mowing of the front and back lawn', 'Edging along walks, drives and beds', 'Trimming around fences and trees', 'Clippings blown off the walks and the drive'],
          excluded: ['Leaf cleanup (a separate service)', 'Weeding of beds', 'Lawns larger than 20,000 sq ft (quoted on site)'],
          assumptions: ['The price is for each visit', 'The lawn is clear of toys, furniture and pet waste', 'Gates are at least 36 inches wide'],
        },
        media: YARD_PHOTOS,
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 0,
          workSteps: mowingSteps,
          addOns: [
            { name: 'Hedge and shrub trimming', price: 75, description: 'Hedges and shrubs trimmed and the cuttings taken away' },
            { name: 'Fertilizer and weed control', price: 70, description: 'One application over the whole lawn' },
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 500 },
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'How big is the lawn?', fieldId: 'lm_size', type: 'dropdown', required: true, criticalForPricing: true, options: SIZES.map((s) => s.answer), helpText: SIZE_HELP },
          { label: 'How often should we mow?', fieldId: 'lm_often', type: 'dropdown', required: true, criticalForPricing: true, options: ['Every week', TWO_WEEKS] },
        ],
      },
      addons: [
        { id: 'addon_hedges', label: 'Hedge and shrub trimming', price: 75, triggerKeywords: ['hedge', 'hedges', 'shrub', 'bushes'] },
        { id: 'addon_fertilizer', label: 'Fertilizer and weed control', price: 70, triggerKeywords: ['fertilizer', 'fertilize', 'weed control'] },
      ],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Yard Cleanup',
      description: 'A spring or fall cleanup: leaves, branches and overgrowth cleared.',
      draft: {
        scope: {
          included: ['Leaves raked or blown from the lawn and beds', 'Fallen branches and debris picked up', 'Beds edged and dead growth cut back', 'Waste bagged, or hauled away if you ask'],
          excluded: ['Tree work and stump removal', 'Gutter cleaning', 'New plants or mulch (a separate service)', 'Yards larger than 20,000 sq ft (quoted on site)'],
          assumptions: ['The yard can be reached with a wheelbarrow', 'Bagged waste is left where your city collects it'],
        },
        media: YARD_PHOTOS,
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 200, // starting price, for the business to change: the smallest yard
          workSteps: cleanupSteps,
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1500 },
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'How big is the yard?', fieldId: 'yc_size', type: 'dropdown', required: true, criticalForPricing: true, options: SIZES.map((s) => s.answer), helpText: SIZE_HELP },
          { label: 'How much is there to clear?', fieldId: 'yc_amount', type: 'dropdown', required: true, criticalForPricing: true, options: ['Light: leaves and a few branches', HEAVY] },
          { label: 'Should we haul the waste away?', fieldId: 'yc_haul', type: 'dropdown', required: true, criticalForPricing: true, options: [HAUL, 'No, bag it for the city to collect'] },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Planting',
      description: 'Shrubs, small trees and flowers planted, priced for each plant.',
      draft: {
        scope: {
          included: ['Each plant dug in at the right depth', 'Soil amendment and a first watering', 'Staking of trees where they need it', 'Clean-up of the beds and walks'],
          excluded: ['Mulch (an optional extra)', 'Irrigation', 'Removing old plants, sod or stumps', 'A planting design'],
          assumptions: ['The beds are ready to plant', 'Plants we supply are 3-gallon shrubs and 15-gallon trees of common varieties'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance: 'Optional: each bed or spot where the plants go.',
          requiredAngles: [{ id: 'beds', label: 'Each bed or spot', guidance: 'One photo of each place a plant goes' }],
        },
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'plant',
          baseFee: 0,
          minimumCharge: 150, // starting price, for the business to change
          workSteps: plantingSteps,
          addOns: [{ name: 'Mulch, one cubic yard', price: 110, description: 'One cubic yard of mulch spread over the beds, about 100 sq ft' }],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 3000 },
        },
        expectedSignals: [],
        suggestedFields: plantingFields,
      },
      addons: [{ id: 'addon_mulch', label: 'Mulch, one cubic yard', price: 110, triggerKeywords: ['mulch'] }],
      multipliers: [],
      promptContext: PROMPT,
    },
  ],
}
