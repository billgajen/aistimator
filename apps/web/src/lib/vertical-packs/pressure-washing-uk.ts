/**
 * Pressure and jet washing pack — United Kingdom (T-226).
 *
 * PURE DATA. The UK counterpart of pressure-washing-us.ts, with the same
 * mechanism: priced only from the customer's answers, which surfaces and how
 * big each is. Driveways and patios are in size bands of square metres (the
 * prices are the per-m² rates of the sources at each band). "None" is the
 * first choice of each, and a surface left blank is not priced. The photos are
 * for the business to check; nothing is measured from them.
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 */

import type { WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

const NONE = 'None'

const SURFACES: Array<{ fieldId: string; label: string; line: string; sizes: Array<[string, number]> }> = [
  // src: PW-1, PW-2 (driveway), PW-2 (patio, walls, paths)
  { fieldId: 'pw_driveway', label: 'How big is the driveway?', line: 'Driveway', sizes: [['Up to 30 m²', 130], ['30 to 60 m²', 200], ['Over 60 m²', 290]] },
  { fieldId: 'pw_patio', label: 'How big is the patio or decking?', line: 'Patio or decking', sizes: [['Up to 15 m²', 120], ['15 to 30 m²', 200], ['Over 30 m²', 325]] },
  { fieldId: 'pw_walls', label: 'How much of the house walls or render?', line: 'House walls or render', sizes: [['One wall', 250], ['Whole house', 900]] },
  { fieldId: 'pw_walkways', label: 'Any paths or front steps to clean?', line: 'Paths or front steps', sizes: [['Yes', 90]] },
]

const steps: WorkStepConfig[] = SURFACES.flatMap((surface) =>
  surface.sizes.map(([size, cost]) => ({
    id: `${surface.fieldId}_${size.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/ /g, '_')}`,
    name: size === 'Yes' ? surface.line : `${surface.line}, ${size.toLowerCase()}`,
    description: 'Pre-treat, wash and rinse',
    costType: 'fixed' as const,
    defaultCost: cost, // src: PW-1, PW-2 (per size above)
    optional: true,
    when: { fieldId: surface.fieldId, operator: 'equals' as const, equals: size },
  }))
)

export const pressureWashingPackUK: VerticalPack = {
  id: 'pressure-washing-uk',
  name: 'Pressure and jet washing (UK)',
  description: 'Driveways, patios, decking, house walls and paths, priced by what is cleaned and how big it is.',
  icon: '💦',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Jet Washing',
      description: 'Jet wash driveways, patios and decking, house walls and paths.',
      draft: {
        scope: {
          included: ['Pre-treat', 'Wash', 'Rinse'],
          excluded: ['Roof cleaning', 'Paint or stain removal', 'Sealing'],
          assumptions: ['An outside tap is available'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 8,
          photoGuidance: 'One photo of each surface to be cleaned.',
          requiredAngles: [{ id: 'surfaces', label: 'Each surface to be cleaned', guidance: 'One photo per surface, the whole of it in frame' }],
        },
        pricing: {
          pricingModel: 'fixed',
          unitType: null,
          baseFee: 0,
          minimumCharge: 100, // src: PW-1
          workSteps: steps,
          addOns: [
            { name: 'Block paving re-sanding', price: 250, description: 'Brushing new kiln-dried sand into the joints after the wash' }, // src: PW-3
            { name: 'Gutter and fascia clean', price: 125, description: 'Cleaning the outside face of the gutters and fascias' }, // src: PW-2
          ],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 2000 }, // src: derived from PW-2
        },
        expectedSignals: [],
        suggestedFields: [
          ...SURFACES.map((surface) => ({
            label: surface.label,
            fieldId: surface.fieldId,
            type: 'dropdown' as const,
            // T-222: each decides a price, so the customer must answer it (the first option is "none of this")
            required: true,
            options: [NONE, ...surface.sizes.map(([size]) => size)],
          })),
          {
            label: 'Is there an outside tap we can use?',
            fieldId: 'pw_water',
            type: 'dropdown',
            required: true,
            options: ['Yes', 'No', 'Not sure'],
            // T-222: it changes no price; the business needs to know before the visit
            infoOnly: true,
          },
        ],
      },
      addons: [
        { id: 'addon_resanding', label: 'Block paving re-sanding', price: 250, triggerKeywords: ['re-sand', 'resand', 'kiln-dried', 'joints'] }, // src: PW-3
        { id: 'addon_gutter_clean', label: 'Gutter and fascia clean', price: 125, triggerKeywords: ['gutter', 'fascia'] }, // src: PW-2
      ],
      multipliers: [],
      promptContext: 'The price comes from the customer\'s answers, with sizes in square metres. Describe what the photos show; never estimate a surface\'s size from a photo.',
    },
  ],
}
