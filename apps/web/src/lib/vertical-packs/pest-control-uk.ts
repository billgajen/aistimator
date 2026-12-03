/**
 * Pest control pack — United Kingdom (T-226), the UK version of pest-control-us.ts.
 *
 * PURE DATA. Priced only from the customer's answers: the size of the home,
 * where to treat, where the rats or mice are, and what a survey is for.
 * Nothing is measured from a photo, so photos are optional (the photo rule,
 * T-223); a photo of the pest or of the damage helps the business.
 *
 * The UK has no termites in homes, so the US termite inspection becomes the
 * pest survey UK firms sell: a check of the home, or a written report for a
 * purchase or a mortgage. Homes are sized by bedrooms, as UK firms price them.
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 * They include VAT, as UK cost guides show them, and are round national
 * figures outside London; the business checks and changes them to its own
 * before it goes live.
 */

import type { WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

const HOME_SIZES = [
  { key: 'small', answer: '1 or 2 bedrooms', line: 'home of 1 or 2 bedrooms', cost: 110 }, // src: PST-FS, PST-PLAN
  { key: 'medium', answer: '3 bedrooms', line: 'home of 3 bedrooms', cost: 140 }, // src: PST-FS, PST-PLAN
  { key: 'large', answer: '4 bedrooms', line: 'home of 4 bedrooms', cost: 170 }, // src: PST-FS, PST-PLAN
  { key: 'very_large', answer: '5 bedrooms or more', line: 'home of 5 bedrooms or more', cost: 200 }, // src: PST-FS, PST-PLAN
] as const

const OUTSIDE_ONLY = 'Outside only'
const LOFT = 'Loft'
const UNDERFLOOR = 'Under the floorboards or in the cellar'
const SEAL_YES = 'Yes, seal them'
const OWN_HOME = 'A check of my own home'
const PURCHASE = 'A purchase or mortgage (written report)'

const treatmentSteps: WorkStepConfig[] = [
  ...HOME_SIZES.map((size) => ({
    id: `gp_${size.key}`,
    name: `Pest treatment, ${size.line}`,
    description: 'Inspection and treatment, inside and around the outside of the home',
    costType: 'fixed' as const,
    defaultCost: size.cost, // starting price, for the business to change
    optional: true,
    when: { fieldId: 'gp_size', operator: 'equals' as const, equals: size.answer },
  })),
  {
    id: 'gp_outside_only',
    name: 'Outside only',
    description: 'Less when only the outside of the home is treated',
    costType: 'percent',
    defaultCost: -20, // starting percentage, for the business to change
    percentOf: HOME_SIZES.map((size) => `gp_${size.key}`),
    optional: true,
    when: { fieldId: 'gp_where', operator: 'equals', equals: OUTSIDE_ONLY },
  },
]

const PROMPT = 'The price comes from the customer\'s answers. Describe what the photos show; never name a pest or estimate how bad the problem is as a fact from a photo.'

export const pestControlPackUK: VerticalPack = {
  id: 'pest-control-uk',
  name: 'Pest control (UK)',
  description: 'Insect treatments, rat and mouse control and pest surveys, priced from a few answers.',
  icon: '🐜',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Insect Pest Treatment',
      description: 'A one-off treatment for common household insects such as ants, fleas and spiders, inside and out.',
      draft: {
        scope: {
          included: [
            'Inspection of the home',
            'Treatment inside, and around the outside of the home',
            'Treatment of entry points, skirting boards and other problem spots',
            'Advice on keeping them out',
          ],
          excluded: ['Bed bugs, rats and mice (separate services)', 'Birds, squirrels, foxes and other wildlife', 'Repairs to the home'],
          assumptions: ['People and pets can stay out of treated rooms until they are dry', 'Every room and the outside of the home can be reached'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance: 'Optional: a close photo of the pest if you can, and of where you see them.',
          requiredAngles: [
            { id: 'pest', label: 'The pest, if you can', guidance: 'As close and sharp as you can get' },
            { id: 'where', label: 'Where you see them', guidance: 'The room or the spot outside' },
          ],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 0,
          workSteps: treatmentSteps,
          addOns: [
            { name: 'Follow-up visit', price: 80, description: 'A second treatment two to four weeks later' }, // src: PST-PLAN
            { name: 'Wasp or hornet nest treatment', price: 80, description: 'One nest treated while we are there' }, // src: PST-FS
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 500 }, // src: derived, about 2.5x the largest home in PST-FS
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'How many bedrooms does your home have?', fieldId: 'gp_size', type: 'dropdown', required: true, criticalForPricing: true, options: HOME_SIZES.map((s) => s.answer) },
          { label: 'Where should we treat?', fieldId: 'gp_where', type: 'dropdown', required: true, criticalForPricing: true, options: ['Inside and outside', OUTSIDE_ONLY] },
          {
            label: 'Which pest is the problem?',
            fieldId: 'gp_pest',
            type: 'dropdown',
            required: true,
            options: ['Ants', 'Cockroaches', 'Spiders', 'Wasps or hornets', 'Fleas', 'Something else or not sure'],
            // it changes no price; the business needs to know what to bring
            infoOnly: true,
          },
        ],
      },
      addons: [
        { id: 'addon_follow_up', label: 'Follow-up visit', price: 80, triggerKeywords: ['follow-up', 'follow up', 'second visit'] }, // src: PST-PLAN
        { id: 'addon_nest', label: 'Wasp or hornet nest treatment', price: 80, triggerKeywords: ['wasp nest', 'hornet nest', 'nest'] }, // src: PST-FS
      ],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Rat and Mouse Control',
      description: 'Inspection, treatment and a follow-up visit for rats or mice, with the entry points sealed if you want.',
      draft: {
        scope: {
          included: [
            'Inspection for entry points and signs of rats or mice',
            'Traps or bait stations set',
            'One follow-up visit to check and remove them',
            'What we found, in writing',
          ],
          excluded: ['Repairs to chewed wiring, pipes or insulation', 'Clean-up of droppings and soiled insulation', 'Squirrels, birds and bats (bats are protected by law)'],
          assumptions: ['Sealing covers up to 5 entry points of ordinary size, such as air bricks and pipe gaps', 'The loft or the space under the floor can be reached safely'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance: 'Optional: droppings, chewed spots or holes, and where you have seen them.',
          requiredAngles: [
            { id: 'signs', label: 'Droppings, chewed spots or holes', guidance: 'A close photo of each' },
            { id: 'where', label: 'Where you have seen them', guidance: 'The room, loft or spot outside' },
          ],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 0,
          workSteps: [
            {
              id: 'rd_first_visit',
              name: 'Inspection and first treatment',
              description: 'Inspection, traps or bait stations set, and one follow-up visit',
              costType: 'fixed',
              defaultCost: 180, // src: PST-RODENT
              optional: false,
            },
            {
              id: 'rd_loft',
              name: 'Loft access',
              description: 'Working in the loft',
              costType: 'fixed',
              defaultCost: 40, // src: PST-RATE (about an hour more on site)
              optional: true,
              when: { fieldId: 'rd_where', operator: 'equals', equals: LOFT },
            },
            {
              id: 'rd_underfloor',
              name: 'Underfloor or cellar access',
              description: 'Working under the floorboards or in the cellar',
              costType: 'fixed',
              defaultCost: 40, // src: PST-RATE (about an hour more on site)
              optional: true,
              when: { fieldId: 'rd_where', operator: 'equals', equals: UNDERFLOOR },
            },
            {
              id: 'rd_exclusion',
              name: 'Sealing entry points',
              description: 'Up to 5 entry points sealed with rodent-proof mesh, covers or filler',
              costType: 'fixed',
              defaultCost: 200, // src: PST-PROOF
              optional: true,
              when: { fieldId: 'rd_seal', operator: 'equals', equals: SEAL_YES },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 800 }, // src: derived, about 2x the largest job in PST-RODENT plus PST-PROOF
        },
        expectedSignals: [],
        suggestedFields: [
          {
            label: 'Where have you seen or heard them?',
            fieldId: 'rd_where',
            type: 'dropdown',
            required: true,
            criticalForPricing: true,
            options: ['Kitchen or living areas', LOFT, UNDERFLOOR, 'Garage or shed', 'Not sure'],
          },
          { label: 'Do you want the entry points sealed?', fieldId: 'rd_seal', type: 'dropdown', required: true, criticalForPricing: true, options: [SEAL_YES, 'No, treatment only'] },
          // it changes no price; the business needs to know what to bring
          { label: 'Mice or rats?', fieldId: 'rd_kind', type: 'dropdown', required: true, options: ['Mice', 'Rats', 'Not sure'], infoOnly: true },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Pest Survey',
      description: 'A pest survey of the home, with a written report when a purchase or a mortgage needs one.',
      draft: {
        scope: {
          included: ['Inspection of the inside and the outside of the home', 'The loft and the space under the floor where they can be reached', 'What we found, in writing'],
          excluded: ['Treatment (quoted after the survey)', 'Repairs to damaged wood or walls', 'Lifting floors or opening walls'],
          assumptions: ['Every room, the loft and the space under the floor can be reached'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 4,
          photoGuidance: 'Optional: any droppings, nests, holes or damaged wood you have found.',
          requiredAngles: [{ id: 'signs', label: 'Anything you have found', guidance: 'Droppings, nests, holes or damaged wood, close up' }],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 100, // src: PST-SURVEY (the plain survey)
          workSteps: [
            {
              id: 'ti_own_home',
              name: 'Pest survey',
              description: 'A survey of the home, with what we found in writing',
              costType: 'fixed',
              defaultCost: 100, // src: PST-SURVEY
              optional: true,
              when: { fieldId: 'ti_purpose', operator: 'equals', equals: OWN_HOME },
            },
            {
              id: 'ti_report',
              name: 'Pest survey with written report',
              description: 'The pre-purchase or mortgage report a buyer or a lender asks for',
              costType: 'fixed',
              defaultCost: 150, // src: PST-SURVEY
              optional: true,
              when: { fieldId: 'ti_purpose', operator: 'equals', equals: PURCHASE },
            },
            {
              id: 'ti_underfloor',
              name: 'Underfloor or cellar check',
              description: 'Going under the floorboards or into the cellar',
              costType: 'fixed',
              defaultCost: 40, // src: PST-RATE (about an hour more on site)
              optional: true,
              when: { fieldId: 'ti_underfloor_space', operator: 'equals', equals: 'Yes' },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 400 }, // src: derived, about 2x the report survey in PST-SURVEY
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'What is the survey for?', fieldId: 'ti_purpose', type: 'dropdown', required: true, criticalForPricing: true, options: [OWN_HOME, PURCHASE] },
          {
            label: 'Does the home have a cellar or a space under the floorboards?',
            fieldId: 'ti_underfloor_space',
            type: 'dropdown',
            required: true,
            criticalForPricing: true,
            options: ['No', 'Yes', 'Not sure'],
            helpText: 'Older homes with wooden floors and air bricks often have one.',
          },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
  ],
}
