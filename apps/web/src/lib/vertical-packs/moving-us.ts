/**
 * Moving pack — United States (T-224).
 *
 * PURE DATA. Priced only from the customer's answers: the size of the home,
 * stairs, how far, and for labor-only help the crew and the hours booked. Each
 * service's minimum charge is the price of its smallest job, so the picker's
 * "From" price is one a customer can really be quoted. A
 * mover cannot measure a home from a photo, so nothing is measured from one
 * and photos are optional (the photo rule, T-223).
 *
 * STARTING PRICES: every rate below is a typical US starting price for the
 * business to check and change to its own before it goes live. They are
 * round national figures, not a quote for any area (OWNER-TODO.md, T-224).
 *
 * T-225: the local move by home size and the hourly crew rates are the owner's
 * figures, from 2026 US price guides. Packing keeps the share of the move's
 * price it had for each home size, to the nearest $25. Each minimum charge is
 * still the price of the service's smallest job.
 */

import type { WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

/** The home sizes a customer picks from, with each service's starting price for that size */
const SIZES = [
  { key: 'one_bed', answer: 'Studio or 1 bedroom', line: 'studio or 1 bedroom', move: 550, packing: 375 },
  { key: 'two_bed', answer: '2 bedrooms', line: '2 bedrooms', move: 950, packing: 575 },
  { key: 'three_bed', answer: '3 bedrooms', line: '3 bedrooms', move: 1500, packing: 850 },
  { key: 'four_bed', answer: '4 bedrooms or more', line: '4 bedrooms or more', move: 2200, packing: 1175 },
] as const

const ONE_FLIGHT = 'One flight'
const TWO_FLIGHTS = 'Two flights or more'
const MID_DISTANCE = '10 to 30 miles'
const FAR_DISTANCE = '30 to 50 miles'
const BRING_MATERIALS = 'Please bring them'

const CREWS = [
  { key: 'two', answer: '2 movers', name: 'Two movers', rate: 120 },
  { key: 'three', answer: '3 movers', name: 'Three movers', rate: 170 },
  { key: 'four', answer: '4 movers', name: 'Four movers', rate: 220 },
] as const

const moveSteps: WorkStepConfig[] = [
  ...SIZES.map((size) => ({
    id: `mv_${size.key}`,
    name: `Local move, ${size.line}`,
    description: 'Truck and crew: loading, driving and unloading',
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
    defaultCost: 75, // starting price, for the business to change
    optional: true,
    when: { fieldId: 'mv_stairs', operator: 'equals', equals: ONE_FLIGHT },
  },
  {
    id: 'mv_stairs_two',
    name: 'Stairs, two flights or more',
    description: 'Carrying up or down two or more flights of stairs',
    costType: 'fixed',
    defaultCost: 150, // starting price, for the business to change
    optional: true,
    when: { fieldId: 'mv_stairs', operator: 'equals', equals: TWO_FLIGHTS },
  },
  {
    id: 'mv_travel_mid',
    name: 'Travel, 10 to 30 miles',
    description: 'Driving time and fuel between the two homes',
    costType: 'fixed',
    defaultCost: 60, // starting price, for the business to change
    optional: true,
    when: { fieldId: 'mv_distance', operator: 'equals', equals: MID_DISTANCE },
  },
  {
    id: 'mv_travel_far',
    name: 'Travel, 30 to 50 miles',
    description: 'Driving time and fuel between the two homes',
    costType: 'fixed',
    defaultCost: 120, // starting price, for the business to change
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
    defaultCost: 30, // starting percentage, for the business to change
    percentOf: SIZES.map((size) => `pk_${size.key}`),
    optional: true,
    when: { fieldId: 'pk_supplies', operator: 'equals', equals: BRING_MATERIALS },
  },
]

const PROMPT = 'The price comes from the customer\'s answers. Describe what the photos show; never estimate the size of the move or the time it takes from a photo.'

export const movingPackUS: VerticalPack = {
  id: 'moving-us',
  name: 'Moving (US)',
  description: 'Local moves, packing and labor-only help, priced by the size of the home or by the hour.',
  icon: '📦',
  rateCurrency: 'USD',
  region: 'US',
  services: [
    {
      name: 'Local Move',
      description: 'A local move with a truck and crew: loading, driving and unloading.',
      draft: {
        scope: {
          included: [
            'A moving truck and crew',
            'Loading, driving and unloading',
            'Furniture pads and floor protection',
            'Taking apart and putting back together standard beds and tables',
          ],
          excluded: ['Packing into boxes (a separate service)', 'Moves of more than 50 miles', 'Pianos, safes and pool tables (an optional extra)', 'Storage'],
          assumptions: ['Everything is boxed and ready on the day', 'The truck can park close to both doors'],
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
          minimumCharge: 550, // starting price, for the business to change: the smallest move
          workSteps: moveSteps,
          addOns: [{ name: 'Piano, safe or pool table', price: 150, description: 'Extra crew time and equipment for one very heavy item' }],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 3000 },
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
            options: ['No stairs, or an elevator', ONE_FLIGHT, TWO_FLIGHTS],
          },
          { label: 'How far apart are the two homes?', fieldId: 'mv_distance', type: 'dropdown', required: true, criticalForPricing: true, options: ['Under 10 miles', MID_DISTANCE, FAR_DISTANCE] },
        ],
      },
      addons: [{ id: 'addon_heavy_item', label: 'Piano, safe or pool table', price: 150, triggerKeywords: ['piano', 'gun safe', 'pool table'] }],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Packing Service',
      description: 'A crew packs your home into boxes before the move.',
      draft: {
        scope: {
          included: ['Packing of every room into boxes', 'Wrapping of dishes, glasses and other fragile things', 'A label on each box saying which room it is from'],
          excluded: ['Moving the boxes (a separate service)', 'Unpacking', 'Custom wooden crates', 'Wraps for TVs, mirrors and artwork (an optional extra)'],
          assumptions: ['Packing is done the day before the move, or that morning', 'Closets and cabinets can be reached'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 8,
          photoGuidance: 'Optional: a photo of each room, with closets and cabinets open.',
          requiredAngles: [{ id: 'rooms', label: 'Each room', guidance: 'One wide photo per room, closets and cabinets open' }],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 375, // starting price, for the business to change: the smallest home
          workSteps: packingSteps,
          addOns: [{ name: 'TV, mirror and artwork wraps', price: 120, description: 'Padded wraps or cartons for up to 4 TVs, large mirrors or framed artworks' }],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 2000 },
        },
        expectedSignals: [],
        suggestedFields: [
          { label: 'How big is the home?', fieldId: 'pk_size', type: 'dropdown', required: true, criticalForPricing: true, options: SIZES.map((s) => s.answer) },
          { label: 'Who supplies the boxes and packing materials?', fieldId: 'pk_supplies', type: 'dropdown', required: true, criticalForPricing: true, options: ['I have my own', BRING_MATERIALS] },
        ],
      },
      addons: [{ id: 'addon_fragile_wraps', label: 'TV, mirror and artwork wraps', price: 120, triggerKeywords: ['television', 'flat screen', 'mirror', 'artwork'] }],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Labor-Only Moving Help',
      description: 'Movers by the hour to load or unload your own truck, trailer or container.',
      draft: {
        scope: {
          included: ['A crew to load, unload or move things within the home', 'Dollies, straps and basic tools'],
          excluded: ['A truck, and driving', 'Boxes and packing materials', 'Pianos, safes and pool tables'],
          assumptions: ['A two-hour minimum', 'Time past the hours booked is charged at the same hourly rate', 'You provide the truck, trailer or container'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 6,
          photoGuidance: 'Optional: a photo of what is to be moved, and of the truck or container.',
          requiredAngles: [{ id: 'load', label: 'What is to be moved', guidance: 'Step back so the whole load is in frame' }],
        },
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'hour',
          baseFee: 0,
          minimumCharge: 240, // starting price, for the business to change: two movers for two hours
          workSteps: CREWS.map((crew) => ({
            id: `lb_${crew.key}`,
            name: crew.name,
            description: 'A crew with dollies and straps, by the hour',
            costType: 'per_hour' as const,
            defaultCost: crew.rate, // starting hourly rate, for the business to change
            optional: true,
            unitLabel: 'hour',
            when: { fieldId: 'lb_crew', operator: 'equals' as const, equals: crew.answer },
            quantitySource: { type: 'form_field' as const, fieldId: 'lb_hours' },
          })),
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1500 },
        },
        expectedSignals: [],
        suggestedFields: [
          {
            label: 'How many movers do you need?',
            fieldId: 'lb_crew',
            type: 'dropdown',
            required: true,
            criticalForPricing: true,
            options: CREWS.map((c) => c.answer),
            helpText: 'Two movers suit a 1 or 2 bedroom home.',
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
