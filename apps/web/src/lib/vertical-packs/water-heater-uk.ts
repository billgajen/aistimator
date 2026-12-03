/**
 * Hot water cylinder replacement pack — United Kingdom (T-226; the UK counterpart of water-heater-us.ts).
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 *
 * PURE DATA. Identify-and-replace pricing: the cylinder's capacity (litres) and how it is heated
 * (indirect from a boiler, direct electric, or a heat pump cylinder) are read from the label on the
 * cylinder and decoded by the rules below. A UK "water heater" job is mostly an unvented cylinder;
 * combi boilers belong to the heating pack.
 *
 * Design notes:
 * - The cylinder label photo is the FIRST guided angle (triage reads 2–5 photos).
 * - Price = removal + cylinder by size + connection and G3 commissioning by heat source; the size and
 *   heat-source steps are selected by identified (or confirmed) values.
 * - Decode rules cover the printed capacity ("150 L", "210 LTR", "Nominal capacity 250 litres") and
 *   model names such as "Megaflo Eco 210i" (i = indirect, D/DD = direct). The owner should check them
 *   against real labels.
 */

import type { WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

const CAPACITIES = ['120 L', '150 L', '180 L', '210 L', '250 L', '300 L'] as const
const CAPACITY_MAP: Record<string, string> = {
  '115': '120 L', '117': '120 L', '120': '120 L', '125': '120 L',
  '145': '150 L', '150': '150 L', '155': '150 L',
  '170': '180 L', '175': '180 L', '180': '180 L',
  '200': '210 L', '210': '210 L',
  '250': '250 L',
  '300': '300 L',
}
const HEAT_SOURCES = ['Indirect (boiler)', 'Direct (electric)', 'Heat pump'] as const

const tankSteps: WorkStepConfig[] = CAPACITIES.map((capacity, i) => ({
  id: 'tank_' + capacity.replace(/\D+/g, ''),
  name: capacity + ' unvented cylinder',
  description: 'Supply a ' + capacity + ' unvented hot water cylinder, same heat source as the existing one',
  costType: 'fixed',
  defaultCost: [750, 850, 925, 1000, 1150, 1350][i]!, // src: WH-1, WH-2, WH-3
  optional: true,
  triggerSignal: 'tank_capacity',
  triggerCondition: { operator: 'equals', value: capacity },
}))

const connectionSteps: WorkStepConfig[] = HEAT_SOURCES.map((source, i) => ({
  id: ['connect_indirect', 'connect_direct', 'connect_heat_pump'][i]!,
  name: [
    'Boiler connection and G3 commissioning',
    'Immersion wiring and G3 commissioning',
    'Heat pump cylinder, connection and G3 commissioning',
  ][i]!,
  description: [
    'Connect the coil to the boiler circuit and zone valve, fit the safety kit, commission and test to G3',
    'Connect the immersion heaters to the existing supply, fit the safety kit, commission and test to G3',
    'The larger-coil heat pump cylinder, connected to the heat pump circuit, commissioned and tested to G3',
  ][i]!,
  costType: 'fixed',
  defaultCost: [700, 600, 1200][i]!, // src: WH-4 (heat pump: WH-4 + WH-5)
  optional: true,
  triggerSignal: 'water_heater_fuel',
  triggerCondition: { operator: 'equals', value: source },
}))

export const waterHeaterPackUK: VerticalPack = {
  id: 'water-heater-uk',
  name: 'Hot water cylinders (UK)',
  description:
    'Unvented hot water cylinder replacement, priced from the size and heat source on the label in the customer\'s photo.',
  icon: '🚿',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Hot Water Cylinder Replacement',
      description: 'Replace an unvented hot water cylinder (boiler-heated, electric or heat pump), like for like on size and heat source.',
      draft: {
        scope: {
          included: [
            'New unvented cylinder, same size and heat source as the existing one',
            'New safety kit: pressure reducing valve, expansion relief valve and tundish',
            'Connection to the existing boiler circuit, immersion supply or heat pump circuit',
            'Fill, commissioning, G3 certificate and Building Regulations notification',
            'Draining, removal and disposal of the old cylinder',
          ],
          excluded: [
            'Converting a vented (tank in the loft) system to unvented',
            'Changing the heat source, or a combi boiler instead of a cylinder',
            'Moving the cylinder to a new place',
            'New discharge pipe runs, unless added as an extra',
          ],
          assumptions: [
            'Like-for-like replacement at the size and heat source on the existing label',
            'The mains water supply has enough pressure and flow for an unvented cylinder',
            'Clear access to the cylinder',
          ],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 5,
          photoGuidance:
            'First, a close, sharp photo of the label on the cylinder (capacity in litres and the type readable). Then the whole cylinder with the pipes and valves around it.',
          requiredAngles: [
            { id: 'rating_label', label: 'Cylinder label', guidance: 'Close up, in focus, no glare — the capacity (litres) and the type (indirect, direct or heat pump) must be readable' },
            { id: 'whole_heater', label: 'The whole cylinder', guidance: 'Step back so the cylinder and the pipes and valves around it are in frame' },
          ],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 0,
          workSteps: [
            {
              id: 'wh_removal',
              name: 'Drain, removal and disposal',
              description: 'Drain down, disconnect and remove the old cylinder and dispose of it',
              costType: 'fixed',
              defaultCost: 250, // src: WH-4
              optional: false,
            },
            ...tankSteps,
            ...connectionSteps,
          ],
          addOns: [
            { name: 'Expansion vessel', price: 150, description: 'A new expansion vessel where the old one has failed' }, // src: WH-6
            { name: 'Drip tray', price: 90, description: 'A tray under the cylinder with a drain, for lofts and upper floors' }, // src: WH-7
            { name: 'New discharge pipe', price: 200, description: 'A new tundish and discharge pipe run to current rules' }, // src: WH-4
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 4000 }, // src: derived: about 2x the typical job in WH-4
        },
        expectedSignals: [
          {
            signalKey: 'tank_capacity',
            type: 'enum',
            possibleValues: [...CAPACITIES],
            description: 'capacity of the existing hot water cylinder (litres)',
            identify: {
              readFrom: 'the cylinder\'s label',
              transcribe: 'the capacity line (litres) exactly, and the model name',
              decode: [
                {
                  pattern: '\\b(115|117|120|125|145|150|155|170|175|180|200|210|250|300)\\s*(?:L\\b|LTRS?\\b|LITRES?\\b|LITERS?\\b)',
                  map: CAPACITY_MAP,
                  label: 'capacity printed on the label',
                },
                {
                  pattern: 'MEGAFLO\\s*(?:ECO\\s*)?(?:PLUS\\s*)?(?:SLIMLINE\\s*)?(\\d{3})',
                  map: CAPACITY_MAP,
                  label: 'capacity in the model name',
                },
              ],
            },
          },
          {
            signalKey: 'water_heater_fuel',
            type: 'enum',
            possibleValues: [...HEAT_SOURCES],
            description: 'how the existing cylinder is heated',
            identify: {
              readFrom: 'the cylinder\'s label',
              transcribe: 'the type line (e.g. INDIRECT, DIRECT, HEAT PUMP) and the model name exactly',
              decode: [
                { pattern: 'HEAT\\s*PUMP|\\bHP\\s*\\d{3}\\b', value: 'Heat pump', label: 'heat pump cylinder on the label' },
                { pattern: '\\bINDIRECT\\b|\\b\\d{3}\\s*S?I\\b', value: 'Indirect (boiler)', label: 'indirect cylinder on the label' },
                { pattern: '\\bDIRECT\\b|\\b\\d{3}\\s*DD?\\b', value: 'Direct (electric)', label: 'direct cylinder on the label' },
              ],
            },
          },
        ],
        suggestedFields: [
          {
            label: 'Where is the cylinder?',
            fieldId: 'heater_location',
            type: 'dropdown',
            // T-222: it decides a price, so the customer must answer it
            required: true,
            options: ['Airing cupboard', 'Utility room or garage', 'Kitchen or other cupboard', 'Loft'],
          },
        ],
      },
      addons: [
        { id: 'addon_expansion_tank', label: 'Expansion vessel', price: 150, triggerKeywords: ['expansion vessel', 'expansion tank'] }, // src: WH-6
        { id: 'addon_drain_pan', label: 'Drip tray', price: 90, triggerKeywords: ['drip tray', 'safe tray', 'cylinder tray'] }, // src: WH-7
        { id: 'addon_discharge_pipe', label: 'New discharge pipe', price: 200, triggerKeywords: ['discharge pipe', 'tundish', 'd2 pipe'] }, // src: WH-4
      ],
      multipliers: [
        { when: { fieldId: 'heater_location', operator: 'equals', equals: 'Loft' }, multiplier: 1.2 }, // src: kept from the US pack (hard access), see notes
      ],
      promptContext:
        'The price is set by the capacity in litres and the type (indirect, direct or heat pump) on the cylinder\'s label. Report what the label shows; never estimate the size from the cylinder\'s appearance.',
    },
  ],
}
