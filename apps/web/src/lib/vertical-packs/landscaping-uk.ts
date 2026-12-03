/**
 * Gardening and landscaping pack — United Kingdom (T-226).
 *
 * PURE DATA. Priced only from the customer's answers: the size of the lawn or
 * garden in plain sizes, how often, how much there is to clear, and how many
 * plants. A lawn cannot be measured from a photo, so nothing is, and photos
 * are optional (the photo rule, T-223).
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 * They include VAT as UK customers see them in cost guides, and are round
 * national figures for the business to check and change to its own before it
 * goes live, not a quote for any area (London is often higher).
 */

import type { SuggestedField, WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

/** The garden sizes a customer picks from, with each service's starting price for that size */
const SIZES = [
  { key: 'small', answer: 'Small (up to 50 m²)', line: 'small', mowing: 25, clearance: 180 }, // src: LA-1, LA-3
  { key: 'medium', answer: 'Medium (50 to 150 m²)', line: 'medium', mowing: 35, clearance: 350 }, // src: LA-1, LA-3
  { key: 'large', answer: 'Large (150 to 400 m²)', line: 'large', mowing: 55, clearance: 600 }, // src: LA-1, LA-3
] as const
const SIZE_HELP = 'A typical back garden is small or medium. A tennis court is about 260 m².'

const TWO_WEEKS = 'Every two weeks'
const HEAVY = 'Heavy: thick leaves, overgrowth or storm debris'
const HAUL = 'Yes, take it away'
const WE_SUPPLY = 'Please supply them'

const mowingSteps: WorkStepConfig[] = [
  ...SIZES.map((size) => ({
    id: `lm_${size.key}`,
    name: `Grass cutting, ${size.line} lawn`,
    description: 'Mowing, edging, strimming and blowing off the paths',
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
    name: `Garden clearance, ${size.line} garden`,
    description: 'Leaves, fallen branches and dead growth cleared from the lawn and borders',
    costType: 'fixed' as const,
    defaultCost: size.clearance, // starting price, for the business to change
    optional: true,
    when: { fieldId: 'yc_size', operator: 'equals' as const, equals: size.answer },
  })),
  {
    id: 'yc_heavy',
    name: 'Heavy clearance',
    description: 'More time for thick leaves, overgrowth or storm debris',
    costType: 'percent',
    defaultCost: 40, // starting percentage, for the business to change
    percentOf: SIZES.map((size) => `yc_${size.key}`),
    optional: true,
    when: { fieldId: 'yc_amount', operator: 'equals', equals: HEAVY },
  },
  {
    id: 'yc_haul_away',
    name: 'Green waste removal',
    description: 'Loading the garden waste and taking it to a licensed site',
    costType: 'fixed',
    defaultCost: 80, // src: LA-4
    optional: true,
    when: { fieldId: 'yc_haul', operator: 'equals', equals: HAUL },
  },
]

/** Planting is a price list: the labour for each plant, and the plant itself when the business supplies it */
const PLANTS = [
  { key: 'shrub', label: 'Shrub', ask: 'How many shrubs?', unit: 'shrub', labour: 15, supply: 20 }, // src: LA-7, LA-8
  { key: 'tree', label: 'Small tree', ask: 'How many small trees (up to 2.5 m tall)?', unit: 'tree', labour: 60, supply: 100 }, // src: LA-9, LA-8
  { key: 'flower', label: 'Flower or perennial', ask: 'How many flowers or perennials?', unit: 'plant', labour: 5, supply: 10 }, // src: LA-7, LA-8
] as const

const plantingSteps: WorkStepConfig[] = PLANTS.flatMap((plant) => [
  {
    id: `pl_${plant.key}_planting`,
    name: `${plant.label} planting`,
    description: 'Dug in at the right depth, with compost and a first watering',
    costType: 'per_unit' as const,
    defaultCost: plant.labour, // starting price, for the business to change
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

const PROMPT = 'The price comes from the customer\'s answers. Describe what the photos show of the garden; never estimate the size of a lawn or a garden from a photo.'

const GARDEN_PHOTOS = {
  minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
  maxPhotos: 6,
  photoGuidance: 'Optional: the front garden and the back garden, each from a corner.',
  requiredAngles: [
    { id: 'front', label: 'The front garden', guidance: 'From a corner, so the whole garden is in frame' },
    { id: 'back', label: 'The back garden', guidance: 'From a corner, so the whole garden is in frame' },
  ],
}

export const landscapingPackUK: VerticalPack = {
  id: 'landscaping-uk',
  name: 'Gardening and landscaping (UK)',
  description: 'Regular grass cutting, garden clearance and planting, priced by the size of the garden and what goes in it.',
  icon: '🌿',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Grass Cutting Plan',
      description: 'Regular grass cutting through the season. The price is for each visit, by the size of your lawn.',
      draft: {
        scope: {
          included: ['Mowing of the front and back lawn', 'Edging along paths, drives and borders', 'Strimming around fences and trees', 'Clippings blown off the paths and the drive'],
          excluded: ['Leaf clearance (a separate service)', 'Weeding of borders', 'Lawns larger than 400 m² (quoted on site)'],
          assumptions: ['The price is for each visit', 'The lawn is clear of toys, furniture and pet mess', 'Side gates are at least 90 cm wide'],
        },
        media: GARDEN_PHOTOS,
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 0,
          workSteps: mowingSteps,
          addOns: [
            { name: 'Hedge and shrub trimming', price: 120, description: 'Hedges and shrubs trimmed and the cuttings taken away' }, // src: LA-5
            { name: 'Lawn feed and weed treatment', price: 50, description: 'One application over the whole lawn' }, // src: LA-2
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 450 }, // src: derived: about 2x the largest visit with both extras (LA-1, LA-5, LA-2)
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'How big is the lawn?', fieldId: 'lm_size', type: 'dropdown', required: true, criticalForPricing: true, options: SIZES.map((s) => s.answer), helpText: SIZE_HELP },
          { label: 'How often should we cut the grass?', fieldId: 'lm_often', type: 'dropdown', required: true, criticalForPricing: true, options: ['Every week', TWO_WEEKS] },
        ],
      },
      addons: [
        { id: 'addon_hedges', label: 'Hedge and shrub trimming', price: 120, triggerKeywords: ['hedge', 'hedges', 'shrub', 'bushes'] }, // src: LA-5
        { id: 'addon_lawn_feed', label: 'Lawn feed and weed treatment', price: 50, triggerKeywords: ['feed and weed', 'lawn feed', 'fertiliser', 'weed control'] }, // src: LA-2
      ],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Garden Clearance',
      description: 'A spring or autumn clear-up: leaves, branches and overgrowth cleared.',
      draft: {
        scope: {
          included: ['Leaves raked or blown from the lawn and borders', 'Fallen branches and debris picked up', 'Borders edged and dead growth cut back', 'Waste bagged, or taken away if you ask'],
          excluded: ['Tree surgery and stump removal', 'Gutter cleaning', 'New plants or bark mulch (a separate service)', 'Gardens larger than 400 m² (quoted on site)'],
          assumptions: ['The garden can be reached with a wheelbarrow', 'Bagged waste is left for your garden waste bin or a trip to the tip'],
        },
        media: GARDEN_PHOTOS,
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 180, // src: LA-3 (the smallest garden)
          workSteps: cleanupSteps,
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1800 }, // src: derived: about 2x the largest heavy clearance with waste removal (LA-3, LA-4)
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'How big is the garden?', fieldId: 'yc_size', type: 'dropdown', required: true, criticalForPricing: true, options: SIZES.map((s) => s.answer), helpText: SIZE_HELP },
          { label: 'How much is there to clear?', fieldId: 'yc_amount', type: 'dropdown', required: true, criticalForPricing: true, options: ['Light: leaves and a few branches', HEAVY] },
          { label: 'Should we take the waste away?', fieldId: 'yc_haul', type: 'dropdown', required: true, criticalForPricing: true, options: [HAUL, 'No, leave it bagged for me'] },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Garden Planting',
      description: 'Shrubs, small trees and flowers planted, priced for each plant.',
      draft: {
        scope: {
          included: ['Each plant dug in at the right depth', 'Compost and a first watering', 'Staking of trees where they need it', 'Tidying of the borders and paths'],
          excluded: ['Bark mulch (an optional extra)', 'Watering systems', 'Removing old plants, turf or stumps', 'A planting design'],
          assumptions: ['The borders are ready to plant', 'Plants we supply are shrubs in 2 to 5 litre pots and trees 1.5 to 2 m tall, of common varieties'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance: 'Optional: each border or spot where the plants go.',
          requiredAngles: [{ id: 'beds', label: 'Each border or spot', guidance: 'One photo of each place a plant goes' }],
        },
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'plant',
          baseFee: 0,
          minimumCharge: 75, // src: LA-7 (about three hours of a gardener's time)
          workSteps: plantingSteps,
          addOns: [{ name: 'Bark mulch, one bulk bag', price: 150, description: 'One bulk bag of bark mulch spread over the borders, about 10 m²' }], // src: LA-6
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1200 }, // src: derived: about 2x a large garden tree supplied and planted (LA-9)
        },
        expectedSignals: [],
        suggestedFields: plantingFields,
      },
      addons: [{ id: 'addon_mulch', label: 'Bark mulch, one bulk bag', price: 150, triggerKeywords: ['mulch', 'bark'] }], // src: LA-6
      multipliers: [],
      promptContext: PROMPT,
    },
  ],
}
