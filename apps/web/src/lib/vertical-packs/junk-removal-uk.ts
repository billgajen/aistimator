/**
 * Rubbish removal pack — United Kingdom (T-226).
 *
 * PURE DATA. The UK counterpart of junk-removal-us.ts, with the same steps,
 * questions and wiring. Priced only from the customer's answers: how much
 * there is (in van loads), where it is, and how many mattresses and fridges or
 * freezers. The photos are for the business to check; nothing is read or
 * measured from them.
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 */

import type { VerticalPack } from './types'

const LOADS = [
  { key: 'few', answer: 'A few items', name: 'A few items', cost: 90 }, // src: JR-1
  { key: 'quarter', answer: 'Quarter van', name: 'Quarter van load', cost: 150 }, // src: JR-1, JR-2
  { key: 'half', answer: 'Half van', name: 'Half van load', cost: 250 }, // src: JR-1, JR-2
  { key: 'three_quarter', answer: 'Three-quarter van', name: 'Three-quarter van load', cost: 330 }, // src: JR-1, JR-2
  { key: 'full', answer: 'Full van', name: 'Full van load', cost: 420 }, // src: JR-1, JR-3
] as const

const OUTSIDE = 'Outside or in the garage'
const INSIDE = 'Inside, ground floor'
const UPSTAIRS = 'Upstairs, in the loft or in a cellar'

export const junkRemovalPackUK: VerticalPack = {
  id: 'junk-removal-uk',
  name: 'Rubbish removal (UK)',
  description: 'Rubbish, furniture and house clearance, priced by how much of a van it fills and where it is.',
  icon: '🚛',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Rubbish Removal',
      description: 'Load, take away and dispose of rubbish, furniture and appliances.',
      draft: {
        scope: {
          included: ['Loading', 'Taking it away', 'Tip and disposal fees', 'A sweep-up where it was'],
          excluded: ['Hazardous waste', 'Paint', 'Chemicals', 'Asbestos'],
          assumptions: ['The van can park within 15 metres of the rubbish'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance: 'The whole pile first, then anything heavy or awkward.',
          requiredAngles: [
            { id: 'pile', label: 'The whole pile', guidance: 'Step back so everything to go is in frame' },
            { id: 'heavy', label: 'Anything heavy or awkward', guidance: 'A close photo of each big or heavy item' },
          ],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 90, // src: JR-1
          workSteps: [
            ...LOADS.map((load) => ({
              id: `junk_${load.key}`,
              name: load.name,
              description: 'Loading, taking away and disposal',
              costType: 'fixed' as const,
              defaultCost: load.cost, // src: JR-1, JR-2, JR-3 (per load size above)
              optional: true,
              when: { fieldId: 'junk_amount', operator: 'equals' as const, equals: load.answer },
            })),
            {
              id: 'junk_inside',
              name: 'Carry out from inside',
              description: 'Carrying it out from the ground floor',
              costType: 'fixed',
              defaultCost: 30, // src: JR-4 (derived: about half an hour)
              optional: true,
              when: { fieldId: 'junk_where', operator: 'equals', equals: INSIDE },
            },
            {
              id: 'junk_stairs',
              name: 'Carry down or up stairs',
              description: 'Carrying it from upstairs, the loft or a cellar',
              costType: 'fixed',
              defaultCost: 60, // src: JR-4 (derived: about an hour)
              optional: true,
              when: { fieldId: 'junk_where', operator: 'equals', equals: UPSTAIRS },
            },
            {
              id: 'junk_mattress',
              name: 'Mattress disposal',
              description: 'Each mattress or divan base',
              costType: 'per_unit',
              defaultCost: 45, // src: JR-5
              optional: false,
              unitLabel: 'item',
              quantitySource: { type: 'form_field', fieldId: 'junk_mattresses', missingMeansZero: true },
            },
            {
              id: 'junk_appliance',
              name: 'Fridge or freezer disposal',
              description: 'Each fridge or freezer, its gas recovered and disposed of properly',
              costType: 'per_unit',
              defaultCost: 55, // src: JR-5
              optional: false,
              unitLabel: 'appliance',
              quantitySource: { type: 'form_field', fieldId: 'junk_appliances', missingMeansZero: true },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1000 }, // src: derived from JR-1
        },
        expectedSignals: [],
        suggestedFields: [
          {
            label: 'How much is there?',
            fieldId: 'junk_amount',
            type: 'dropdown',
            required: true,
            criticalForPricing: true,
            options: LOADS.map((l) => l.answer),
            helpText: 'A full van is about a single garage full, or two to three builder\'s skips.',
          },
          { label: 'Where is it?', fieldId: 'junk_where', type: 'dropdown', required: true, criticalForPricing: true, options: [OUTSIDE, INSIDE, UPSTAIRS] },
          { label: 'How many mattresses?', fieldId: 'junk_mattresses', type: 'number', required: false, helpText: 'Leave blank for none.' },
          { label: 'How many fridges or freezers?', fieldId: 'junk_appliances', type: 'number', required: false, helpText: 'Leave blank for none.' },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: 'The price comes from the customer\'s answers, in van loads. Describe what the photos show; never estimate the amount from a photo.',
    },
  ],
}
