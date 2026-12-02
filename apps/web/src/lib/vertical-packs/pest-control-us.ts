/**
 * Pest control pack — United States (T-224).
 *
 * PURE DATA. Priced only from the customer's answers: the size of the home,
 * where to treat, where the rodents are, and what an inspection is for.
 * Nothing is measured from a photo, so photos are optional (the photo rule,
 * T-223); a photo of the pest or of the damage helps the business.
 *
 * STARTING PRICES: every rate below is a typical US starting price for the
 * business to check and change to its own before it goes live. They are
 * round national figures, not a quote for any area (OWNER-TODO.md, T-224).
 */

import type { WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

const HOME_SIZES = [
  { key: 'small', answer: 'Under 1,500 sq ft', line: 'home under 1,500 sq ft', cost: 150 },
  { key: 'medium', answer: '1,500 to 2,500 sq ft', line: 'home of 1,500 to 2,500 sq ft', cost: 185 },
  { key: 'large', answer: '2,500 to 4,000 sq ft', line: 'home of 2,500 to 4,000 sq ft', cost: 225 },
  { key: 'very_large', answer: 'Over 4,000 sq ft', line: 'home over 4,000 sq ft', cost: 275 },
] as const

const OUTSIDE_ONLY = 'Outside only'
const ATTIC = 'Attic'
const CRAWL = 'Crawl space or basement'
const SEAL_YES = 'Yes, seal them'
const OWN_HOME = 'A check of my own home'
const SALE = 'A home sale or loan (official report)'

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

export const pestControlPackUS: VerticalPack = {
  id: 'pest-control-us',
  name: 'Pest control (US)',
  description: 'General pest treatment, rodent control and termite inspections, priced from a few answers.',
  icon: '🐜',
  rateCurrency: 'USD',
  region: 'US',
  services: [
    {
      name: 'General Pest Treatment',
      description: 'A one-time treatment for common household pests, inside and out.',
      draft: {
        scope: {
          included: [
            'Inspection of the home',
            'Treatment inside, and around the outside of the home',
            'Treatment of entry points, baseboards and other problem spots',
            'Advice on keeping them out',
          ],
          excluded: ['Termites, bed bugs and rodents (separate services)', 'Wildlife removal', 'Repairs to the home'],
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
            { name: 'Follow-up visit', price: 75, description: 'A second treatment two to four weeks later' },
            { name: 'Wasp or hornet nest removal', price: 95, description: 'One nest treated and taken down' },
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 800 },
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'About how big is your home?', fieldId: 'gp_size', type: 'dropdown', required: true, criticalForPricing: true, options: HOME_SIZES.map((s) => s.answer) },
          { label: 'Where should we treat?', fieldId: 'gp_where', type: 'dropdown', required: true, criticalForPricing: true, options: ['Inside and outside', OUTSIDE_ONLY] },
          {
            label: 'Which pest is the problem?',
            fieldId: 'gp_pest',
            type: 'dropdown',
            required: true,
            options: ['Ants', 'Roaches', 'Spiders', 'Wasps or hornets', 'Fleas', 'Something else or not sure'],
            // it changes no price; the business needs to know what to bring
            infoOnly: true,
          },
        ],
      },
      addons: [
        { id: 'addon_follow_up', label: 'Follow-up visit', price: 75, triggerKeywords: ['follow-up', 'follow up', 'second visit'] },
        { id: 'addon_nest', label: 'Wasp or hornet nest removal', price: 95, triggerKeywords: ['wasp nest', 'hornet nest', 'nest'] },
      ],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Rodent Control',
      description: 'Inspection, trapping and a follow-up visit for mice or rats, with the entry points sealed if you want.',
      draft: {
        scope: {
          included: [
            'Inspection for entry points and signs of rodents',
            'Traps or bait stations set',
            'One follow-up visit to check and remove them',
            'What we found, in writing',
          ],
          excluded: ['Repairs to chewed wiring, ducts or insulation', 'Clean-up of droppings and soiled insulation', 'Squirrels, raccoons, bats and other wildlife'],
          assumptions: ['Sealing covers up to 5 entry points of ordinary size', 'The attic or crawl space can be reached safely'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance: 'Optional: droppings, chewed spots or holes, and where you have seen them.',
          requiredAngles: [
            { id: 'signs', label: 'Droppings, chewed spots or holes', guidance: 'A close photo of each' },
            { id: 'where', label: 'Where you have seen them', guidance: 'The room, attic or spot outside' },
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
              defaultCost: 225, // starting price, for the business to change
              optional: false,
            },
            {
              id: 'rd_attic',
              name: 'Attic access',
              description: 'Working in the attic',
              costType: 'fixed',
              defaultCost: 75, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'rd_where', operator: 'equals', equals: ATTIC },
            },
            {
              id: 'rd_crawl',
              name: 'Crawl space or basement access',
              description: 'Working in the crawl space or basement',
              costType: 'fixed',
              defaultCost: 75, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'rd_where', operator: 'equals', equals: CRAWL },
            },
            {
              id: 'rd_exclusion',
              name: 'Sealing entry points',
              description: 'Up to 5 entry points sealed with rodent-proof material',
              costType: 'fixed',
              defaultCost: 250, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'rd_seal', operator: 'equals', equals: SEAL_YES },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1200 },
        },
        expectedSignals: [],
        suggestedFields: [
          {
            label: 'Where have you seen or heard them?',
            fieldId: 'rd_where',
            type: 'dropdown',
            required: true,
            criticalForPricing: true,
            options: ['Kitchen or living areas', ATTIC, CRAWL, 'Garage', 'Not sure'],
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
      name: 'Termite Inspection',
      description: 'A termite inspection of the home, with the official report when a sale or a loan needs one.',
      draft: {
        scope: {
          included: ['Inspection of the inside, the outside and the foundation', 'The attic and crawl space where they can be reached', 'What we found, in writing'],
          excluded: ['Termite treatment (quoted after the inspection)', 'Repairs to damaged wood', 'Opening walls or floors'],
          assumptions: ['Every room, the attic and the crawl space can be reached'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 4,
          photoGuidance: 'Optional: any damaged wood, mud tubes or wings you have found.',
          requiredAngles: [{ id: 'signs', label: 'Anything you have found', guidance: 'Damaged wood, mud tubes or wings, close up' }],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 95, // starting price, for the business to change: the plain inspection
          workSteps: [
            {
              id: 'ti_own_home',
              name: 'Termite inspection',
              description: 'An inspection of the home, with what we found in writing',
              costType: 'fixed',
              defaultCost: 95, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'ti_purpose', operator: 'equals', equals: OWN_HOME },
            },
            {
              id: 'ti_report',
              name: 'Termite inspection with official report',
              description: 'The wood-destroying insect report a lender or a buyer asks for',
              costType: 'fixed',
              defaultCost: 150, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'ti_purpose', operator: 'equals', equals: SALE },
            },
            {
              id: 'ti_crawl',
              name: 'Crawl space inspection',
              description: 'Going into the crawl space',
              costType: 'fixed',
              defaultCost: 50, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'ti_crawl_space', operator: 'equals', equals: 'Yes' },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 600 },
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'What is the inspection for?', fieldId: 'ti_purpose', type: 'dropdown', required: true, criticalForPricing: true, options: [OWN_HOME, SALE] },
          { label: 'Does the home have a crawl space?', fieldId: 'ti_crawl_space', type: 'dropdown', required: true, criticalForPricing: true, options: ['No', 'Yes', 'Not sure'] },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
  ],
}
