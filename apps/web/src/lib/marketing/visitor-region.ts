/**
 * T-220: which market's money and dates a visitor to the site is shown in the samples of the
 * assistant's section (the sample of what a business is sent, the time picker, the sample call).
 * The site is built once for everybody, so this is decided in the visitor's own browser, from
 * its time zone and then its language. Where neither settles it, the site's default stands.
 *
 * It decides how a SAMPLE is written, nothing else: no price, plan or page changes with it.
 * Pure and client-safe.
 */
import { DEFAULT_REGION, getRegion, regionForTimeZone, type RegionCode } from '@qolumns/shared'

export function visitorRegion(timeZone: string | null | undefined, languages: readonly string[] = []): RegionCode {
  const fromZone = regionForTimeZone(timeZone)
  if (fromZone) return fromZone
  const first = (languages[0] ?? '').toLowerCase()
  if (first === 'en-gb') return 'GB'
  return DEFAULT_REGION
}

/** How a sample is written for a region: its currency, its locale, and a time zone of its own for a sample's hours */
export function sampleFormat(region: RegionCode): { region: RegionCode; currency: string; locale: string; timeZone: string } {
  const def = getRegion(region)
  return { region: def.code, currency: def.currency, locale: def.locale, timeZone: region === 'GB' ? 'Europe/London' : 'America/New_York' }
}
