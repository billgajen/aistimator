/**
 * Removals pack — United Kingdom (T-226), the UK version of moving-us.ts.
 *
 * PURE DATA. Priced only from the customer's answers: the size of the home,
 * stairs, how far, and for man and van work the crew and the hours booked.
 * Each service's minimum charge is the price of its smallest job, so the
 * picker's "From" price is one a customer can really be quoted. A remover
 * cannot measure a home from a photo, so nothing is measured from one and
 * photos are optional (the photo rule, T-223).
 *
 * UK removals are priced by the size of the home for a full removal, and by
 * the crew, the van and the hour for man and van work. Road distances stay in
 * miles, as UK road signs and UK removers use them.
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 * They include VAT, as UK cost guides show them, and are round national
 * figures outside London; the business checks and changes them to its own
 * before it goes live.
 */

import type { WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

/** The home sizes a customer picks from, with each service's starting price for that size */
const SIZES = [
  { key: 'one_bed', answer: 'Studio or 1 bedroom', line: 'studio or 1 bedroom', move: 400, packing: 225 }, // src: MOV-HOA, MOV-FS, MOV-PACK
  { key: 'two_bed', answer: '2 bedrooms', line: '2 bedrooms', move: 650, packing: 325 }, // src: MOV-HOA, MOV-FS, MOV-PACK
  { key: 'three_bed', answer: '3 bedrooms', line: '3 bedrooms', move: 950, packing: 450 }, // src: MOV-HOA, MOV-FS, MOV-PACK
  { key: 'four_bed', answer: '4 bedrooms or more', line: '4 bedrooms or more', move: 1400, packing: 650 }, // src: MOV-HOA, MOV-FS, MOV-PACK
] as const

const ONE_FLIGHT = 'One flight'
const TWO_FLIGHTS = 'Two flights or more'
const MID_DISTANCE = '10 to 30 miles'
const FAR_DISTANCE = '30 to 50 miles'
const BRING_MATERIALS = 'Please bring them'

/** Man and van: the crew, with the van that goes with it, at an hourly rate */
const CREWS = [
  { key: 'one', answer: '1 person and a van', name: 'One person and a van', rate: 65 }, // src: MOV-HOUR
  { key: 'two', answer: '2 people and a van', name: 'Two people and a van', rate: 80 }, // src: MOV-HOUR
  { key: 'three', answer: '3 people and a Luton van', name: 'Three people and a Luton van', rate: 95 }, // src: MOV-HOUR
] as const

const moveSteps: WorkStepConfig[] = [
  ...SIZES.map((size) => ({
    id: `mv_${size.key}`,
    name: `Local removal, ${size.line}`,
    description: 'Van and crew: loading, driving and unloading',
    costType: 'fixed' as const,
    defaultCost: size.move, // starting price, for the business to change
    optional: true,
    when: { fieldId: 'mv_size', operator: 'equals' as const, equals: size.answer },
  })),
  {
    id: 'mv_stairs_one',
    name: 'Stairs, one flight',
    description: 'Carrying up or down one flight of stairs',
    costType: 'fixed',
    defaultCost: 40, // src: MOV-HOUR, MOV-FS (about half an hour of a two-person crew)
    optional: true,
    when: { fieldId: 'mv_stairs', operator: 'equals', equals: ONE_FLIGHT },
  },
  {
    id: 'mv_stairs_two',
    name: 'Stairs, two flights or more',
    description: 'Carrying up or down two or more flights of stairs',
    costType: 'fixed',
    defaultCost: 80, // src: MOV-FS (an upper flat with no lift adds an hour or more), MOV-HOUR
    optional: true,
    when: { fieldId: 'mv_stairs', operator: 'equals', equals: TWO_FLIGHTS },
  },
  {
    id: 'mv_travel_mid',
    name: 'Travel, 10 to 30 miles',
    description: 'Driving time and fuel between the two homes',
    costType: 'fixed',
    defaultCost: 60, // src: MOV-HOUR (about 45 minutes of a two-person crew and van)
    optional: true,
    when: { fieldId: 'mv_distance', operator: 'equals', equals: MID_DISTANCE },
  },
  {
    id: 'mv_travel_far',
    name: 'Travel, 30 to 50 miles',
    description: 'Driving time and fuel between the two homes',
    costType: 'fixed',
    defaultCost: 120, // src: MOV-HOUR (about 1.5 hours of a two-person crew and van)
    optional: true,
    when: { fieldId: 'mv_distance', operator: 'equals', equals: FAR_DISTANCE },
  },
]

const packingSteps: WorkStepConfig[] = [
  ...SIZES.map((size) => ({
    id: `pk_${size.key}`,
    name: `Packing, ${size.line}`,
    description: 'A crew packs every room into boxes and labels them',
    costType: 'fixed' as const,
    defaultCost: size.packing, // starting price, for the business to change
    optional: true,
    when: { fieldId: 'pk_size', operator: 'equals' as const, equals: size.answer },
  })),
  {
    id: 'pk_materials',
    name: 'Boxes and packing materials',
    description: 'Boxes, paper and tape, supplied by us',
    costType: 'percent',
    defaultCost: 25, // starting percentage, for the business to change (MOV-PACK: materials about 15% to 30% of the packing price)
    percentOf: SIZES.map((size) => `pk_${size.key}`),
    optional: true,
    when: { fieldId: 'pk_supplies', operator: 'equals', equals: BRING_MATERIALS },
  },
]

const PROMPT = 'The price comes from the customer\'s answers. Describe what the photos show; never estimate the size of the move or the time it takes from a photo.'

export const movingPackUK: VerticalPack = {
  id: 'moving-uk',
  name: 'Removals (UK)',
  description: 'Local removals, packing, and man and van by the hour, priced by the size of the home or by the hour.',
  icon: '📦',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Local House Removal',
      description: 'A local house or flat removal with a van and crew: loading, driving and unloading.',
      draft: {
        scope: {
          included: [
            'A removal van and crew',
            'Loading, driving and unloading',
            'Furniture blankets and floor protection',
            'Taking apart and putting back together standard beds and tables',
          ],
          excluded: ['Packing into boxes (a separate service)', 'Moves of more than 50 miles', 'Pianos and safes (an optional extra)', 'Storage', 'Council parking suspensions'],
          assumptions: ['Everything is boxed and ready on the day', 'The van can park close to both doors'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 8,
          photoGuidance: 'Optional: a photo of each room, and of anything large, heavy or fragile.',
          requiredAngles: [
            { id: 'rooms', label: 'Each room', guidance: 'One wide photo per room, from the doorway' },
            { id: 'large_items', label: 'Anything large or heavy', guidance: 'A photo of each big or awkward item' },
          ],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 400, // src: MOV-HOA, MOV-FS (the smallest removal)
          workSteps: moveSteps,
          addOns: [{ name: 'Piano or safe', price: 180, description: 'Extra crew time and equipment for one very heavy item' }], // src: MOV-PIANO
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 2000 }, // src: derived, about 2x the 3-bedroom removal in MOV-HOA and MOV-FS
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'How big is the home you are moving out of?', fieldId: 'mv_size', type: 'dropdown', required: true, criticalForPricing: true, options: SIZES.map((s) => s.answer) },
          {
            label: 'Are there stairs at either home?',
            fieldId: 'mv_stairs',
            type: 'dropdown',
            required: true,
            criticalForPricing: true,
            options: ['No stairs, or a lift', ONE_FLIGHT, TWO_FLIGHTS],
          },
          { label: 'How far apart are the two homes?', fieldId: 'mv_distance', type: 'dropdown', required: true, criticalForPricing: true, options: ['Under 10 miles', MID_DISTANCE, FAR_DISTANCE] },
        ],
      },
      addons: [{ id: 'addon_heavy_item', label: 'Piano or safe', price: 180, triggerKeywords: ['piano', 'safe'] }], // src: MOV-PIANO
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Removals Packing Service',
      description: 'A crew packs your home into boxes before the move.',
      draft: {
        scope: {
          included: ['Packing of every room into boxes', 'Wrapping of crockery, glasses and other fragile things', 'A label on each box saying which room it is from'],
          excluded: ['Moving the boxes (a separate service)', 'Unpacking', 'Wooden crates for antiques', 'Wraps for TVs, mirrors and pictures (an optional extra)'],
          assumptions: ['Packing is done the day before the move, or that morning', 'Wardrobes and cupboards can be reached'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 8,
          photoGuidance: 'Optional: a photo of each room, with wardrobes and cupboards open.',
          requiredAngles: [{ id: 'rooms', label: 'Each room', guidance: 'One wide photo per room, wardrobes and cupboards open' }],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 225, // src: MOV-PACK (the smallest home)
          workSteps: packingSteps,
          addOns: [{ name: 'TV, mirror and picture wraps', price: 90, description: 'Padded wraps or cartons for up to 4 TVs, large mirrors or framed pictures' }], // src: MOV-PACK (fragile-only packing from £80)
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1000 }, // src: derived, about 2x the 3-bedroom packing price in MOV-PACK
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'How big is the home?', fieldId: 'pk_size', type: 'dropdown', required: true, criticalForPricing: true, options: SIZES.map((s) => s.answer) },
          { label: 'Who supplies the boxes and packing materials?', fieldId: 'pk_supplies', type: 'dropdown', required: true, criticalForPricing: true, options: ['I have my own', BRING_MATERIALS] },
        ],
      },
      addons: [{ id: 'addon_fragile_wraps', label: 'TV, mirror and picture wraps', price: 90, triggerKeywords: ['television', 'tv', 'mirror', 'picture', 'artwork'] }], // src: MOV-PACK
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Man and Van by the Hour',
      description: 'A van and crew by the hour, for a small move, a few large items or loading and unloading.',
      draft: {
        scope: {
          included: ['A van and crew to load, drive and unload', 'Blankets, straps and a sack truck'],
          excluded: ['Boxes and packing materials', 'Pianos and safes', 'Taking furniture apart, unless booked'],
          assumptions: ['A two-hour minimum', 'Time past the hours booked is charged at the same hourly rate', 'The hours run from arrival at the first address to leaving the last'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance: 'Optional: a photo of what is to be moved.',
          requiredAngles: [{ id: 'load', label: 'What is to be moved', guidance: 'Step back so the whole load is in frame' }],
        },
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'hour',
          baseFee: 0,
          minimumCharge: 130, // src: MOV-HOUR (one person and a van for the two-hour minimum)
          workSteps: CREWS.map((crew) => ({
            id: `lb_${crew.key}`,
            name: crew.name,
            description: 'A van and crew with blankets and straps, by the hour',
            costType: 'per_hour' as const,
            defaultCost: crew.rate, // starting hourly rate, for the business to change
            optional: true,
            unitLabel: 'hour',
            when: { fieldId: 'lb_crew', operator: 'equals' as const, equals: crew.answer },
            quantitySource: { type: 'form_field' as const, fieldId: 'lb_hours' },
          })),
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 800 }, // src: derived, about a full day of the largest crew in MOV-HOUR
        },
        expectedSignals: [],
        suggestedFields: [
          {
            label: 'How many people do you need?',
            fieldId: 'lb_crew',
            type: 'dropdown',
            required: true,
            criticalForPricing: true,
            options: CREWS.map((c) => c.answer),
            helpText: 'One person suits a few items; two suit a 1 or 2 bedroom flat.',
          },
          {
            label: 'How many hours do you want to book?',
            fieldId: 'lb_hours',
            type: 'number',
            required: true,
            criticalForPricing: true,
            helpText: 'The minimum is 2 hours. Most jobs take 2 to 4.',
          },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
  ],
}
