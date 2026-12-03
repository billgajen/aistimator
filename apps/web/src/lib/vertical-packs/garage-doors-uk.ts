/**
 * Garage doors pack — United Kingdom (T-226).
 *
 * PURE DATA. The UK counterpart of garage-doors-us.ts, with the same services,
 * steps, questions and wiring. Door size and style are things the customer
 * knows, so they are form answers that select the price (`when` conditions);
 * photos let the business check the opening and the hardware. The base door is
 * a steel up-and-over door, the most common UK garage door; roller and
 * sectional doors are multipliers on it.
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 */

import type { VerticalPack } from './types'

const SINGLE = 'Single (about 2.1 to 2.4 m wide)'
const DOUBLE = 'Double (about 4.3 to 4.9 m wide)'
const ROLLER = 'Insulated roller'
const SECTIONAL = 'Insulated sectional'

export const garageDoorsPackUK: VerticalPack = {
  id: 'garage-doors-uk',
  name: 'Garage doors (UK)',
  description: 'Garage door replacement and spring repair — priced from size, style and spring count.',
  icon: '🚪',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Garage Door Replacement',
      description: 'Replace a garage door with a new up-and-over, roller or sectional door, fitted.',
      draft: {
        scope: {
          included: [
            'New door with frame, tracks, springs or counterbalance, and fixings',
            'New bottom seal and weather seals',
            'Removal and disposal of the old door',
            'Balance and safety check, and with your electric opener if you have one',
          ],
          excluded: [
            'Brickwork or lintel repairs to the opening',
            'Electric opener (optional extra)',
            'Made-to-measure sizes, windows or decorative extras',
          ],
          assumptions: ['A standard opening size', 'Any existing electric opener works and suits the new door'],
        },
        media: {
          minPhotos: 0, // price comes from the form; photos help the business check the opening
          maxPhotos: 4,
          photoGuidance: 'A photo of the door from outside, and one from inside showing the springs and tracks.',
          requiredAngles: [
            { id: 'outside', label: 'The door from outside', guidance: 'The whole door, straight on' },
            { id: 'inside', label: 'Inside, above the door', guidance: 'Springs, tracks and any opener in frame' },
          ],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 0,
          workSteps: [
            {
              id: 'door_removal',
              name: 'Removal and disposal',
              description: 'Remove and dispose of the old door and its fittings',
              costType: 'fixed',
              defaultCost: 100, // src: GD-3
              optional: false,
            },
            {
              id: 'door_single',
              name: 'Single garage door',
              description: 'Supply and fit a single steel up-and-over door',
              costType: 'fixed',
              defaultCost: 850, // src: GD-1, GD-2
              optional: true,
              when: { fieldId: 'door_size', operator: 'equals', equals: SINGLE },
            },
            {
              id: 'door_double',
              name: 'Double garage door',
              description: 'Supply and fit a double steel up-and-over door',
              costType: 'fixed',
              defaultCost: 1400, // src: GD-1, GD-2
              optional: true,
              when: { fieldId: 'door_size', operator: 'equals', equals: DOUBLE },
            },
          ],
          addOns: [
            { name: 'Electric opener', price: 500, description: 'An electric opener with two remote controls' }, // src: GD-2
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 5000 }, // src: derived from GD-1
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'What size is the door?', fieldId: 'door_size', type: 'dropdown', required: true, criticalForPricing: true, options: [SINGLE, DOUBLE] },
          { label: 'Which kind of door would you like?', fieldId: 'door_style', type: 'dropdown', required: true, criticalForPricing: true, options: ['Steel up-and-over', ROLLER, SECTIONAL] },
        ],
      },
      addons: [
        { id: 'addon_opener', label: 'Electric opener', price: 500, triggerKeywords: ['opener', 'electric', 'motor', 'remote'] }, // src: GD-2
      ],
      multipliers: [
        { when: { fieldId: 'door_style', operator: 'equals', equals: ROLLER }, multiplier: 1.5 }, // src: GD-1
        { when: { fieldId: 'door_style', operator: 'equals', equals: SECTIONAL }, multiplier: 1.6 }, // src: GD-1
      ],
    },
    {
      name: 'Garage Door Spring Replacement',
      description: 'Replace broken garage door springs, with a cable, roller and balance check.',
      draft: {
        scope: {
          included: [
            'New spring(s) matched to the door\'s weight',
            'Check and adjustment of cables, drums and rollers',
            'Lubrication, balance and safety check',
          ],
          excluded: ['Replacing bent tracks, panels or the opener', 'Converting the door to a different spring system'],
          assumptions: ['A standard home garage door with springs above or beside the opening'],
        },
        media: {
          minPhotos: 0, // price comes from the form; photos help the business check the springs
          maxPhotos: 3,
          photoGuidance: 'A photo from inside of the springs above or beside the door (shows how many springs, and the broken one).',
          requiredAngles: [{ id: 'springs', label: 'The springs', guidance: 'From inside, all the springs in frame' }],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 0,
          workSteps: [
            {
              id: 'spring_one',
              name: 'Spring replacement (one spring)',
              description: 'Replace the one spring and check the door',
              costType: 'fixed',
              defaultCost: 150, // src: GD-2
              optional: true,
              when: { fieldId: 'spring_count', operator: 'equals', equals: 'One' },
            },
            {
              id: 'spring_two',
              name: 'Spring replacement (pair)',
              description: 'Replace both springs as a matched pair and check the door',
              costType: 'fixed',
              defaultCost: 260, // src: GD-2
              optional: true,
              when: { fieldId: 'spring_count', operator: 'equals', equals: 'Two' },
            },
          ],
          addOns: [
            { name: 'New cables', price: 120, description: 'Replace both lifting cables' }, // src: GD-2
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1000 }, // src: derived from GD-1, GD-2
        },
        expectedSignals: [],
        suggestedFields: [
          {
            label: 'How many springs does the door have?',
            fieldId: 'spring_count',
            type: 'dropdown',
            required: true,
            criticalForPricing: true,
            options: ['One', 'Two'],
            helpText: 'Look above or beside the door from inside the garage',
          },
        ],
      },
      addons: [
        { id: 'addon_cables', label: 'New cables', price: 120, triggerKeywords: ['cable', 'cables'] }, // src: GD-2
      ],
      multipliers: [],
    },
  ],
}
