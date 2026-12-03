/**
 * Electrical pack — United Kingdom (T-226; the UK counterpart of electrical-us.ts): consumer unit
 * (fuse box) replacement and home EV chargers.
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 *
 * PURE DATA. The home's main fuse rating (60, 80 or 100 A, printed on the fuse carrier of the supply
 * cut-out before the meter) is identified from the customer's photo and selects the lines it drives;
 * the EV cable run length is the customer's estimate in metres (a derived quantity). The consumer
 * unit's own main switch is not read: it is usually 100 A whatever the supply.
 */

import type { ExpectedSignalConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

const FUSE_RATINGS = ['60 A', '80 A', '100 A'] as const
const AMPS_MAP: Record<string, string> = { '60': '60 A', '80': '80 A', '100': '100 A' }

const mainFuseAmps: ExpectedSignalConfig = {
  signalKey: 'main_fuse_amps',
  type: 'enum',
  possibleValues: [...FUSE_RATINGS],
  description: 'rating of the home\'s main supply fuse',
  identify: {
    readFrom: 'the main fuse on the supply cut-out (the sealed box before the meter)',
    transcribe: 'the rating printed on the main fuse carrier (e.g. "60A", "BS 1361 100A") exactly; not the consumer unit\'s main switch',
    decode: [
      { pattern: '(?:BS\\s*(?:1361|88|EN\\s*60269)|MAIN\\s*FUSE|CUT-?\\s*OUT|SERVICE\\s*FUSE|TYPE\\s*II)\\D{0,15}(60|80|100)\\s*(?:A\\b|AMPS?)', map: AMPS_MAP, label: 'main fuse rating' },
      { pattern: '\\b(60|80|100)\\s*(?:A\\b|AMPS?\\b)', map: AMPS_MAP, label: 'amperage on the fuse' },
    ],
  },
}

const FUSE_ANGLES = [
  { id: 'rating_plate', label: 'Main fuse on the cut-out', guidance: 'The sealed box before the meter: close up on the fuse carrier with its rating readable. Do not open or touch it' },
  { id: 'panel_open', label: 'The consumer unit (fuse box)', guidance: 'Open its cover flap so every switch is in frame (do not remove any cover)' },
]

export const electricalPackUK: VerticalPack = {
  id: 'electrical-uk',
  name: 'Electrical (UK)',
  description: 'Consumer unit replacement and home EV charger installs, priced from the main fuse rating in the customer\'s photo.',
  icon: '⚡',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Consumer Unit Replacement',
      description: 'Replace the fuse box with a modern consumer unit with RCD protection.',
      draft: {
        scope: {
          included: [
            'New 10-way consumer unit with RCD or RCBO protection',
            'Transfer of the existing circuits, with new breakers',
            'Main earthing checked and brought up to current rules',
            'Test of every circuit and an Electrical Installation Certificate',
          ],
          excluded: [
            'Work on the network operator\'s side of the meter (main fuse, cut-out)',
            'Rewiring or repairs of faulty circuits beyond the consumer unit',
            'Plastering or decorating around the consumer unit',
          ],
          assumptions: [
            'The consumer unit stays in its current place',
            'The existing circuits pass their tests',
          ],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 5,
          photoGuidance: 'First, a close photo of the main fuse on the sealed cut-out before the meter (rating readable). Then the consumer unit, and the meter.',
          requiredAngles: [...FUSE_ANGLES, { id: 'meter', label: 'The electricity meter', guidance: 'The whole meter and the cables between it and the consumer unit' }],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 0,
          workSteps: [
            {
              id: 'consumer_unit',
              name: 'Consumer unit replacement',
              description: 'Supply and fit a 10-way consumer unit, transfer the circuits, test and certify',
              costType: 'fixed',
              defaultCost: 550, // src: EL-1
              optional: false,
            },
            {
              id: 'meter_tails_60a',
              name: 'Meter tails upgrade',
              description: 'A 60 A supply usually has old, thin meter tails: new 25 mm² tails from the meter',
              costType: 'fixed',
              defaultCost: 150, // src: EL-1
              optional: true,
              triggerSignal: 'main_fuse_amps',
              triggerCondition: { operator: 'equals', value: '60 A' },
            },
            {
              id: 'consumer_unit_extra_ways',
              name: 'Each circuit over 10',
              description: 'A larger consumer unit and another breaker for each circuit beyond the first 10',
              costType: 'per_unit',
              defaultCost: 85, // src: EL-1
              optional: false,
              unitLabel: 'circuit',
              quantitySource: { type: 'derived', formula: 'max(0, cu_circuits - 10)' },
            },
          ],
          addOns: [
            { name: 'Surge protection device', price: 120, description: 'A surge protection device (SPD) fitted in the new consumer unit' }, // src: EL-2
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1500 }, // src: derived: about 2x the typical job in EL-1
        },
        expectedSignals: [mainFuseAmps],
        suggestedFields: [
          {
            label: 'How many switches (circuits) are in your fuse box?',
            fieldId: 'cu_circuits',
            type: 'number',
            required: true,
            criticalForPricing: true,
            helpText: 'Count the switches or fuses in a row, not the main switch. A rough number is fine.',
          },
        ],
      },
      addons: [
        { id: 'addon_surge', label: 'Surge protection device', price: 120, triggerKeywords: ['surge', 'spd'] }, // src: EL-2
      ],
      multipliers: [],
      promptContext: 'Report the main fuse rating only from the fuse carrier on the supply cut-out; never from the consumer unit\'s main switch, and never estimate it from appearance.',
    },
    {
      name: 'EV Charger Installation',
      description: 'Install a 7 kW home EV charger on a new dedicated circuit.',
      draft: {
        scope: {
          included: [
            'New dedicated circuit and protection from the consumer unit to the charger',
            'Mounting and connecting the charger, with a check of the home\'s load',
            'First 10 metres of cable',
            'Test, certificate and notice to the network operator (DNO)',
          ],
          excluded: [
            'Consumer unit replacement (quoted separately when needed)',
            'Digging trenches to a detached garage or across a drive',
            'Grant applications',
          ],
          assumptions: [
            'Cable clipped along walls in a garage or on an outside wall',
            'The consumer unit has room for a new circuit',
          ],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 5,
          photoGuidance: 'First, a close photo of the main fuse on the sealed cut-out before the meter (rating readable). Then the consumer unit, and the spot where the charger goes.',
          requiredAngles: [...FUSE_ANGLES, { id: 'charger_spot', label: 'Where the charger goes', guidance: 'The wall where you want the charger, with the parking space' }],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 0,
          workSteps: [
            {
              id: 'ev_install',
              name: '7 kW charger installation',
              description: 'Dedicated circuit, protection, mounting and connection, first 10 metres of cable',
              costType: 'fixed',
              defaultCost: 600, // src: EL-3
              optional: false,
            },
            {
              id: 'ev_extra_run',
              name: 'Additional cable run',
              description: 'Cable and clips beyond the first 10 metres',
              costType: 'per_unit',
              defaultCost: 15, // src: EL-4
              optional: false,
              unitLabel: 'm',
              quantitySource: { type: 'derived', formula: 'max(0, run_length_m - 10)' },
            },
            {
              id: 'ev_charger_supply',
              name: '7 kW charger (supplied)',
              description: 'A 7 kW smart home charger',
              costType: 'fixed',
              defaultCost: 550, // src: EL-3
              optional: true,
              when: { fieldId: 'charger_supply', operator: 'equals', equals: 'Please supply one' },
            },
            {
              id: 'ev_load_management',
              name: 'Load management device',
              description: 'An 80 A supply needs a load management device so the charger never overloads the main fuse',
              costType: 'fixed',
              defaultCost: 180, // src: EL-5, EL-1
              optional: true,
              triggerSignal: 'main_fuse_amps',
              triggerCondition: { operator: 'equals', value: '80 A' },
            },
            {
              id: 'ev_supply_upgrade_60a',
              name: 'Supply upgrade allowance',
              description: 'A 60 A supply is too small for a charger; allowance toward a supply upgrade with new meter tails and an isolator',
              costType: 'fixed',
              defaultCost: 1000, // src: EL-6
              optional: true,
              triggerSignal: 'main_fuse_amps',
              triggerCondition: { operator: 'equals', value: '60 A' },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 2500 }, // src: derived: about 2x the typical job in EL-3
        },
        expectedSignals: [mainFuseAmps],
        suggestedFields: [
          {
            label: 'Roughly how far is the charger spot from the consumer unit (metres)?',
            fieldId: 'run_length_m',
            type: 'number',
            required: true,
            criticalForPricing: true,
            helpText: 'Follow the walls, not a straight line. A rough number is fine.',
          },
          {
            label: 'Do you already have the charger?',
            fieldId: 'charger_supply',
            type: 'dropdown',
            required: true,
            options: ['Yes, I have it', 'Please supply one'],
          },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: 'Report the main fuse rating only from the fuse carrier on the supply cut-out; never from the consumer unit\'s main switch, and never estimate it from appearance.',
    },
  ],
}
