/**
 * Heating and air conditioning pack — United Kingdom (T-226; the UK counterpart of hvac-us.ts).
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 *
 * PURE DATA. Identify-and-replace pricing: the price depends on WHAT the existing equipment is, read
 * from its data plate and decoded by the rules below. UK homes have no furnaces or central air: the
 * four services are split air conditioning replacement (cooling kW), air source heat pump replacement
 * (heating kW), combi boiler replacement (kW on the boiler's badge or data plate), and new split air
 * conditioning priced per room from the customer's answers. The engine stays generic.
 *
 * The decode rules cover a printed capacity line ("Cooling capacity 3.5 kW", "Heating capacity (A7/W35)
 * 8.0 kW"), the size code in common model numbers (Daikin "RXM35R", Mitsubishi "MUZ-LN35VG", Vaillant
 * "VWL 75/6", Ecodan "PUZ-WM85VAA", Daikin Altherma "ERGA08", Samsung "AE080RXYDEG") and combi model
 * names ("Greenstar 30i", "ecoTEC plus 832", "Logic Max Combi2 C30"). The owner should check them against
 * real plates. When no rule matches, the model's reading is used only if it is an allowed value, and the
 * customer is asked to confirm whenever the size moves the price.
 *
 * Design notes:
 * - The data plate photo is the FIRST guided angle: triage reads at most 2–5 photos, and the plate is
 *   the one that sets the price.
 * - One optional fixed-price step per size, selected by the identified value (`triggerSignal`).
 *   Like-for-like replacement; a change of size is a site visit.
 */

import type { ExpectedSignalConfig, WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

// ── Split air conditioning: nominal cooling capacity ────────────────────────
const AC_SIZES = ['2.5 kW', '3.5 kW', '5 kW', '7 kW'] as const
const AC_PRINTED: Record<string, string> = {
  '2': '2.5 kW', '2.0': '2.5 kW', '2.2': '2.5 kW', '2.5': '2.5 kW', '2.6': '2.5 kW',
  '3.2': '3.5 kW', '3.4': '3.5 kW', '3.5': '3.5 kW',
  '4': '5 kW', '4.0': '5 kW', '4.2': '5 kW', '5': '5 kW', '5.0': '5 kW', '5.2': '5 kW',
  '6': '7 kW', '6.0': '7 kW', '6.8': '7 kW', '7': '7 kW', '7.0': '7 kW', '7.1': '7 kW',
}
const AC_CODE: Record<string, string> = {
  '20': '2.5 kW', '25': '2.5 kW', '35': '3.5 kW', '42': '5 kW', '50': '5 kW', '60': '7 kW', '71': '7 kW',
}

// ── Air source heat pump: nominal heating output ────────────────────────────
const HP_SIZES = ['up to 5 kW', '6 to 7 kW', '8 to 9 kW', '10 to 11 kW', '12 kW', '14 kW', '16 kW'] as const
const HP_PRINTED: Record<string, string> = {
  '3.5': 'up to 5 kW', '4': 'up to 5 kW', '4.0': 'up to 5 kW', '4.5': 'up to 5 kW', '5': 'up to 5 kW', '5.0': 'up to 5 kW',
  '6': '6 to 7 kW', '6.0': '6 to 7 kW', '7': '6 to 7 kW', '7.0': '6 to 7 kW',
  '8': '8 to 9 kW', '8.0': '8 to 9 kW', '8.5': '8 to 9 kW', '9': '8 to 9 kW', '9.0': '8 to 9 kW',
  '10': '10 to 11 kW', '10.0': '10 to 11 kW', '11': '10 to 11 kW', '11.0': '10 to 11 kW', '11.2': '10 to 11 kW',
  '12': '12 kW', '12.0': '12 kW', '14': '14 kW', '14.0': '14 kW', '16': '16 kW', '16.0': '16 kW',
}

// ── Combi boiler: the kW on its badge or data plate ─────────────────────────
const BOILER_SIZES = ['24 to 26 kW', '27 to 30 kW', '31 to 35 kW', '36 to 40 kW', 'over 40 kW'] as const
const BOILER_KW: Record<string, string> = {
  '24': '24 to 26 kW', '25': '24 to 26 kW', '26': '24 to 26 kW',
  '27': '27 to 30 kW', '28': '27 to 30 kW', '29': '27 to 30 kW', '30': '27 to 30 kW',
  '31': '31 to 35 kW', '32': '31 to 35 kW', '33': '31 to 35 kW', '34': '31 to 35 kW', '35': '31 to 35 kW',
  '36': '36 to 40 kW', '37': '36 to 40 kW', '38': '36 to 40 kW', '39': '36 to 40 kW', '40': '36 to 40 kW',
  '42': 'over 40 kW', '43': 'over 40 kW', '44': 'over 40 kW', '45': 'over 40 kW',
}
const KW_CODE = '(2[4-9]|3\\d|4[0-5])'

const [acSignal, hpSignal]: ExpectedSignalConfig[] = [
  {
    signalKey: 'ac_size_kw',
    type: 'enum',
    possibleValues: [...AC_SIZES],
    description: 'cooling capacity of the existing air conditioner (kW)',
    identify: {
      readFrom: 'the outdoor unit\'s data plate',
      transcribe: 'the model number exactly, plus the cooling capacity line in kW (the plate is the data label on the side of the outdoor unit)',
      decode: [
        { pattern: '(?:COOLING|NOMINAL|RATED)[^K]{0,40}?\\b(\\d(?:\\.\\d{1,2})?)\\s*KW', map: AC_PRINTED, label: 'cooling capacity printed on the plate' },
        // Size code inside a model-number-shaped token: "RXM35R", "MUZ-LN35VG", "SRC50ZS"
        { pattern: '[A-Z]{2,}-?[A-Z]{0,3}(20|25|35|42|50|60|71)[A-Z]', map: AC_CODE, label: 'size code in the model number' },
      ],
    },
  },
  {
    signalKey: 'heat_pump_size_kw',
    type: 'enum',
    possibleValues: [...HP_SIZES],
    description: 'heating output of the existing air source heat pump (kW)',
    identify: {
      readFrom: 'the heat pump\'s data plate',
      transcribe: 'the model number exactly, plus the heating capacity or nominal output line in kW (the plate is the data label on the side or back of the outdoor unit)',
      decode: [
        { pattern: '(?:HEATING|HEAT\\s*OUTPUT|NOMINAL|RATED)[^K]{0,40}?\\b(\\d{1,2}(?:\\.\\d{1,2})?)\\s*KW', map: HP_PRINTED, label: 'heating capacity printed on the plate' },
        {
          pattern: 'VWL\\s*(35|55|65|75|85|105|115|125)\\s*\\/',
          map: { '35': 'up to 5 kW', '55': 'up to 5 kW', '65': '6 to 7 kW', '75': '6 to 7 kW', '85': '8 to 9 kW', '105': '10 to 11 kW', '115': '10 to 11 kW', '125': '12 kW' },
          label: 'size code in the model number',
        },
        {
          pattern: 'PU[HZ]{1,2}-[A-Z]{1,4}?(40|50|60|80|85|112|120|140)',
          map: { '40': 'up to 5 kW', '50': 'up to 5 kW', '60': '6 to 7 kW', '80': '8 to 9 kW', '85': '8 to 9 kW', '112': '10 to 11 kW', '120': '12 kW', '140': '14 kW' },
          label: 'size code in the model number',
        },
        {
          pattern: '\\bE[BDR][GL]A(04|06|08|09|11|14|16)',
          map: { '04': 'up to 5 kW', '06': '6 to 7 kW', '08': '8 to 9 kW', '09': '8 to 9 kW', '11': '10 to 11 kW', '14': '14 kW', '16': '16 kW' },
          label: 'size code in the model number',
        },
        {
          pattern: '\\bAE(050|080|090|120|140|160)R',
          map: { '050': 'up to 5 kW', '080': '8 to 9 kW', '090': '8 to 9 kW', '120': '12 kW', '140': '14 kW', '160': '16 kW' },
          label: 'size code in the model number',
        },
      ],
    },
  },
]

const boilerSignal: ExpectedSignalConfig = {
  signalKey: 'boiler_output_kw',
  type: 'enum',
  possibleValues: [...BOILER_SIZES],
  description: 'size of the existing combi boiler (kW)',
  identify: {
    readFrom: 'the boiler\'s badge or data plate',
    transcribe: 'the model name on the front of the boiler exactly (e.g. "Greenstar 30i", "ecoTEC plus 832"), plus the hot water output line in kW from the data plate',
    decode: [
      { pattern: 'ECOTEC\\s*(?:PLUS|PRO|EXCLUSIVE)?\\s*8?' + KW_CODE + '\\b', map: BOILER_KW, label: 'size in the model name' },
      { pattern: 'GREENSTAR\\s*(?:\\d{4}\\s*(?:LIFE|STYLE)?\\s*)?' + KW_CODE + '\\s*(?:I|CDI|SI|R|KW)\\b', map: BOILER_KW, label: 'size in the model name' },
      { pattern: 'BAXI\\s*[2-8]' + KW_CODE + '\\b', map: BOILER_KW, label: 'size in the model name' },
      { pattern: '(?:LOGIC|VOGUE|INSTINCT|ESPRIT)[A-Z0-9+ ]{0,20}?\\bC' + KW_CODE + '\\b', map: BOILER_KW, label: 'size in the model name' },
      { pattern: '(?:COMBI|ENERGY|ULTIMATE)\\s*' + KW_CODE + '\\s*C?\\b', map: BOILER_KW, label: 'size in the model name' },
      { pattern: '\\b' + KW_CODE + '\\s*KW\\b', map: BOILER_KW, label: 'output printed on the plate' },
    ],
  },
}

const [acSizeSteps, hpSizeSteps, boilerSizeSteps]: WorkStepConfig[][] = [
  AC_SIZES.map((size, i) => ({
    id: ['ac_2_5kw', 'ac_3_5kw', 'ac_5kw', 'ac_7kw'][i]!,
    name: size + ' air conditioner',
    description: 'Supply and install a ' + size + ' split air conditioner (outdoor and indoor unit), like for like',
    costType: 'fixed' as const,
    defaultCost: [1700, 1950, 2350, 2750][i]!, // src: HV-1
    optional: true,
    triggerSignal: 'ac_size_kw',
    triggerCondition: { operator: 'equals' as const, value: size },
  })),
  HP_SIZES.map((size, i) => ({
    id: ['hp_5kw', 'hp_7kw', 'hp_9kw', 'hp_11kw', 'hp_12kw', 'hp_14kw', 'hp_16kw'][i]!,
    name: size.charAt(0).toUpperCase() + size.slice(1) + ' heat pump',
    description: 'Supply and install a ' + size + ' air source heat pump, like for like, commissioned',
    costType: 'fixed' as const,
    defaultCost: [5300, 5500, 5700, 5900, 6000, 6200, 6300][i]!, // src: HV-2, HV-3
    optional: true,
    triggerSignal: 'heat_pump_size_kw',
    triggerCondition: { operator: 'equals' as const, value: size },
  })),
  BOILER_SIZES.map((size, i) => ({
    id: ['boiler_24_26kw', 'boiler_27_30kw', 'boiler_31_35kw', 'boiler_36_40kw', 'boiler_over_40kw'][i]!,
    name: size.charAt(0).toUpperCase() + size.slice(1) + ' combi boiler',
    description: 'Supply and fit a ' + size + ' gas combi boiler in the same place, with flue, filter and controls',
    costType: 'fixed' as const,
    defaultCost: [2000, 2250, 2500, 2850, 3100][i]!, // src: HV-4, HV-5
    optional: true,
    triggerSignal: 'boiler_output_kw',
    triggerCondition: { operator: 'equals' as const, value: size },
  })),
]

const LOCATION_FIELD = {
  label: 'Where is the boiler or indoor unit?',
  fieldId: 'indoor_location',
  type: 'dropdown' as const,
  // T-222: it decides a price, so the customer must answer it
  required: true,
  options: ['Kitchen', 'Utility room or garage', 'Airing cupboard or other cupboard', 'Loft', 'Basement or cellar'],
}

const HARD_ACCESS_MULTIPLIERS = [
  { when: { fieldId: 'indoor_location', operator: 'equals', equals: 'Loft' }, multiplier: 1.15 }, // src: kept from the US pack (hard access), see notes
  { when: { fieldId: 'indoor_location', operator: 'equals', equals: 'Basement or cellar' }, multiplier: 1.1 }, // src: kept from the US pack (hard access), see notes
]

const SMART_THERMOSTAT = { name: 'Smart thermostat', price: 265, description: 'Supply and fit a smart thermostat (such as Hive or Nest)' } // src: HV-6

/**
 * New split air conditioning, priced only from the customer's answers (rooms, which are large or
 * upstairs, new or replacing, where the outdoor unit goes): nothing is read from a photo, and the
 * photos are for the business to check. Equipment is never sized from a photo.
 */
const MS_NEW = 'No, this is a new install'
const MS_REPLACE = 'Yes, replace the old one'
const MS_GROUND = 'On the ground'
const MS_BRACKET = 'On a wall bracket'
const MS_ROOF = 'On a flat roof'
const MS_FAR = 'No, it is further away'
const NOT_SURE = 'Not sure'

const miniSplit: VerticalPack['services'][number] = {
  name: 'Air Conditioning Installation',
  description: 'Install split air conditioning: one outdoor unit and a wall-mounted indoor unit in each room.',
  draft: {
    scope: {
      included: [
        'Outdoor unit and a wall-mounted indoor unit for each room',
        'Refrigerant pipework up to 5 metres per room',
        'Wall core hole, sealed',
        'Commissioning, test and F-gas record',
      ],
      excluded: [
        'Consumer unit upgrades',
        'Making good walls beyond the pipe hole',
        'Planning permission where the outdoor unit is not permitted development',
      ],
      assumptions: ['Indoor units go on an outside wall', 'A suitable circuit is available for the outdoor unit'],
    },
    media: {
      minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
      maxPhotos: 8,
      photoGuidance: 'The spot for the outdoor unit, then the wall in each room where an indoor unit goes. When replacing, the label on the old outdoor unit.',
      requiredAngles: [
        { id: 'outdoor_spot', label: 'Where the outdoor unit goes', guidance: 'The ground, wall or flat roof spot, with a little of the house around it' },
        { id: 'indoor_wall', label: 'The wall in each room', guidance: 'One photo per room, of the wall where the indoor unit goes' },
        { id: 'old_label', label: 'The old outdoor unit\'s label', guidance: 'Only when replacing: the data label on the side of the old outdoor unit' },
      ],
    },
    pricing: {
      pricingModel: 'per_unit',
      unitType: 'room',
      baseFee: 0,
      minimumCharge: 0,
      workSteps: [
        {
          id: 'ms_first_room',
          name: 'Outdoor unit, first room and commissioning',
          description: 'Outdoor unit, the first indoor unit, pipework, core hole, commissioning and test',
          costType: 'fixed',
          defaultCost: 1800, // src: HV-1, HV-7
          optional: false,
        },
        {
          id: 'ms_more_rooms',
          name: 'Each additional room',
          description: 'Another indoor unit with its pipework, on the same outdoor unit',
          costType: 'per_unit',
          defaultCost: 900, // src: HV-1, HV-7
          optional: false,
          unitLabel: 'room',
          quantitySource: { type: 'derived', formula: 'max(0, ms_rooms - 1)' },
        },
        {
          id: 'ms_large_room',
          name: 'Larger indoor unit',
          description: 'A larger indoor unit for a large or open-plan room',
          costType: 'per_unit',
          defaultCost: 400, // src: HV-1
          optional: false,
          unitLabel: 'room',
          quantitySource: { type: 'form_field', fieldId: 'ms_large_rooms', missingMeansZero: true },
        },
        {
          id: 'ms_upstairs_room',
          name: 'Upstairs room',
          description: 'A longer pipe run and more work to reach an upstairs room',
          costType: 'per_unit',
          defaultCost: 200, // src: HV-1
          optional: false,
          unitLabel: 'room',
          quantitySource: { type: 'form_field', fieldId: 'ms_upstairs_rooms', missingMeansZero: true },
        },
        {
          id: 'ms_removal',
          name: 'Remove and dispose of the old system',
          description: 'Recover the refrigerant, remove and dispose of the old units',
          costType: 'fixed',
          defaultCost: 150, // src: HV-7
          optional: true,
          when: { fieldId: 'ms_existing', operator: 'equals', equals: MS_REPLACE },
        },
        {
          id: 'ms_wall_bracket',
          name: 'Wall bracket for the outdoor unit',
          description: 'A wall bracket instead of a base on the ground',
          costType: 'fixed',
          defaultCost: 120, // src: HV-1
          optional: true,
          when: { fieldId: 'ms_outdoor_spot', operator: 'equals', equals: MS_BRACKET },
        },
        {
          id: 'ms_roof',
          name: 'Flat roof mounting',
          description: 'A roof stand and the work of getting the outdoor unit onto a flat roof',
          costType: 'fixed',
          defaultCost: 450, // src: HV-1
          optional: true,
          when: { fieldId: 'ms_outdoor_spot', operator: 'equals', equals: MS_ROOF },
        },
        {
          id: 'ms_long_run',
          name: 'Longer pipe run',
          description: 'The outdoor unit sits further from the rooms',
          costType: 'fixed',
          defaultCost: 250, // src: HV-1
          optional: true,
          when: { fieldId: 'ms_close', operator: 'equals', equals: MS_FAR },
        },
      ],
      addOns: [
        { name: 'Pipe trunking', price: 150, description: 'A neat cover over the pipework on the outside wall' }, // src: HV-1
        { name: 'Condensate pump', price: 180, description: 'Where the water from the indoor unit cannot drain by gravity' }, // src: HV-8
        { name: 'New dedicated circuit', price: 300, description: 'A new circuit from the consumer unit for the outdoor unit' }, // src: HV-1
      ],
      siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 8000 }, // src: derived: about 2x the typical three-room job in HV-7
    },
    expectedSignals: [],
    suggestedFields: [
      {
        label: 'How many rooms do you want air conditioning in?',
        fieldId: 'ms_rooms',
        type: 'number',
        required: true,
        criticalForPricing: true,
        helpText: 'From 1 to 5.',
      },
      {
        label: 'How many of those rooms are large or open plan?',
        fieldId: 'ms_large_rooms',
        type: 'number',
        required: false,
        helpText: 'Bigger than a large bedroom. Leave blank for none.',
      },
      {
        label: 'How many of those rooms are upstairs?',
        fieldId: 'ms_upstairs_rooms',
        type: 'number',
        required: false,
        helpText: 'Leave blank for none.',
      },
      { label: 'Is there air conditioning there now?', fieldId: 'ms_existing', type: 'dropdown', required: true, criticalForPricing: true, options: [MS_NEW, MS_REPLACE] },
      { label: 'Where should the outdoor unit go?', fieldId: 'ms_outdoor_spot', type: 'dropdown', required: true, criticalForPricing: true, options: [MS_GROUND, MS_BRACKET, MS_ROOF, NOT_SURE] },
      { label: 'Can the outdoor unit sit right outside those rooms?', fieldId: 'ms_close', type: 'dropdown', required: true, criticalForPricing: true, options: ['Yes', MS_FAR, NOT_SURE] },
    ],
  },
  addons: [
    { id: 'addon_line_set_cover', label: 'Pipe trunking', price: 150, triggerKeywords: ['trunking', 'pipe cover'] }, // src: HV-1
    { id: 'addon_condensate_pump', label: 'Condensate pump', price: 180, triggerKeywords: ['condensate pump'] }, // src: HV-8
    { id: 'addon_dedicated_circuit', label: 'New dedicated circuit', price: 300, triggerKeywords: ['dedicated circuit', 'new circuit'] }, // src: HV-1
  ],
  multipliers: [],
  promptContext:
    'The price comes from the customer\'s answers. Describe what the photos show. Never size equipment from a photo.',
}

export const hvacPackUK: VerticalPack = {
  id: 'hvac-replacement-uk',
  name: 'Heating and air conditioning (UK)',
  description:
    'Air conditioning, air source heat pump and combi boiler replacement, priced from the size on the data plate in the customer\'s photo; and new split air conditioning, priced from the customer\'s answers.',
  icon: '❄️',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    // ────────────────────────────────────────────────────────────────────
    // Split air conditioning (outdoor unit + matching indoor unit)
    // ────────────────────────────────────────────────────────────────────
    {
      name: 'Air Conditioning Replacement',
      description:
        'Replace a split air conditioner (outdoor unit and matching indoor unit), like for like.',
      draft: {
        scope: {
          included: [
            'New outdoor unit and matching indoor unit, same size as the existing system',
            'Pressure test of the existing refrigerant pipework, reused where sound',
            'New mounting where needed, and connection to the existing isolator',
            'Commissioning, test and F-gas record',
            'Removal and disposal of the old units, refrigerant recovered under F-gas rules',
          ],
          excluded: [
            'New pipework routes or making good walls',
            'A bigger or smaller system (needs a heat load check on site)',
            'Consumer unit upgrades',
            'Planning permission where the outdoor unit is not permitted development',
          ],
          assumptions: [
            'Like-for-like replacement at the size shown on the existing data plate',
            'The existing electrical circuit suits the new unit',
            'Clear access to the outdoor and indoor units',
          ],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance:
            'First, a close, sharp photo of the data label on the side of the outdoor unit (model number readable). Then the whole outdoor unit, and the indoor unit.',
          requiredAngles: [
            { id: 'rating_plate', label: 'Outdoor unit data plate', guidance: 'Close up, in focus, no glare — the model number must be readable' },
            { id: 'outdoor_unit', label: 'The whole outdoor unit', guidance: 'Step back so the unit and its mounting are in frame' },
            { id: 'indoor_unit', label: 'Indoor unit', guidance: 'The wall unit inside; skip if you can\'t reach it' },
          ],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 0,
          workSteps: [
            {
              id: 'ac_removal',
              name: 'Removal, recovery and disposal',
              description: 'Recover refrigerant, remove and dispose of the old outdoor and indoor units',
              costType: 'fixed',
              defaultCost: 150, // src: HV-7
              optional: false,
            },
            ...acSizeSteps!,
          ],
          addOns: [
            { name: 'New pipework', price: 250, description: 'Replace the refrigerant pipes between the indoor and outdoor units' }, // src: HV-1
            { name: 'Wi-Fi control', price: 110, description: 'Supply and fit a Wi-Fi adaptor for app control' }, // src: HV-9
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 5000 }, // src: derived: about 2x the typical job in HV-1
        },
        expectedSignals: [acSignal!],
        suggestedFields: [LOCATION_FIELD],
      },
      addons: [
        { id: 'addon_line_set', label: 'New pipework', price: 250, triggerKeywords: ['new pipework', 'new pipes', 'refrigerant pipes'] }, // src: HV-1
        { id: 'addon_thermostat', label: 'Wi-Fi control', price: 110, triggerKeywords: ['wi-fi', 'wifi', 'app control'] }, // src: HV-9
      ],
      multipliers: HARD_ACCESS_MULTIPLIERS,
      promptContext:
        'The price is set by the size on the outdoor unit\'s data plate. Report what the plate shows; never estimate the size from the unit\'s appearance.',
    },

    // ────────────────────────────────────────────────────────────────────
    // Air source heat pump (monobloc or split)
    // ────────────────────────────────────────────────────────────────────
    {
      name: 'Air Source Heat Pump Replacement',
      description: 'Replace an air source heat pump (outdoor unit and its controls), like for like on heating output.',
      draft: {
        scope: {
          included: [
            'New air source heat pump, same heating output as the existing one',
            'Connection to the existing heating pipework, cylinder and electrics',
            'Commissioning, heating and hot water test, and MCS certificate',
            'Removal and disposal of the old heat pump',
          ],
          excluded: [
            'New radiators, a new cylinder or pipework changes',
            'A bigger or smaller heat pump (needs a heat loss survey)',
            'Consumer unit or supply upgrades',
            'Boiler Upgrade Scheme grant (a heat pump replacing a heat pump does not qualify)',
          ],
          assumptions: [
            'Like-for-like replacement at the size shown on the existing data plate',
            'The existing electrical supply suits the new unit',
          ],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance:
            'First, a close, sharp photo of the data label on the outdoor unit (model number readable). Then the whole outdoor unit and the indoor controls or cylinder.',
          requiredAngles: [
            { id: 'rating_plate', label: 'Heat pump data plate', guidance: 'Close up, in focus, no glare — the model number must be readable' },
            { id: 'outdoor_unit', label: 'The whole outdoor unit', guidance: 'Step back so the unit and its base are in frame' },
            { id: 'indoor_unit', label: 'Indoor controls or cylinder', guidance: 'Skip if you can\'t reach it' },
          ],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 0,
          workSteps: [
            {
              id: 'hp_removal',
              name: 'Removal and disposal',
              description: 'Drain down, disconnect, remove and dispose of the old heat pump',
              costType: 'fixed',
              defaultCost: 300, // src: HV-3
              optional: false,
            },
            ...hpSizeSteps!,
          ],
          addOns: [SMART_THERMOSTAT],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 12000 }, // src: derived: about 2x the typical job in HV-2
        },
        expectedSignals: [hpSignal!],
        suggestedFields: [LOCATION_FIELD],
      },
      addons: [
        { id: 'addon_thermostat', label: 'Smart thermostat', price: 265, triggerKeywords: ['thermostat', 'nest', 'hive'] }, // src: HV-6
      ],
      multipliers: HARD_ACCESS_MULTIPLIERS,
      promptContext:
        'The price is set by the heating output on the heat pump\'s data plate. Report what the plate shows; never estimate the size from the unit\'s appearance.',
    },

    // ────────────────────────────────────────────────────────────────────
    // Gas combi boiler
    // ────────────────────────────────────────────────────────────────────
    {
      name: 'Combi Boiler Replacement',
      description: 'Replace a gas combi boiler with a new combi in the same place, like for like on size.',
      draft: {
        scope: {
          included: [
            'New gas combi boiler of the same size, in the same place',
            'New flue, magnetic filter and boiler controls',
            'Chemical flush of the heating system',
            'Commissioning by a Gas Safe engineer and Building Regulations notification',
            'Removal and disposal of the old boiler',
          ],
          excluded: [
            'Changing from a system or regular boiler to a combi',
            'Moving the boiler, or a new gas supply run',
            'New radiators or a power flush',
          ],
          assumptions: [
            'Like-for-like replacement at the size on the existing boiler',
            'The existing flue position meets current rules',
          ],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance:
            'First, a close, sharp photo of the front of the boiler showing its model name (for example "Greenstar 30i"), or the data plate under or inside the case. Then the whole boiler with the pipes below it.',
          requiredAngles: [
            { id: 'rating_plate', label: 'Boiler model name or data plate', guidance: 'Close up, in focus, no glare — the model name or the kW figure must be readable' },
            { id: 'whole_boiler', label: 'The whole boiler and pipes', guidance: 'Step back so the boiler, the pipes below it and the flue are in frame' },
          ],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 0,
          workSteps: [
            {
              id: 'boiler_removal',
              name: 'Removal and disposal',
              description: 'Drain down, disconnect, remove and dispose of the old boiler',
              costType: 'fixed',
              defaultCost: 200, // src: HV-5
              optional: false,
            },
            ...boilerSizeSteps!,
          ],
          addOns: [SMART_THERMOSTAT],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 5000 }, // src: derived: about 2x the typical job in HV-4
        },
        expectedSignals: [boilerSignal],
        suggestedFields: [LOCATION_FIELD],
      },
      addons: [
        { id: 'addon_thermostat', label: 'Smart thermostat', price: 265, triggerKeywords: ['thermostat', 'nest', 'hive'] }, // src: HV-6
      ],
      multipliers: HARD_ACCESS_MULTIPLIERS,
      promptContext:
        'The price is set by the size (kW) in the boiler\'s model name or on its data plate. Report what the boiler shows; never estimate it from the boiler\'s appearance.',
    },
    miniSplit,
  ],
}
