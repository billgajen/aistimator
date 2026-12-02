/**
 * Handyman pack — United States (T-224).
 *
 * PURE DATA. Priced only from the customer's answers:
 *   - by the hour: the hours the customer books (a two-hour minimum);
 *   - small jobs: a price list. The customer says how many of each job
 *     (an unanswered count means none, and the form asks for at least one).
 * Nothing is measured from a photo, so photos are optional (the photo rule,
 * T-223); a photo of each job helps the business bring the right things.
 *
 * STARTING PRICES: every rate below is a typical US starting price for the
 * business to check and change to its own before it goes live. They are
 * round national figures, not a quote for any area (OWNER-TODO.md, T-224).
 */

import type { SuggestedField, WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

const JOBS = [
  { key: 'tv', name: 'TV wall mounting', description: 'A TV hung on your wall mount, level, with the cables tidied', ask: 'How many TVs to mount on a wall?', unit: 'TV', cost: 125 },
  { key: 'fixture', name: 'Light fixture or ceiling fan swap', description: 'An old light fixture or ceiling fan taken down and the new one put up on the same box', ask: 'How many light fixtures or ceiling fans to swap?', unit: 'fixture', cost: 150 },
  { key: 'door', name: 'Inside door hung or adjusted', description: 'An inside door hung, or planed and adjusted so it closes properly', ask: 'How many inside doors to hang or adjust?', unit: 'door', cost: 110 },
  { key: 'hang', name: 'Shelf, mirror or curtain rod hung', description: 'A shelf, mirror, picture or curtain rod hung level, with the right anchors', ask: 'How many shelves, mirrors or curtain rods to hang?', unit: 'item', cost: 40 },
  { key: 'assembly', name: 'Furniture assembly', description: 'A piece of flat-pack furniture put together', ask: 'How many pieces of furniture to assemble?', unit: 'piece', cost: 80 },
  { key: 'caulk', name: 'Tub or shower re-caulked', description: 'Old caulk removed and a new bead run around a tub or shower', ask: 'How many tubs or showers to re-caulk?', unit: 'tub or shower', cost: 120 },
] as const

const jobSteps: WorkStepConfig[] = JOBS.map((job) => ({
  id: `sj_${job.key}`,
  name: job.name,
  description: job.description,
  costType: 'per_unit' as const,
  defaultCost: job.cost, // starting price, for the business to change
  optional: false,
  unitLabel: job.unit,
  quantitySource: { type: 'form_field' as const, fieldId: `sj_${job.key}_count`, missingMeansZero: true },
}))

const jobFields: SuggestedField[] = JOBS.map((job) => ({
  label: job.ask,
  fieldId: `sj_${job.key}_count`,
  type: 'number' as const,
  required: false,
  // Not criticalForPricing: a price list must accept "just the TV" (blank = none, T-131)
  helpText: 'Leave blank for none.',
}))

const PROMPT = 'The price comes from the customer\'s answers. Describe what the photos show of each job; never estimate the time a job takes from a photo.'

export const handymanPackUS: VerticalPack = {
  id: 'handyman-us',
  name: 'Handyman (US)',
  description: 'A handyman by the hour, and common small jobs at a set price each.',
  icon: '🔧',
  rateCurrency: 'USD',
  region: 'US',
  services: [
    {
      name: 'Handyman by the Hour',
      description: 'A handyman for your list of small jobs, booked by the hour.',
      draft: {
        scope: {
          included: ['A skilled handyman with standard tools', 'Small repairs, hanging, assembly, caulking and adjustments', 'Clean-up when the work is done'],
          excluded: ['Materials and parts (charged at cost)', 'Work that needs a licensed electrician or plumber, or a permit', 'Roof work, and ladder work above one story'],
          assumptions: ['A two-hour minimum', 'Time past the hours booked is charged at the same hourly rate'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 8,
          photoGuidance: 'Optional: one photo of each thing on your list.',
          requiredAngles: [{ id: 'jobs', label: 'Each thing on your list', guidance: 'One photo per job, close enough to see what is wrong' }],
        },
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'hour',
          baseFee: 0,
          minimumCharge: 150, // starting price, for the business to change: two hours
          workSteps: [
            {
              id: 'hh_labor',
              name: 'Handyman labor',
              description: 'One handyman with tools',
              costType: 'per_hour',
              defaultCost: 75, // starting hourly rate, for the business to change
              optional: false,
              unitLabel: 'hour',
              quantitySource: { type: 'form_field', fieldId: 'hh_hours' },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1200 },
        },
        expectedSignals: [],
        suggestedFields: [
          {
            label: 'How many hours do you want to book?',
            fieldId: 'hh_hours',
            type: 'number',
            required: true,
            criticalForPricing: true,
            helpText: 'The minimum is 2 hours. A short list of small jobs usually takes 2 to 4.',
          },
          {
            label: 'Who supplies the materials?',
            fieldId: 'hh_materials',
            type: 'dropdown',
            required: true,
            options: ['I have everything', 'Please bring what is needed', 'Not sure'],
            // it changes no price here (materials are charged at cost); the business needs to know what to bring
            infoOnly: true,
          },
        ],
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
    {
      name: 'Small Jobs',
      description: 'Common small jobs at a set price each: mounting, hanging, assembly and swaps.',
      draft: {
        scope: {
          included: ['The jobs you list, done in one visit', 'Standard screws, anchors and caulk', 'Clean-up when the work is done'],
          excluded: ['The TV mount, fixtures, doors and furniture themselves', 'New wiring or plumbing', 'Mounting on brick, stone or tile (quoted on site)'],
          assumptions: ['You supply the things to be mounted, hung or put together', 'For a fixture swap, the wiring and the box are in working order'],
        },
        media: {
          minPhotos: 0, // T-223 (B1): optional. No price here can only come from a photo.
          maxPhotos: 8,
          photoGuidance: 'Optional: one photo of each job, and of the wall or spot it goes on.',
          requiredAngles: [{ id: 'jobs', label: 'Each job', guidance: 'One photo per job, with the wall or the spot it goes on' }],
        },
        pricing: {
          pricingModel: 'per_unit',
          unitType: 'job',
          baseFee: 0,
          minimumCharge: 125, // starting price, for the business to change
          workSteps: jobSteps,
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 1200 },
        },
        expectedSignals: [],
        suggestedFields: jobFields,
      },
      addons: [],
      multipliers: [],
      promptContext: PROMPT,
    },
  ],
}
