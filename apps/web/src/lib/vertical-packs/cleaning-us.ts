/**
 * Cleaning pack — United States (T-224).
 *
 * PURE DATA. Priced only from the customer's answers: how many bedrooms and
 * bathrooms, which kind of clean, and how often. Nothing is measured from a
 * photo, so photos are optional (the photo rule, T-223).
 *
 * STARTING PRICES: every rate below is a typical US starting price for the
 * business to check and change to its own before it goes live. They are
 * round national figures, not a quote for any area (OWNER-TODO.md, T-224).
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
  { label: 'How many bathrooms?', fieldId: `${prefix}_bathrooms`, type: 'number', required: true, criticalForPricing: true, helpText: 'Count a half bath as one.' },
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
const MOVE_OUT = 'Move-out clean (empty home)'
const WEEKLY = 'Every week'
const TWO_WEEKS = 'Every two weeks'
const FOUR_WEEKS = 'Every four weeks'

export const cleaningPackUS: VerticalPack = {
  id: 'cleaning-us',
  name: 'Cleaning (US)',
  description: 'House cleaning, deep and move-out cleans, and recurring visits, priced by bedrooms and bathrooms.',
  icon: '🧹',
  rateCurrency: 'USD',
  region: 'US',
  services: [
    {
      name: 'House Cleaning',
      description: 'A one-time standard clean of the whole home, priced by bedrooms and bathrooms.',
      draft: {
        scope: {
          included: [
            'Kitchen: counters, sink, stovetop and the outside of appliances',
            'Bathrooms: toilet, shower or tub, sink and mirror',
            'Dusting of surfaces within reach',
            'Vacuuming and mopping of all floors',
            'Trash taken out',
          ],
          excluded: ['Inside the oven or fridge (optional extras)', 'Windows', 'Laundry and dishes', 'Mold, pest or biohazard cleaning'],
          assumptions: ['Water and power are on', 'Floors and surfaces are clear enough to clean', 'We bring our own supplies and equipment'],
        },
        media: PHOTOS,
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'room',
          baseFee: 0,
          minimumCharge: 120, // starting price, for the business to change
          workSteps: [
            {
              id: 'hc_common',
              name: 'Kitchen and living areas',
              description: 'Kitchen, living and dining rooms, halls and stairs',
              costType: 'fixed',
              defaultCost: 60, // starting price, for the business to change
              optional: false,
            },
            ...roomSteps('hc', 30, 35, 'Standard clean'),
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
            { name: 'Inside the oven', price: 40, description: 'The inside of the oven degreased and wiped out' },
            { name: 'Inside the fridge', price: 40, description: 'Shelves and drawers of the fridge emptied and wiped' },
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 800 },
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
        { id: 'addon_oven', label: 'Inside the oven', price: 40, triggerKeywords: ['oven'] },
        { id: 'addon_fridge', label: 'Inside the fridge', price: 40, triggerKeywords: ['fridge', 'refrigerator'] },
      ],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Deep or Move-Out Cleaning',
      description: 'A top-to-bottom clean of a lived-in home, or of an empty home at move-out.',
      draft: {
        scope: {
          included: [
            'Everything in a standard clean',
            'Baseboards, door frames and light switches',
            'Scale and soap scum removed in bathrooms',
            'Move-out: inside cabinets and drawers',
            'Move-out: inside the oven and the fridge',
          ],
          excluded: ['Carpet shampooing', 'Outside windows', 'Wall washing or paint touch-up', 'Mold, pest or biohazard cleaning'],
          assumptions: ['For a move-out clean the home is empty', 'Water and power are on'],
        },
        media: PHOTOS,
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'room',
          baseFee: 0,
          minimumCharge: 250, // starting price, for the business to change
          workSteps: [
            {
              id: 'dc_common_deep',
              name: 'Kitchen and living areas, deep clean',
              description: 'Kitchen, living and dining rooms, halls and stairs, top to bottom',
              costType: 'fixed',
              defaultCost: 120, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'dc_type', operator: 'equals', equals: DEEP },
            },
            {
              id: 'dc_common_move_out',
              name: 'Kitchen and living areas, move-out clean',
              description: 'The same, with the inside of cabinets, the oven and the fridge',
              costType: 'fixed',
              defaultCost: 180, // starting price, for the business to change
              optional: true,
              when: { fieldId: 'dc_type', operator: 'equals', equals: MOVE_OUT },
            },
            ...roomSteps('dc', 55, 65, 'Deep clean'),
          ],
          addOns: [
            { name: 'Inside windows', price: 80, description: 'The inside of the windows, sills and tracks' },
            { name: 'Garage sweep-out', price: 60, description: 'The garage floor swept and cobwebs cleared' },
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1200 },
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'Which clean do you need?', fieldId: 'dc_type', type: 'dropdown', required: true, criticalForPricing: true, options: [DEEP, MOVE_OUT] },
          ...rooms('dc'),
        ],
      },
      addons: [
        { id: 'addon_inside_windows', label: 'Inside windows', price: 80, triggerKeywords: ['window', 'windows'] },
        { id: 'addon_garage', label: 'Garage sweep-out', price: 60, triggerKeywords: ['garage'] },
      ],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Recurring House Cleaning',
      description: 'Regular cleaning on a schedule. The price is for each visit, by bedrooms and bathrooms.',
      draft: {
        scope: {
          included: [
            'Kitchen: counters, sink, stovetop and the outside of appliances',
            'Bathrooms: toilet, shower or tub, sink and mirror',
            'Dusting of surfaces within reach',
            'Vacuuming and mopping of all floors',
            'Trash taken out',
          ],
          excluded: ['Inside the oven or fridge (optional extras)', 'Windows', 'Laundry and dishes'],
          assumptions: ['The price is for each visit', 'The same home, cleaned on the schedule you pick', 'We bring our own supplies and equipment'],
        },
        media: PHOTOS,
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'room',
          baseFee: 0,
          minimumCharge: 100, // starting price, for the business to change
          workSteps: [
            {
              id: 'rc_common',
              name: 'Kitchen and living areas',
              description: 'Kitchen, living and dining rooms, halls and stairs',
              costType: 'fixed',
              defaultCost: 60, // starting price, for the business to change
              optional: false,
            },
            ...roomSteps('rc', 30, 35, 'Standard clean'),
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
              name: 'Every-two-weeks rate',
              description: 'Less time is needed when we come every two weeks',
              costType: 'percent',
              defaultCost: -10, // starting percentage, for the business to change
              percentOf: ['rc_common', 'rc_bedroom', 'rc_bathroom'],
              optional: true,
              when: { fieldId: 'rc_often', operator: 'equals', equals: TWO_WEEKS },
            },
          ],
          addOns: [
            { name: 'Inside the oven', price: 40, description: 'The inside of the oven degreased and wiped out' },
            { name: 'Inside the fridge', price: 40, description: 'Shelves and drawers of the fridge emptied and wiped' },
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 800 },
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
        { id: 'addon_oven', label: 'Inside the oven', price: 40, triggerKeywords: ['oven'] },
        { id: 'addon_fridge', label: 'Inside the fridge', price: 40, triggerKeywords: ['fridge', 'refrigerator'] },
      ],
      multipliers: [],
      promptContext: PROMPT,
    },
  ],
}
