/**
 * Handyman pack — United Kingdom (T-226).
 *
 * PURE DATA. Priced only from the customer's answers:
 *   - by the hour: the hours the customer books (a two-hour minimum);
 *   - small jobs: a price list. The customer says how many of each job
 *     (an unanswered count means none, and the form asks for at least one).
 * Nothing is measured from a photo, so photos are optional (the photo rule,
 * T-223); a photo of each job helps the business bring the right things.
 *
 * STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.
 * They include VAT as UK customers see them in cost guides, and are round
 * national figures for the business to check and change to its own before it
 * goes live, not a quote for any area (London is often higher).
 */

import type { SuggestedField, WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack } from './types'

const JOBS = [
  { key: 'tv', name: 'TV wall mounting', description: 'A TV hung on your wall bracket, level, with the cables tidied', ask: 'How many TVs to mount on a wall?', unit: 'TV', cost: 80 }, // src: HM-3
  { key: 'light', name: 'Light fitting swap', description: 'An old ceiling or wall light taken down and the new one put up on the same wiring', ask: 'How many light fittings to swap?', unit: 'fitting', cost: 65 }, // src: HM-4
  { key: 'door', name: 'Internal door hung or adjusted', description: 'An internal door hung, or planed and adjusted so it closes properly', ask: 'How many internal doors to hang or adjust?', unit: 'door', cost: 100 }, // src: HM-5
  { key: 'hang', name: 'Shelf, mirror or curtain pole put up', description: 'A shelf, mirror, picture or curtain pole put up level, with the right wall plugs', ask: 'How many shelves, mirrors or curtain poles to put up?', unit: 'item', cost: 45 }, // src: HM-3
  { key: 'assembly', name: 'Flat-pack furniture assembly', description: 'A piece of flat-pack furniture put together', ask: 'How many pieces of flat-pack furniture to assemble?', unit: 'piece', cost: 75 }, // src: HM-3
  { key: 'reseal', name: 'Bath or shower resealed', description: 'Old silicone removed and a new bead run around a bath or shower tray', ask: 'How many baths or showers to reseal?', unit: 'bath or shower', cost: 85 }, // src: HM-6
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

export const handymanPackUK: VerticalPack = {
  id: 'handyman-uk',
  name: 'Handyman (UK)',
  description: 'A handyman by the hour, and common odd jobs at a set price each.',
  icon: '🔧',
  rateCurrency: 'GBP',
  region: 'GB',
  services: [
    {
      name: 'Handyman by the Hour',
      description: 'A handyman for your list of odd jobs, booked by the hour.',
      draft: {
        scope: {
          included: ['A skilled handyman with standard tools', 'Small repairs, putting things up, assembly, resealing and adjustments', 'Tidying up when the work is done'],
          excluded: ['Materials and parts (charged at cost)', 'Work that needs a registered electrician or Gas Safe engineer, or building control sign-off', 'Roof work, and ladder work above the ground floor'],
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
          minimumCharge: 80, // src: HM-1 (two hours at the hourly rate)
          workSteps: [
            {
              id: 'hh_labor',
              name: 'Handyman labour',
              description: 'One handyman with tools',
              costType: 'per_hour',
              defaultCost: 40, // src: HM-1
              optional: false,
              unitLabel: 'hour',
              quantitySource: { type: 'form_field', fieldId: 'hh_hours' },
            },
          ],
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 650 }, // src: derived: about 2x a full day (8 hours) at the HM-1 rate
        },
        expectedSignals: [],
        suggestedFields: [
          {
            label: 'How many hours do you want to book?',
            fieldId: 'hh_hours',
            type: 'number',
            required: true,
            criticalForPricing: true,
            helpText: 'The minimum is 2 hours. A short list of odd jobs usually takes 2 to 4.',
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
      name: 'Odd Jobs',
      description: 'Common odd jobs at a set price each: mounting, putting up, assembly and swaps.',
      draft: {
        scope: {
          included: ['The jobs you list, done in one visit', 'Standard screws, wall plugs and silicone', 'Tidying up when the work is done'],
          excluded: ['The TV bracket, light fittings, doors and furniture themselves', 'New wiring or plumbing', 'Mounting on brick, stone or tile (quoted on site)'],
          assumptions: ['You supply the things to be mounted, put up or assembled', 'For a light fitting swap, the wiring is in working order and nothing new is added to the circuit'],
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
          minimumCharge: 60, // src: HM-2 (the usual minimum call-out)
          workSteps: jobSteps,
          addOns: [],
          siteVisit: { alwaysRecommend: false, confidenceBelowPct: 50, estimateAbove: 650 }, // src: derived: about 2x a full day (8 hours) at the HM-1 rate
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
