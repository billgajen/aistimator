/**
 * Cleaning pack — United Kingdom (T-226), the UK version of cleaning-us.ts.
 *
 * PURE DATA. Priced only from the customer's answers: how many bedrooms and
 * bathrooms, which kind of clean, and how often. Nothing is measured from a
 * photo, so photos are optional (the photo rule, T-223).
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 * They include VAT, as UK cost guides show them, and are round national
 * figures outside London; the business checks and changes them to its own
 * before it goes live.
 */

import type { SuggestedField, WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

const PHOTOS = {
  minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
  maxPhotos: 6,
  photoGuidance: 'Optional: one photo of the kitchen and one of each bathroom.',
  requiredAngles: [
    { id: 'kitchen', label: 'The kitchen', guidance: 'From the doorway, the whole room in frame' },
    { id: 'bathrooms', label: 'Each bathroom', guidance: 'One photo per bathroom' },
  ],
}

const PROMPT = 'The price comes from the customer\'s answers. Describe what the photos show; never estimate the size of the home or the time needed from a photo.'

/** The two counts every cleaning service is priced from */
const rooms = (prefix: string): SuggestedField[] => [
  { label: 'How many bedrooms?', fieldId: `${prefix}_bedrooms`, type: 'number', required: true, criticalForPricing: true },
  { label: 'How many bathrooms?', fieldId: `${prefix}_bathrooms`, type: 'number', required: true, criticalForPricing: true, helpText: 'Count a shower room or a downstairs toilet as one.' },
]

/** A price for each bedroom and each bathroom */
const roomSteps = (prefix: string, bedroom: number, bathroom: number, what: string): WorkStepConfig[] => [
  {
    id: `${prefix}_bedroom`,
    name: 'Bedroom',
    description: `${what} of each bedroom`,
    costType: 'per_unit',
    defaultCost: bedroom, // starting price, for the business to change
    optional: false,
    unitLabel: 'bedroom',
    quantitySource: { type: 'form_field', fieldId: `${prefix}_bedrooms` },
  },
  {
    id: `${prefix}_bathroom`,
    name: 'Bathroom',
    description: `${what} of each bathroom`,
    costType: 'per_unit',
    defaultCost: bathroom, // starting price, for the business to change
    optional: false,
    unitLabel: 'bathroom',
    quantitySource: { type: 'form_field', fieldId: `${prefix}_bathrooms` },
  },
]

const NOT_CLEANED = 'Not cleaned for a while'
const DEEP = 'Deep clean (lived-in home)'
const END_OF_TENANCY = 'End of tenancy clean (empty home)'
const WEEKLY = 'Every week'
const TWO_WEEKS = 'Every two weeks'
const FOUR_WEEKS = 'Every four weeks'

export const cleaningPackUK: VerticalPack = {
  id: 'cleaning-uk',
  name: 'Cleaning (UK)',
  description: 'One-off house cleans, deep and end of tenancy cleans, and regular cleaning, priced by bedrooms and bathrooms.',
  icon: '🧹',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'One-Off House Clean',
      description: 'A one-off standard clean of the whole home, priced by bedrooms and bathrooms.',
      draft: {
        scope: {
          included: [
            'Kitchen: worktops, sink, hob and the outside of appliances',
            'Bathrooms: toilet, bath or shower, basin and mirror',
            'Dusting of surfaces within reach',
            'Hoovering and mopping of all floors',
            'Bins emptied',
          ],
          excluded: ['Inside the oven or fridge (optional extras)', 'Windows', 'Laundry, ironing and washing up', 'Mould, pest or biohazard cleaning'],
          assumptions: ['Water and power are on', 'Floors and surfaces are clear enough to clean', 'We bring our own products and equipment'],
        },
        media: PHOTOS,
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'room',
          baseFee: 0,
          minimumCharge: 75, // src: CLN-REG (one-off clean £60–£120 outside London)
          workSteps: [
            {
              id: 'hc_common',
              name: 'Kitchen and living areas',
              description: 'Kitchen, living and dining rooms, hall, landing and stairs',
              costType: 'fixed',
              defaultCost: 40, // src: CLN-REG
              optional: false,
            },
            ...roomSteps('hc', 15, 20, 'Standard clean'), // src: CLN-REG
            {
              id: 'hc_heavier',
              name: 'Heavier clean',
              description: 'More time where the home has not been cleaned for a while',
              costType: 'percent',
              defaultCost: 25, // starting percentage, for the business to change
              percentOf: ['hc_common', 'hc_bedroom', 'hc_bathroom'],
              optional: true,
              when: { fieldId: 'hc_condition', operator: 'equals', equals: NOT_CLEANED },
            },
          ],
          addOns: [
            { name: 'Inside the oven', price: 60, description: 'The inside of the oven degreased and wiped out' }, // src: CLN-DEEP
            { name: 'Inside the fridge', price: 30, description: 'Shelves and drawers of the fridge emptied and wiped' }, // src: CLN-DEEP
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 400 }, // src: derived, about 2x the typical job in CLN-REG
        },
        expectedSignals: [],
        suggestedFields: [
          ...rooms('hc'),
          { label: 'How is the home right now?', fieldId: 'hc_condition', type: 'dropdown', required: true, criticalForPricing: true, options: ['Tidy, cleaned regularly', NOT_CLEANED] },
          // it changes no price; the business needs to know before the visit
          { label: 'Do you have pets?', fieldId: 'hc_pets', type: 'dropdown', required: true, options: ['No', 'Yes'], infoOnly: true },
        ],
      },
      addons: [
        { id: 'addon_oven', label: 'Inside the oven', price: 60, triggerKeywords: ['oven'] }, // src: CLN-DEEP
        { id: 'addon_fridge', label: 'Inside the fridge', price: 30, triggerKeywords: ['fridge', 'freezer'] }, // src: CLN-DEEP
      ],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Deep or End of Tenancy Cleaning',
      description: 'A top-to-bottom clean of a lived-in home, or of an empty home at the end of a tenancy.',
      draft: {
        scope: {
          included: [
            'Everything in a standard clean',
            'Skirting boards, door frames and light switches',
            'Limescale and soap scum removed in bathrooms',
            'End of tenancy: inside cupboards and drawers',
            'End of tenancy: inside the oven and the fridge',
          ],
          excluded: ['Carpet cleaning (an optional extra, by the room)', 'Outside windows', 'Washing walls or touching up paint', 'Mould, pest or biohazard cleaning'],
          assumptions: ['For an end of tenancy clean the home is empty', 'Water and power are on'],
        },
        media: PHOTOS,
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'room',
          baseFee: 0,
          minimumCharge: 180, // src: CLN-DEEP (1-bed deep clean from £180)
          workSteps: [
            {
              id: 'dc_common_deep',
              name: 'Kitchen and living areas, deep clean',
              description: 'Kitchen, living and dining rooms, hall, landing and stairs, top to bottom',
              costType: 'fixed',
              defaultCost: 90, // src: CLN-DEEP
              optional: true,
              when: { fieldId: 'dc_type', operator: 'equals', equals: DEEP },
            },
            {
              id: 'dc_common_move_out',
              name: 'Kitchen and living areas, end of tenancy clean',
              description: 'The same, with the inside of cupboards, the oven and the fridge',
              costType: 'fixed',
              defaultCost: 130, // src: CLN-EOT
              optional: true,
              when: { fieldId: 'dc_type', operator: 'equals', equals: END_OF_TENANCY },
            },
            ...roomSteps('dc', 45, 50, 'Deep clean'), // src: CLN-DEEP, CLN-EOT
          ],
          addOns: [
            { name: 'Inside windows', price: 40, description: 'The inside of the windows, sills and frames' }, // src: CLN-EOT
            { name: 'Carpet clean, one room', price: 30, description: 'The carpet of one room cleaned with a hot-water extraction machine' }, // src: CLN-EOT
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 700 }, // src: derived, about 2x the typical 3-bed job in CLN-DEEP and CLN-EOT
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'Which clean do you need?', fieldId: 'dc_type', type: 'dropdown', required: true, criticalForPricing: true, options: [DEEP, END_OF_TENANCY] },
          ...rooms('dc'),
        ],
      },
      addons: [
        { id: 'addon_inside_windows', label: 'Inside windows', price: 40, triggerKeywords: ['window', 'windows'] }, // src: CLN-EOT
        { id: 'addon_carpet_room', label: 'Carpet clean, one room', price: 30, triggerKeywords: ['carpet', 'carpets'] }, // src: CLN-EOT
      ],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Regular House Cleaning',
      description: 'Regular cleaning on a schedule. The price is for each visit, by bedrooms and bathrooms.',
      draft: {
        scope: {
          included: [
            'Kitchen: worktops, sink, hob and the outside of appliances',
            'Bathrooms: toilet, bath or shower, basin and mirror',
            'Dusting of surfaces within reach',
            'Hoovering and mopping of all floors',
            'Bins emptied',
          ],
          excluded: ['Inside the oven or fridge (optional extras)', 'Windows', 'Laundry, ironing and washing up'],
          assumptions: ['The price is for each visit', 'The same home, cleaned on the schedule you pick', 'We bring our own products and equipment'],
        },
        media: PHOTOS,
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'room',
          baseFee: 0,
          minimumCharge: 45, // src: CLN-REG (weekly visit £45–£75)
          workSteps: [
            {
              id: 'rc_common',
              name: 'Kitchen and living areas',
              description: 'Kitchen, living and dining rooms, hall, landing and stairs',
              costType: 'fixed',
              defaultCost: 30, // src: CLN-REG
              optional: false,
            },
            ...roomSteps('rc', 10, 15, 'Standard clean'), // src: CLN-REG
            {
              id: 'rc_weekly',
              name: 'Every-week rate',
              description: 'Less time is needed when we come every week',
              costType: 'percent',
              defaultCost: -15, // starting percentage, for the business to change
              percentOf: ['rc_common', 'rc_bedroom', 'rc_bathroom'],
              optional: true,
              when: { fieldId: 'rc_often', operator: 'equals', equals: WEEKLY },
            },
            {
              id: 'rc_two_weeks',
              name: 'Fortnightly rate',
              description: 'Less time is needed when we come every two weeks',
              costType: 'percent',
              defaultCost: -10, // starting percentage, for the business to change
              percentOf: ['rc_common', 'rc_bedroom', 'rc_bathroom'],
              optional: true,
              when: { fieldId: 'rc_often', operator: 'equals', equals: TWO_WEEKS },
            },
          ],
          addOns: [
            { name: 'Inside the oven', price: 60, description: 'The inside of the oven degreased and wiped out' }, // src: CLN-DEEP
            { name: 'Inside the fridge', price: 30, description: 'Shelves and drawers of the fridge emptied and wiped' }, // src: CLN-DEEP
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 250 }, // src: derived, about 2x the largest weekly visit in CLN-REG
        },
        expectedSignals: [],
        suggestedFields: [
          ...rooms('rc'),
          { label: 'How often should we come?', fieldId: 'rc_often', type: 'dropdown', required: true, criticalForPricing: true, options: [WEEKLY, TWO_WEEKS, FOUR_WEEKS] },
          // it changes no price; the business needs to know before the visit
          { label: 'Do you have pets?', fieldId: 'rc_pets', type: 'dropdown', required: true, options: ['No', 'Yes'], infoOnly: true },
        ],
      },
      addons: [
        { id: 'addon_oven', label: 'Inside the oven', price: 60, triggerKeywords: ['oven'] }, // src: CLN-DEEP
        { id: 'addon_fridge', label: 'Inside the fridge', price: 30, triggerKeywords: ['fridge', 'freezer'] }, // src: CLN-DEEP
      ],
      multipliers: [],
      promptContext: PROMPT,
    },
  ],
}
