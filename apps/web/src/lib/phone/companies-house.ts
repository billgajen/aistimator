/**
 * T-231: "Find your company": the UK's official register of companies (Companies House), searched
 * by name (T-232: or by its number), so a limited company picks itself and its number and registered address are filled in.
 * Server only. The key (COMPANIES_HOUSE_API_KEY) is free, from developer.company-information.service.gov.uk;
 * without it the search is not offered and the details are typed.
 *
 * Only the words typed are sent. Results are kept for a few minutes (the same words asked twice cost
 * one request); the route limits how often one business may search.
 * In local checks only, COMPANIES_HOUSE_API_BASE_URL names a stand-in (ignored in a production build).
 */
import { companyNumberOf, ukPostcode } from '@qolumns/shared'

type Env = Record<string, string | undefined>

export interface CompanyMatch {
  name: string
  number: string
  /** "active", "dissolved"… as the register says */
  status: string
  address: { line1: string; line2: string; city: string; postcode: string }
  /** The registered address on one line, as shown under the name */
  addressText: string
}

export const companiesHouseKey = (env: Env = process.env): string | null => env.COMPANIES_HOUSE_API_KEY?.trim() || null

const base = (env: Env) => (env.COMPANIES_HOUSE_API_BASE_URL && env.NODE_ENV !== 'production' ? env.COMPANIES_HOUSE_API_BASE_URL.replace(/\/+$/, '') : 'https://api.company-information.service.gov.uk')

const text = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

/** Statuses of a company that can no longer register anything */
const GONE = new Set(['dissolved', 'converted-closed', 'closed', 'removed'])

/**
 * One search result as the screen uses it, or null for one that cannot be a business's own today
 * (dissolved or closed, or with no number). Pure.
 */
export function companyOfItem(item: unknown): CompanyMatch | null {
  if (!item || typeof item !== 'object') return null
  const i = item as Record<string, unknown>
  const number = text(i.company_number).toUpperCase()
  const name = text(i.title)
  const status = text(i.company_status).toLowerCase()
  if (!number || !name || GONE.has(status)) return null
  const a = (i.address && typeof i.address === 'object' ? i.address : {}) as Record<string, unknown>
  const premises = text(a.premises)
  const first = text(a.address_line_1)
  const second = text(a.address_line_2)
  // "12" + "High Street" is one line; "Unit 4" + "High Street" is two
  const numberOnly = /^\d+[a-z]?(-\d+[a-z]?)?$/i.test(premises)
  const line1 = premises && first ? (numberOnly ? `${premises} ${first}` : premises) : premises || first
  const line2 = premises && first && !numberOnly ? [first, second].filter(Boolean).join(', ') : second
  const city = text(a.locality) || text(a.region)
  const postcode = ukPostcode(a.postal_code) ?? text(a.postal_code)
  const addressText = text(i.address_snippet) || [line1, line2, city, postcode].filter(Boolean).join(', ')
  return { name, number, status: status || 'active', address: { line1, line2, city, postcode }, addressText }
}

/**
 * T-232: words that are a company number (6 to 8 digits, or two letters and six digits, spaces allowed), as
 * the register writes it (8 characters), else null. "1234" is not one: a short number may be part of a name.
 */
export function numberSearched(words: string): string | null {
  const squeezed = text(words).replace(/\s+/g, '').toUpperCase()
  if (!/^(\d{6,8}|[A-Z]{2}\d{6})$/.test(squeezed)) return null
  return companyNumberOf(squeezed)
}

/** The register's company profile as a search result (the profile names its fields differently) */
export function companyOfProfile(profile: unknown): CompanyMatch | null {
  if (!profile || typeof profile !== 'object') return null
  const p = profile as Record<string, unknown>
  return companyOfItem({ title: p.company_name, company_number: p.company_number, company_status: p.company_status, address: p.registered_office_address })
}

const CACHE_MS = 5 * 60_000
const cache = new Map<string, { at: number; matches: CompanyMatch[] }>()

export type CompanySearch = { ok: true; matches: CompanyMatch[] } | { ok: false; reason: 'off' | 'failed' }

/** Companies whose name fits the words typed (at most eight, open ones only) */
export async function searchCompanies(words: string, env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<CompanySearch> {
  const key = companiesHouseKey(env)
  if (!key) return { ok: false, reason: 'off' }
  const q = text(words).slice(0, 80)
  if (q.length < 2) return { ok: true, matches: [] }
  const id = q.toLowerCase()
  const kept = cache.get(id)
  if (kept && Date.now() - kept.at < CACHE_MS) return { ok: true, matches: kept.matches }
  const headers = { Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}`, Accept: 'application/json' }
  try {
    // T-232: a company number is looked up directly (the name search does not find one by its number)
    const number = numberSearched(q)
    if (number) {
      const found = await fetchImpl(`${base(env)}/company/${encodeURIComponent(number)}`, { headers, signal: AbortSignal.timeout(5000) })
      if (!found.ok && found.status !== 404) {
        console.error('[CompaniesHouse] lookup failed:', found.status)
        return { ok: false, reason: 'failed' }
      }
      const match = found.ok ? companyOfProfile(await found.json().catch(() => null)) : null
      const matches = match ? [match] : []
      if (cache.size > 300) cache.delete(cache.keys().next().value as string)
      cache.set(id, { at: Date.now(), matches })
      return { ok: true, matches }
    }
    const response = await fetchImpl(`${base(env)}/search/companies?${new URLSearchParams({ q, items_per_page: '10' })}`, {
      headers,
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) {
      console.error('[CompaniesHouse] search failed:', response.status)
      return { ok: false, reason: 'failed' }
    }
    const json = (await response.json().catch(() => ({}))) as { items?: unknown[] }
    const matches = (json.items ?? []).map(companyOfItem).filter((m): m is CompanyMatch => m !== null).slice(0, 8)
    if (cache.size > 300) cache.delete(cache.keys().next().value as string)
    cache.set(id, { at: Date.now(), matches })
    return { ok: true, matches }
  } catch (error) {
    console.error('[CompaniesHouse] search failed:', error instanceof Error ? error.name : 'unknown')
    return { ok: false, reason: 'failed' }
  }
}
