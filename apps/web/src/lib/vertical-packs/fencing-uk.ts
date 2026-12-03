/**
 * Fence installation pack — United Kingdom (T-226).
 *
 * PURE DATA. The UK counterpart of fencing-us.ts, with the same steps,
 * questions and wiring. Priced only from the customer's answers: the length
 * (their rough figure in metres), material, height, gates, an old fence, and
 * the slope. Each material is a per-metre line chosen by the answer, at 1.2 m
 * tall; a 1.8 m fence adds 18% and sloped ground adds 10%, both as percent
 * lines on the fence run (a price line may not be below 0, so the US file's
 * minus line for the lower fence is a plus line for the taller one here). The photos are for the business to check;
 * nothing is measured from them.
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 */

import type { WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

const MATERIALS: Array<{ key: string; answer: string; cost: number }> = [
  { key: 'wood', answer: 'Timber panels or closeboard', cost: 95 }, // src: FEN-1 (1.2 m: the 1.8 m figure less the height line)
  { key: 'composite', answer: 'Composite', cost: 110 }, // src: FEN-2 (1.2 m, as above)
  { key: 'chain_link', answer: 'Chain link', cost: 45 }, // src: FEN-3 (1.2 m, as above)
]
const RUN_STEPS = MATERIALS.map((m) => `fence_${m.key}`)

const steps: WorkStepConfig[] = [
  ...MATERIALS.map((m) => ({
    id: `fence_${m.key}`,
    name: `${m.answer} fence`,
    description: 'Posts set in concrete, panels or mesh, and fixings, per metre',
    costType: 'per_unit' as const,
    defaultCost: m.cost, // src: FEN-1, FEN-2, FEN-3 (per metre, 1.2 m tall)
    optional: true,
    unitLabel: 'm',
    when: { fieldId: 'fence_material', operator: 'equals' as const, equals: m.answer },
    quantitySource: { type: 'form_field' as const, fieldId: 'fence_length_m' },
  })),
  {
    id: 'fence_1_8m',
    name: '1.8 m height',
    description: 'A 1.8 m fence costs more than the 1.2 m price',
    costType: 'percent',
    defaultCost: 18, // src: FEN-1, FEN-3 (derived percentage)
    percentOf: RUN_STEPS,
    optional: true,
    when: { fieldId: 'fence_height', operator: 'equals', equals: '1.8 m' },
  },
  {
    id: 'fence_slope',
    name: 'Sloped ground',
    description: 'Stepping the panels on a slope',
    costType: 'percent',
    defaultCost: 10, // src: FEN-5 (derived percentage)
    percentOf: RUN_STEPS,
    optional: true,
    when: { fieldId: 'fence_ground', operator: 'equals', equals: 'Sloped' },
  },
  {
    id: 'fence_gate',
    name: 'Gate',
    description: 'A garden gate with hinges and a latch',
    costType: 'per_unit',
    defaultCost: 300, // src: FEN-1, FEN-3
    optional: false,
    unitLabel: 'gate',
    quantitySource: { type: 'form_field', fieldId: 'fence_gates', missingMeansZero: true },
  },
  {
    id: 'fence_removal',
    name: 'Old fence removal',
    description: 'Taking down and disposing of the old fence, per metre',
    costType: 'per_unit',
    defaultCost: 20, // src: FEN-4
    optional: true,
    unitLabel: 'm',
    when: { fieldId: 'fence_old', operator: 'equals', equals: 'Yes' },
    quantitySource: { type: 'form_field', fieldId: 'fence_length_m' },
  },
]

export const fencingPackUK: VerticalPack = {
  id: 'fencing-uk',
  name: 'Fencing (UK)',
  description: 'Timber, composite and chain link fences, priced per metre from the customer\'s length, height and material.',
  icon: '🪵',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Fence Installation',
      description: 'Put up a timber, composite or chain link garden fence, with gates.',
      draft: {
        scope: {
          included: ['Posts set in concrete', 'Panels, boards or mesh', 'Fixings', 'Clean-up'],
          excluded: ['Planning permission', 'A boundary survey', 'Tree or stump removal', 'Breaking out rock or old concrete'],
          assumptions: ['The boundary is agreed and marked', 'Clear access along the fence line'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 8,
          photoGuidance: 'Along the fence line from each end, and any old fence.',
          requiredAngles: [
            { id: 'line_end_a', label: 'Along the fence line, from one end', guidance: 'Stand at one end and look along where the fence goes' },
            { id: 'line_end_b', label: 'From the other end', guidance: 'The same, from the other end' },
            { id: 'old_fence', label: 'Any old fence', guidance: 'Only if there is a fence to take down' },
          ],
        },
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'm',
          baseFee: 0,
          minimumCharge: 0,
          workSteps: steps,
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 3000 }, // src: derived from FEN-1
        },
        expectedSignals: [],
        suggestedFields: [
          {
            label: 'Roughly how long is the fence (metres)?',
            fieldId: 'fence_length_m',
            type: 'number',
            required: true,
            criticalForPricing: true,
            helpText: 'One big step is about a metre, and a fence panel is 1.8 m wide. A rough number is fine.',
          },
          { label: 'What material?', fieldId: 'fence_material', type: 'dropdown', required: true, criticalForPricing: true, options: MATERIALS.map((m) => m.answer) },
          { label: 'How tall?', fieldId: 'fence_height', type: 'dropdown', required: true, criticalForPricing: true, options: ['1.2 m', '1.8 m'] },
          { label: 'How many gates?', fieldId: 'fence_gates', type: 'number', required: false, helpText: 'Leave blank for none.' },
          { label: 'Is there an old fence to take down?', fieldId: 'fence_old', type: 'dropdown', required: true, criticalForPricing: true, options: ['No', 'Yes'] },
          { label: 'Is the ground flat?', fieldId: 'fence_ground', type: 'dropdown', required: true, criticalForPricing: true, options: ['Mostly flat', 'Sloped', 'Not sure'] },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: 'The price comes from the customer\'s answers, with the fence length in metres. Describe what the photos show; never estimate the fence length from a photo.',
    },
  ],
}
