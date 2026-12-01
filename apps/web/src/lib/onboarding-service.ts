/**
 * Setup's draft services (T-106/T-113) and the exact payload that creates
 * them. T-150: shared by the setup flow and its live check, so "edit a price
 * in setup → the next quote charges it" is tested on the same code path.
 */
import type { AddonConfig, MultiplierConfig, PricingSource, ServiceDraftConfig } from '@qolumns/shared'
import { hasWorkingPrice } from '@qolumns/shared'

export interface DraftService {
  name: string
  description: string
  draft: ServiceDraftConfig
  addons: AddonConfig[]
  multipliers: MultiplierConfig[]
  selected: boolean
  /** T-204: the trade template it came from, by name (setup's list groups by it; never saved) */
  trade?: string
  /** T-222: what the business told us about this service's prices (its own words, the website), saved with the service */
  told?: PricingSource
  /** T-222: the business ticked "This is one flat price for every job" */
  flatPriceConfirmed?: boolean
}

interface PackLike {
  name: string
  services: ReadonlyArray<{ name: string; description: string; draft: ServiceDraftConfig; addons?: AddonConfig[]; multipliers?: MultiplierConfig[] }>
}

/**
 * T-204: the services setup offers for the trades picked: each trade's own,
 * in the order the trades were picked, all ticked. A service two trades both
 * carry (the same name) is offered once, under the first.
 */
export function packServices(packs: readonly PackLike[]): DraftService[] {
  const offered: DraftService[] = []
  for (const pack of packs) {
    for (const svc of pack.services) {
      if (offered.some((o) => o.name.trim().toLowerCase() === svc.name.trim().toLowerCase())) continue
      offered.push({
        name: svc.name,
        description: svc.description,
        draft: svc.draft,
        addons: svc.addons || [],
        multipliers: svc.multipliers || [],
        selected: true,
        trade: pack.name,
      })
    }
  }
  return offered
}

/**
 * T-222: a draft with no working price (the one shared rule, packages/shared/src/working-price.ts).
 * It was "no price lines and no base fee", so a draft holding only a base fee or a minimum counted
 * as priced, and was created live with every quote at that figure.
 */
export function isUnpriced(svc: Pick<DraftService, 'draft' | 'flatPriceConfirmed'>): boolean {
  return !hasWorkingPrice({ baseFee: svc.draft.pricing.baseFee, minimumCharge: svc.draft.pricing.minimumCharge, workSteps: svc.draft.pricing.workSteps, flatPriceConfirmed: svc.flatPriceConfirmed === true })
}

/** The POST /api/services body — the same pricing config the service editor writes (AD-001) */
export function servicePayload(svc: Omit<DraftService, 'selected'>, createKey?: string) {
  return {
    // T-222: the same request again returns the service already made; and the business's own words are kept with it
    ...(createKey && { createKey }),
    ...(svc.told && { pricingSource: svc.told }),
    name: svc.name,
    description: svc.description,
    scopeIncludes: svc.draft.scope.included,
    scopeExcludes: svc.draft.scope.excluded,
    defaultAssumptions: svc.draft.scope.assumptions,
    mediaConfig: {
      minPhotos: svc.draft.media.minPhotos,
      maxPhotos: svc.draft.media.maxPhotos,
      photoGuidance: svc.draft.media.photoGuidance,
      // Guided-capture slots (T-107) — without this line pack/AI-draft angles were silently dropped
      requiredAngles: svc.draft.media.requiredAngles,
    },
    workSteps: svc.draft.pricing.workSteps,
    expectedSignals: svc.draft.expectedSignals,
    pricingRules: {
      baseFee: svc.draft.pricing.baseFee,
      minimumCharge: svc.draft.pricing.minimumCharge,
      addons: svc.addons,
      multipliers: svc.multipliers,
      workSteps: svc.draft.pricing.workSteps,
      ...(svc.flatPriceConfirmed === true && { flatPriceConfirmed: true }),
    },
    draftConfig: svc.draft,
  }
}

/**
 * Apply a plain-English compile (T-104). As in the service editor, an empty
 * add-on or adjustment list from the compiler never clears the existing one.
 */
export function applyCompile<T extends Omit<DraftService, 'selected'>>(
  svc: T,
  result: { updatedConfig: ServiceDraftConfig; addons: AddonConfig[]; multipliers: MultiplierConfig[]; flatPriceConfirmed?: boolean },
  told?: PricingSource
): T {
  return {
    ...svc,
    // T-222: the words these prices were made from, and the business's own "this is a flat price"
    ...(told && { told }),
    ...(result.flatPriceConfirmed !== undefined && { flatPriceConfirmed: result.flatPriceConfirmed === true }),
    draft: result.updatedConfig,
    addons: result.addons.length > 0 ? result.addons : svc.addons,
    multipliers: result.multipliers.length > 0 ? result.multipliers : svc.multipliers,
  }
}
