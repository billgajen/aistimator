/**
 * Vertical pack registry (T-113).
 *
 * Packs register here and become available in the onboarding interview's
 * "Start from a template" path. Adding a vertical = adding a data file and
 * one line here — no engine changes.
 */

import type { RegionCode } from '@qolumns/shared'
import type { VerticalPack } from './types'
import { packForCountry } from './country-packs'
import { paintingPack } from './painting'
import { paintingPackUS } from './painting-us'
import { hvacPackUS } from './hvac-us'
import { waterHeaterPackUS } from './water-heater-us'
import { electricalPackUS } from './electrical-us'
import { plumbingPackUS } from './plumbing-us'
import { garageDoorsPackUS } from './garage-doors-us'
import { fencingPackUS } from './fencing-us'
import { junkRemovalPackUS } from './junk-removal-us'
import { pressureWashingPackUS } from './pressure-washing-us'
import { cleaningPackUS } from './cleaning-us'
import { movingPackUS } from './moving-us'
import { pestControlPackUS } from './pest-control-us'
import { roofingPackUS } from './roofing-us'
import { handymanPackUS } from './handyman-us'
import { landscapingPackUS } from './landscaping-us'
import { treeCarePackUS } from './tree-care-us'
// T-226 (Part D): the UK versions, behind the switch below
import { waterHeaterPackUK } from './water-heater-uk'
import { hvacPackUK } from './hvac-uk'
import { electricalPackUK } from './electrical-uk'
import { plumbingPackUK } from './plumbing-uk'
import { garageDoorsPackUK } from './garage-doors-uk'
import { fencingPackUK } from './fencing-uk'
import { junkRemovalPackUK } from './junk-removal-uk'
import { pressureWashingPackUK } from './pressure-washing-uk'
import { cleaningPackUK } from './cleaning-uk'
import { movingPackUK } from './moving-uk'
import { pestControlPackUK } from './pest-control-uk'
import { roofingPackUK } from './roofing-uk'
import { handymanPackUK } from './handyman-uk'
import { landscapingPackUK } from './landscaping-uk'
import { treeCarePackUK } from './tree-care-uk'

export type { VerticalPack, VerticalPackService } from './types'
export { packForCountry, pricedForCountry, hasNoPrices, SET_YOUR_PRICES_TITLE, SET_YOUR_PRICES_EXPLAINED } from './country-packs'

/**
 * All available packs, in the ONE order every list follows (T-195): setup, "Add from a template", home's
 * step 1, the footer and the "Who it's for" page all read it from here. A business in another region
 * still sees its own region's packs first (`listPacks(region)`).
 */
const PACKS: VerticalPack[] = [
  waterHeaterPackUS,
  hvacPackUS,
  electricalPackUS,
  plumbingPackUS,
  garageDoorsPackUS,
  paintingPackUS,
  fencingPackUS,
  junkRemovalPackUS,
  pressureWashingPackUS,
  // T-224: seven more US trades, in the ticket's order (their UK versions are T-226)
  cleaningPackUS,
  movingPackUS,
  pestControlPackUS,
  roofingPackUS,
  handymanPackUS,
  landscapingPackUS,
  treeCarePackUS,
  paintingPack,
]

/**
 * T-226 (Part D): the UK version of every US template, in the same order (the UK painting pack,
 * `paintingPack`, is painting's UK version and was already there). Shown only while the switch is on.
 */
const UK_PACKS: VerticalPack[] = [
  waterHeaterPackUK,
  hvacPackUK,
  electricalPackUK,
  plumbingPackUK,
  garageDoorsPackUK,
  paintingPack,
  fencingPackUK,
  junkRemovalPackUK,
  pressureWashingPackUK,
  cleaningPackUK,
  movingPackUK,
  pestControlPackUK,
  roofingPackUK,
  handymanPackUK,
  landscapingPackUK,
  treeCarePackUK,
]

/**
 * T-226 (Part D): the one switch for the UK templates, read here and nowhere else. Off until the owner
 * has reviewed their prices: `NEXT_PUBLIC_UK_TEMPLATES=on`. Off, every list is exactly what it was
 * (a UK business sees the UK painting pack). NEXT_PUBLIC_ because setup's screen, a client component,
 * lists the packs: Next writes the value into the build, so changing it needs a redeploy.
 */
export function ukTemplatesOn(): boolean {
  return process.env.NEXT_PUBLIC_UK_TEMPLATES === 'on'
}

/** Every pack there is, with the UK templates while the switch is on: the US ones, then the UK ones */
function allPacks(): VerticalPack[] {
  if (!ukTemplatesOn()) return PACKS
  return [...PACKS.filter((p) => p.region !== 'GB'), ...UK_PACKS]
}

/**
 * All packs; when a region is given, that region's packs come first so a US
 * business sees the US variant at the top (other regions stay available).
 */
export function listPacks(region?: RegionCode): VerticalPack[] {
  const packs = allPacks()
  if (!region) return packs
  return [...packs.filter((p) => p.region === region), ...packs.filter((p) => p.region !== region)]
}

export function getPack(id: string): VerticalPack | undefined {
  return allPacks().find((p) => p.id === id)
}

/**
 * T-226 (Part A, item 5): the templates setup and "Add from a template" offer a business, by its
 * market (`region`) and its country. A US business in the US and a UK business get exactly their
 * market's packs, as `listPacks(region).filter(region)` always gave them. A business anywhere else
 * (market 'US') gets the US packs' structure with every price blank (`packForCountry`).
 */
export function packsForBusiness(region: RegionCode, country?: string | null, currency?: string | null): VerticalPack[] {
  return listPacks(region)
    .filter((p) => p.region === region)
    .map((p) => packForCountry(p, country, currency))
}

/** One of `packsForBusiness`, by id (setup's "apply these templates"); undefined for an id it does not offer */
export function packForBusiness(id: string, region: RegionCode, country?: string | null, currency?: string | null): VerticalPack | undefined {
  return packsForBusiness(region, country, currency).find((p) => p.id === id)
}
