/**
 * Tree surgery pack — United Kingdom (T-226).
 *
 * PURE DATA. Priced only from the customer's answers. Each service is a price
 * list by size: the customer says how many trees of each height (judged
 * against the house), or how many stumps of each width (an unanswered count
 * means none, and the form asks for at least one). A tree's height is not
 * measured from a photo, so photos are optional (the photo rule, T-223); they
 * show the business the tree and what is around it.
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 * They include VAT as UK customers see them in cost guides, and are round
 * national figures for the business to check and change to its own before it
 * goes live, not a quote for any area (London is often higher).
 */

import type { SuggestedField, WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

/** Tree heights a customer can judge against a house, with each service's starting price for one tree */
const HEIGHTS = [
  { key: 'small', label: 'Small tree', ask: 'small trees (under 8 m, no taller than a two-storey house)', trim: 250, removal: 350 }, // src: TC-1, TC-2
  { key: 'medium', label: 'Medium tree', ask: 'medium trees (8 to 15 m, taller than a two-storey house)', trim: 450, removal: 750 }, // src: TC-1, TC-2
  { key: 'large', label: 'Large tree', ask: 'large trees (15 to 23 m, more than twice as tall as a two-storey house)', trim: 800, removal: 1500 }, // src: TC-1, TC-3
] as const

const STUMPS = [
  { key: 'small', label: 'Small stump', ask: 'small stumps (under 30 cm across)', cost: 90 }, // src: TC-4
  { key: 'medium', label: 'Medium stump', ask: 'medium stumps (30 to 60 cm across)', cost: 150 }, // src: TC-4
  { key: 'large', label: 'Large stump', ask: 'large stumps (over 60 cm across)', cost: 300 }, // src: TC-4
] as const

const HAZARD_OPTIONS = ['No', 'Yes', 'Not sure']
const LEAVE_WOOD = 'Leave the wood for me'
const HAUL_GRINDINGS = 'Take them away'

/** One price for each tree of each height, counted by the customer */
const treeSteps = (prefix: string, work: string, description: string, price: (h: (typeof HEIGHTS)[number]) => number): WorkStepConfig[] =>
  HEIGHTS.map((height) => ({
    id: `${prefix}_${height.key}`,
    name: `${height.label} ${work}`,
    description,
    costType: 'per_unit' as const,
    defaultCost: price(height), // starting price for one tree, for the business to change
    optional: false,
    unitLabel: 'tree',
    quantitySource: { type: 'form_field' as const, fieldId: `${prefix}_${height.key}_count`, missingMeansZero: true },
  }))

const treeFields = (prefix: string): SuggestedField[] =>
  HEIGHTS.map((height) => ({
    label: `How many ${height.ask}?`,
    fieldId: `${prefix}_${height.key}_count`,
    type: 'number' as const,
    required: false,
    // Not criticalForPricing: a price list must accept "just the one large tree" (blank = none, T-131)
    helpText: 'Leave blank for none.',
  }))

/** More time and care where a tree is close to power lines or over a building */
const hazardStep = (prefix: string): WorkStepConfig => ({
  id: `${prefix}_hazard`,
  name: 'Close to power lines or a building',
  description: 'Branches lowered by rope, and more time, where a tree is close to power lines or over a building',
  costType: 'percent',
  defaultCost: 25, // starting percentage, for the business to change
  percentOf: HEIGHTS.map((height) => `${prefix}_${height.key}`),
  optional: true,
  when: { fieldId: `${prefix}_hazard_near`, operator: 'equals', equals: 'Yes' },
})

const hazardField = (prefix: string): SuggestedField => ({
  label: 'Is any tree close to power lines, or over a building?',
  fieldId: `${prefix}_hazard_near`,
  type: 'dropdown',
  required: true,
  criticalForPricing: true,
  options: HAZARD_OPTIONS,
})

const TREE_PHOTOS = {
  minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
  maxPhotos: 8,
  photoGuidance: 'Each tree, whole, with the house in the photo if you can. Then anything under or beside it.',
  requiredAngles: [
    { id: 'whole_tree', label: 'Each whole tree', guidance: 'Step back so the top and the base are in frame, with the house beside it if you can' },
    { id: 'around', label: 'What is under and beside it', guidance: 'Power lines, the roof, a fence or a shed close to the tree' },
  ],
}

const PROMPT = 'The price comes from the customer\'s answers. Describe what the photos show of each tree and what is around it; never estimate a tree\'s height or a stump\'s width from a photo.'

const TPO_EXCLUDED = 'Council consent for a tree with a Tree Preservation Order or in a conservation area'

export const treeCarePackUK: VerticalPack = {
  id: 'tree-care-uk',
  name: 'Tree surgery (UK)',
  description: 'Tree pruning, tree felling and stump grinding, priced for each tree or stump by its size.',
  icon: '🌳',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Tree Pruning',
      description: 'Trees pruned and shaped, with the cuttings chipped and taken away.',
      draft: {
        scope: {
          included: ['Dead, damaged and crossing branches pruned', 'The crown thinned, lifted or reduced as agreed', 'Cuttings chipped and taken away', 'Tidying of the lawn and paths'],
          excluded: ['Trees over 23 m (quoted on site)', 'Work near overhead power lines (the network operator does this)', 'Stump grinding (a separate service)', TPO_EXCLUDED],
          assumptions: ['The chipper can get close to the trees', 'Heights are your own estimate and are checked on site'],
        },
        media: TREE_PHOTOS,
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'tree',
          baseFee: 0,
          minimumCharge: 200, // src: TC-3 (the usual minimum charge)
          workSteps: [...treeSteps('tt', 'pruning', 'One tree pruned, with its cuttings chipped and taken away', (h) => h.trim), hazardStep('tt')],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1600 }, // src: derived: about 2x the large tree pruning price (TC-1)
        },
        expectedSignals: [],
        suggestedFields: [...treeFields('tt'), hazardField('tt')],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Tree Felling',
      description: 'Trees taken down and taken away, with the stump cut low to the ground.',
      draft: {
        scope: {
          included: ['The tree felled, or taken down in sections', 'The stump cut low to the ground', 'Branches chipped and the wood taken away', 'Tidying of the lawn and paths'],
          excluded: ['Stump grinding (a separate service)', 'Trees over 23 m, or ones that need a crane (quoted on site)', TPO_EXCLUDED, 'Repairs to lawns or borders'],
          assumptions: ['The chipper can get close to the trees', 'Heights are your own estimate and are checked on site'],
        },
        media: TREE_PHOTOS,
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'tree',
          baseFee: 0,
          minimumCharge: 350, // src: TC-2 (one small tree)
          workSteps: [
            ...treeSteps('tr', 'felling', 'One tree taken down, chipped and taken away', (h) => h.removal),
            hazardStep('tr'),
            {
              id: 'tr_wood_left',
              name: 'Wood left on site',
              description: 'Less when the trunk wood is cut into logs and left for you',
              costType: 'percent',
              defaultCost: -10, // starting percentage, for the business to change
              percentOf: HEIGHTS.map((height) => `tr_${height.key}`),
              optional: true,
              when: { fieldId: 'tr_wood', operator: 'equals', equals: LEAVE_WOOD },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 3000 }, // src: derived: about 2x the large tree felling price (TC-3)
        },
        expectedSignals: [],
        suggestedFields: [
          ...treeFields('tr'),
          hazardField('tr'),
          { label: 'What should happen to the wood?', fieldId: 'tr_wood', type: 'dropdown', required: true, criticalForPricing: true, options: ['Take everything away', LEAVE_WOOD] },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Stump Grinding',
      description: 'Stumps ground out below the level of the lawn.',
      draft: {
        scope: {
          included: ['Each stump ground to about 15 cm below the ground', 'Grindings raked back into the hole', 'Tidying of the area'],
          excluded: ['Roots that run along the surface beyond the stump', 'Topsoil and grass seed or turf', 'Stumps beside buried pipes or cables until they are found'],
          assumptions: ['The grinder can reach the stump through a 75 cm gate', 'You tell us of any buried pipes or cables you know of before work starts'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance: 'Optional: each stump from above, with a tape measure or a shoe beside it, and the way in to it.',
          requiredAngles: [
            { id: 'stump', label: 'Each stump', guidance: 'From above, with a tape measure or a shoe beside it' },
            { id: 'way_in', label: 'The way in', guidance: 'The gate or path the grinder comes through' },
          ],
        },
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'stump',
          baseFee: 0,
          minimumCharge: 100, // src: TC-4 (the usual minimum call-out)
          workSteps: [
            ...STUMPS.map((stump) => ({
              id: `sg_${stump.key}`,
              name: `${stump.label} grinding`,
              description: 'One stump ground out, with the grindings raked back into the hole',
              costType: 'per_unit' as const,
              defaultCost: stump.cost, // starting price for one stump, for the business to change
              optional: false,
              unitLabel: 'stump',
              quantitySource: { type: 'form_field' as const, fieldId: `sg_${stump.key}_count`, missingMeansZero: true },
            })),
            {
              id: 'sg_haul',
              name: 'Grindings taken away',
              description: 'The grindings loaded and taken away',
              costType: 'fixed',
              defaultCost: 60, // src: TC-4
              optional: true,
              when: { fieldId: 'sg_grindings', operator: 'equals', equals: HAUL_GRINDINGS },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1000 }, // src: derived: about 2x a stump grinder's day rate (TC-4)
        },
        expectedSignals: [],
        suggestedFields: [
          ...STUMPS.map((stump) => ({
            label: `How many ${stump.ask}?`,
            fieldId: `sg_${stump.key}_count`,
            type: 'number' as const,
            required: false,
            // Not criticalForPricing: a price list must accept "just the one stump" (blank = none, T-131)
            helpText: 'Leave blank for none.',
          })),
          { label: 'What should happen to the grindings?', fieldId: 'sg_grindings', type: 'dropdown', required: true, criticalForPricing: true, options: ['Leave them to fill the hole', HAUL_GRINDINGS] },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
  ],
}
