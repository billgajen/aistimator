/**
 * Plumbing fixtures pack — United Kingdom (T-226; the UK counterpart of plumbing-us.ts).
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 *
 * PURE DATA. A price list: the customer says how many of each item to replace (catalogue semantics,
 * T-131: an unanswered count means none), and whether they supply the new ones. Counts are customer
 * knowledge, so no vision quantities; photos help the business spot isolation valve and access issues.
 */

import type { SuggestedField, WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

const SUPPLY_FIELD = 'fixture_supply'
const WE_SUPPLY = 'Please supply standard ones'

const ITEMS = [
  { key: 'toilet', label: 'Toilet', plural: 'toilets', labor: 150, supply: 175 }, // src: PL-1
  { key: 'tap', label: 'Tap', plural: 'taps (kitchen or bathroom)', labor: 90, supply: 70 }, // src: PL-2
  { key: 'disposal', label: 'Waste disposal unit', plural: 'waste disposal units', labor: 130, supply: 150 }, // src: PL-3
] as const

const steps: WorkStepConfig[] = ITEMS.flatMap((item) => [
  {
    id: item.key + '_install',
    name: item.label + ' replacement',
    description: 'Remove the old ' + item.label.toLowerCase() + ' and fit the new one, with new connections',
    costType: 'per_unit' as const,
    defaultCost: item.labor, // src: PL-1, PL-2, PL-3
    optional: false,
    unitLabel: item.key,
    quantitySource: { type: 'form_field' as const, fieldId: item.key + '_count', missingMeansZero: true },
  },
  {
    id: item.key + '_supply',
    name: item.label + ' (supplied)',
    description: 'A standard ' + item.label.toLowerCase() + ' supplied by us',
    costType: 'per_unit' as const,
    defaultCost: item.supply, // src: PL-1, PL-2, PL-3
    optional: true,
    unitLabel: item.key,
    when: { fieldId: SUPPLY_FIELD, operator: 'equals' as const, equals: WE_SUPPLY },
    quantitySource: { type: 'form_field' as const, fieldId: item.key + '_count', missingMeansZero: true },
  },
])

const fields: SuggestedField[] = [
  ...ITEMS.map((item) => ({
    label: 'How many ' + item.plural + ' to replace?',
    fieldId: item.key + '_count',
    type: 'number' as const,
    required: false,
    // Not criticalForPricing: the public API REQUIRES critical fields, and a
    // price list must accept "just the toilets" (blank = none, T-131)
    helpText: 'Leave blank for none',
  })),
  {
    label: 'Who supplies the new ones?',
    fieldId: SUPPLY_FIELD,
    type: 'dropdown',
    required: true,
    options: ['I will supply them', WE_SUPPLY],
  },
]

export const plumbingPackUK: VerticalPack = {
  id: 'plumbing-fixtures-uk',
  name: 'Plumbing (UK)',
  description: 'Toilet, tap and waste disposal unit replacement — a clear price list per item.',
  icon: '🚽',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Toilet, Tap and Waste Disposal Replacement',
      description: 'Replace toilets, taps and waste disposal units, priced per item.',
      draft: {
        scope: {
          included: [
            'Removal and disposal of the old items',
            'Fitting the new items with new flexible connectors and a new pan connector (toilets)',
            'Leak test of every connection',
          ],
          excluded: [
            'Replacing isolation valves or stopcocks that are seized or leaking (unless added as an extra)',
            'Soil pipe, waste pipe or floor repairs',
            'Changes to kitchen units or worktops',
          ],
          assumptions: ['Working isolation valves at each item', 'Standard sizes and connections'],
        },
        media: {
          minPhotos: 0,
          maxPhotos: 6,
          photoGuidance: 'Optional: one photo of each item, and of the isolation valves under the sink or behind the toilet.',
          requiredAngles: [
            { id: 'fixtures', label: 'Each item', guidance: 'One photo per toilet, tap or waste disposal unit you want replaced' },
            { id: 'shut_offs', label: 'Isolation valves', guidance: 'Under the sink or behind the toilet' },
          ],
        },
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'fixture',
          baseFee: 70, // src: PL-4
          minimumCharge: 150, // src: PL-4
          workSteps: steps,
          addOns: [
            { name: 'Isolation valve replacement', price: 35, description: 'Per valve, quarter-turn' }, // src: PL-5
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1500 }, // src: derived: about 2x the typical job in PL-1, PL-2
        },
        expectedSignals: [],
        suggestedFields: fields,
      },
      addons: [
        { id: 'addon_shutoff', label: 'Isolation valve replacement', price: 35, triggerKeywords: ['isolation valve', 'isolating valve', 'service valve'] }, // src: PL-5
      ],
      multipliers: [],
    },
  ],
}
