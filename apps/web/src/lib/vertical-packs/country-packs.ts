/**
 * T-226 (Part A, item 5): a template for a business in a country it was not written for.
 *
 * The US templates' prices are US dollar prices for the US market. A business in the Netherlands,
 * Canada or India gets the same template (its services, questions, price lines and extras) with
 * every amount left blank, so it sets its own prices; never a dollar number shown in euros.
 *
 * "Blank" is the T-222 state "Not priced": every money amount is 0, so `hasWorkingPrice` is false,
 * the service is saved switched off and labelled "Not priced", and the worker never sends a price
 * for it (working-price.ts). A blank price can never be quoted as 0.
 *
 * What is a money amount: a price line's amount (fixed, per unit, per hour, credit) and its range,
 * the base fee, the minimum charge, every extra's price, and the site-visit threshold. A percentage
 * line and an adjustment (a multiplier) are not money and are kept: they mean the same in any
 * currency.
 *
 * Pure. No trade, service, unit or price is known here.
 */
import type { WorkStepConfig } from '@qolumns/shared'
import type { VerticalPack, VerticalPackService } from './types'

const sameCode = (a: string | null | undefined, b: string): boolean => (a ?? '').trim().toUpperCase() === b.toUpperCase()

/** A price line with its amount left blank (a percentage is not money and is kept) */
function blankStep(step: WorkStepConfig): WorkStepConfig {
  if (step.costType === 'percent') return step
  const rest = { ...step }
  delete rest.costBand
  return { ...rest, defaultCost: 0 }
}

function blankService(svc: VerticalPackService): VerticalPackService {
  const { pricing } = svc.draft
  return {
    ...svc,
    draft: {
      ...svc.draft,
      pricing: {
        ...pricing,
        baseFee: 0,
        minimumCharge: 0,
        workSteps: pricing.workSteps.map(blankStep),
        addOns: pricing.addOns.map((addOn) => ({ ...addOn, price: 0 })),
        siteVisit: { ...pricing.siteVisit, estimateAbove: 0 },
      },
    },
    ...(svc.addons && { addons: svc.addons.map((addon) => ({ ...addon, price: 0 })) }),
  }
}

/** True when this pack's prices were written for this country (US pack, US business; UK pack, UK business) */
export function pricedForCountry(pack: Pick<VerticalPack, 'region'>, country: string | null | undefined): boolean {
  return !country || sameCode(country, pack.region)
}

/**
 * The pack as a business in `country` should get it: unchanged (the same object) when the pack was
 * written for that country or no country is known; otherwise the same structure with every price
 * blank, in the business's own currency, without the "(US)" in its name.
 */
export function packForCountry(pack: VerticalPack, country: string | null | undefined, currency?: string | null): VerticalPack {
  if (pricedForCountry(pack, country)) return pack
  return {
    ...pack,
    name: pack.name.replace(new RegExp(`\\s*\\(${pack.region}\\)\\s*$`), ''),
    rateCurrency: (currency ?? '').trim().toUpperCase(),
    services: pack.services.map(blankService),
  }
}

/** True when every price in the pack is blank (what `packForCountry` makes for another country) */
export function hasNoPrices(pack: VerticalPack): boolean {
  return pack.services.every((svc) => {
    const { pricing } = svc.draft
    const money = [
      pricing.baseFee,
      pricing.minimumCharge,
      ...pricing.workSteps.filter((s) => s.costType !== 'percent').flatMap((s) => [s.defaultCost, s.costBand?.low ?? 0, s.costBand?.high ?? 0]),
      ...pricing.addOns.map((a) => a.price),
      ...(svc.addons ?? []).map((a) => a.price),
    ]
    return money.every((n) => n === 0)
  })
}

/** What setup shows above a template whose prices are blank (the lead's screen reads it from here) */
export const SET_YOUR_PRICES_TITLE = 'Set your prices'
export const SET_YOUR_PRICES_EXPLAINED =
  'This template has no prices for your country. Enter what you charge on each line. A service you leave without prices is saved as "Not priced": customers will not see it, and no price is sent for it, until you set its prices.'
