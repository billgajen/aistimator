/**
 * Tree care pack — United States (T-224).
 *
 * PURE DATA. Priced only from the customer's answers. Each service is a price
 * list by size: the customer says how many trees of each height (judged
 * against the house), or how many stumps of each width (an unanswered count
 * means none, and the form asks for at least one). A tree's height is not
 * measured from a photo, so photos are optional (the photo rule, T-223); they
 * show the business the tree and what is around it.
 *
 * STARTING PRICES: every rate below is a typical US starting price for the
 * business to check and change to its own before it goes live. They are
 * round national figures, not a quote for any area (OWNER-TODO.md, T-224).
 */

import type { SuggestedField, WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

/** Tree heights a customer can judge against a house, with each service's starting price for one tree */
const HEIGHTS = [
  { key: 'small', label: 'Small tree', ask: 'small trees (under 25 ft, no taller than a two-story house)', trim: 200, removal: 400 },
  { key: 'medium', label: 'Medium tree', ask: 'medium trees (25 to 50 ft, taller than a two-story house)', trim: 450, removal: 900 },
  { key: 'large', label: 'Large tree', ask: 'large trees (50 to 75 ft, more than twice as tall as a two-story house)', trim: 850, removal: 1800 },
] as const

const STUMPS = [
  { key: 'small', label: 'Small stump', ask: 'small stumps (under 12 inches across)', cost: 100 },
  { key: 'medium', label: 'Medium stump', ask: 'medium stumps (12 to 24 inches across)', cost: 175 },
  { key: 'large', label: 'Large stump', ask: 'large stumps (over 24 inches across)', cost: 300 },
] as const

const HAZARD_OPTIONS = ['No', 'Yes', 'Not sure']
const LEAVE_WOOD = 'Leave the wood for me'
const HAUL_GRINDINGS = 'Haul them away'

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

export const treeCarePackUS: VerticalPack = {
  id: 'tree-care-us',
  name: 'Tree care (US)',
  description: 'Tree trimming, tree removal and stump grinding, priced for each tree or stump by its size.',
  icon: '🌳',
  rateCurrency: 'USD',
  region: 'US',
  services: [
    {
      name: 'Tree Trimming',
      description: 'Trees pruned and shaped, with the cuttings chipped and hauled away.',
      draft: {
        scope: {
          included: ['Dead, damaged and crossing branches pruned', 'The crown thinned or raised as agreed', 'Cuttings chipped and hauled away', 'Clean-up of the lawn and walks'],
          excluded: ['Trees over 75 ft (quoted on site)', 'Work within 10 ft of high-voltage lines (the utility does this)', 'Stump grinding (a separate service)', 'Emergency storm work'],
          assumptions: ['The truck and chipper can get close to the trees', 'Heights are your own estimate and are checked on site'],
        },
        media: TREE_PHOTOS,
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'tree',
          baseFee: 0,
          minimumCharge: 200, // starting price, for the business to change
          workSteps: [...treeSteps('tt', 'trimming', 'One tree pruned, with its cuttings chipped and hauled away', (h) => h.trim), hazardStep('tt')],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 2500 },
        },
        expectedSignals: [],
        suggestedFields: [...treeFields('tt'), hazardField('tt')],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Tree Removal',
      description: 'Trees taken down and hauled away, with the stump cut low to the ground.',
      draft: {
        scope: {
          included: ['The tree felled, or taken down in sections', 'The stump cut low to the ground', 'Branches chipped and the wood hauled away', 'Clean-up of the lawn and walks'],
          excluded: ['Stump grinding (a separate service)', 'Trees over 75 ft, or ones that need a crane (quoted on site)', 'Permits where the city requires one', 'Repairs to lawns or beds'],
          assumptions: ['The truck and chipper can get close to the trees', 'Heights are your own estimate and are checked on site'],
        },
        media: TREE_PHOTOS,
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'tree',
          baseFee: 0,
          minimumCharge: 400, // starting price, for the business to change
          workSteps: [
            ...treeSteps('tr', 'removal', 'One tree taken down, chipped and hauled away', (h) => h.removal),
            hazardStep('tr'),
            {
              id: 'tr_wood_left',
              name: 'Wood left on site',
              description: 'Less when the trunk wood is cut to length and left for you',
              costType: 'percent',
              defaultCost: -10, // starting percentage, for the business to change
              percentOf: HEIGHTS.map((height) => `tr_${height.key}`),
              optional: true,
              when: { fieldId: 'tr_wood', operator: 'equals', equals: LEAVE_WOOD },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 4000 },
        },
        expectedSignals: [],
        suggestedFields: [
          ...treeFields('tr'),
          hazardField('tr'),
          { label: 'What should happen to the wood?', fieldId: 'tr_wood', type: 'dropdown', required: true, criticalForPricing: true, options: ['Haul everything away', LEAVE_WOOD] },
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
          included: ['Each stump ground to about 6 inches below the ground', 'Grindings raked back into the hole', 'Clean-up of the area'],
          excluded: ['Roots that run along the surface beyond the stump', 'Topsoil and grass seed', 'Stumps beside buried utilities until they are marked'],
          assumptions: ['The grinder can reach the stump through a 36-inch gate', 'Buried utilities are marked before work starts (call 811)'],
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
          minimumCharge: 125, // starting price, for the business to change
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
              name: 'Grindings hauled away',
              description: 'The grindings loaded and taken away',
              costType: 'fixed',
              defaultCost: 60, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'sg_grindings', operator: 'equals', equals: HAUL_GRINDINGS },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1500 },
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
