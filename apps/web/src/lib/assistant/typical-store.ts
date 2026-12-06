/**
 * T-224 (B1): a service's typical price, kept on the service, so a call no longer works it out as
 * it starts.
 *
 * Until now every call start asked the pricing worker's `/preview` up to 40 times for each service
 * (typical.ts), every time. The answer only changes when something it is worked out from changes,
 * so it is now kept on the service's own row (`services.typical_price_json`, migration 63)
 * TOGETHER WITH A FINGERPRINT of everything it was worked out from:
 *
 *   the service's row, exactly as the pricing worker is sent it (its price lines, its typical
 *     job, its measurements, whether it is taxed, its name…);
 *   its pricing rules, exactly as sent;
 *   its questions, exactly as sent (the shared form's and its own: the smallest answers, the
 *     choices tried and the words of "for a job of …" all come from them);
 *   the business's own settings a price depends on: currency, region, units, tax on or off, the
 *     tax's name and rate (the columns the worker reads for a preview);
 *   which build of the web app worked it out (a new deployment works each one out once more, so
 *     a change to the pricing engine's own code is never hidden by a stored number);
 *   and `TYPICAL_STORE_VERSION` below.
 *
 * AT CALL START (`typicalPricesFor`): a stored price whose fingerprint is today's is used as it
 * is: no `/preview`. A service with none, or with one made from anything that has since changed,
 * is worked out exactly as before (the same function, the same four seconds) and then kept. So
 * the caller hears the same number as before in every case; the one remaining case of `/preview`
 * at call start is the first call after a change that no save told us of.
 *
 * WHEN A SERVICE IS SAVED (`refreshTypicalPrices`, called by after-save.ts once the response has
 * gone): worked out and kept, so the next call finds it. A save never waits for it and never fails
 * because of it: if it does not finish, the stored price is simply out of date and the next call
 * works it out as before.
 *
 * ONCE, FOR SERVICES THAT ARE ALREADY THERE (`fillTypicalPrices`, run by the daily job): the
 * services of businesses that have set her up, whose stored price is missing or out of date.
 * Safe to run again and again: a price that is up to date is not touched.
 *
 * "Could not be worked out just now" (the worker did not answer) is NEVER kept: it is tried again.
 * A stored price is only ever read through `readStored`, which holds it to its shape and its
 * fingerprint: anything else is as if nothing were stored.
 *
 * Server only (it reads the deployment's own name). Nothing about any trade.
 */
import { createHash } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { assistantOpen } from '@/lib/assistant-open'
import { previewPriceNow } from '@/lib/pricing-preview'
import { TYPICAL_STORED_COLUMN, loadVoiceBusiness, type VoiceBusiness, type VoiceService } from './business'
import { priceOut, servicePriced, typicalPrices, type ToolDeps, type TypicalGiven, type TypicalMissing } from './tools'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

/** Add one to work every stored typical price out again (a change to how one is worked out, or to what is kept) */
export const TYPICAL_STORE_VERSION = 1

/** As many services as a call is given typical prices for (tools.ts `typicalPrices`) */
export const TYPICAL_SERVICES = 12

/** What is kept for one service: a price, or the lasting reason there is none. Never "unavailable". */
export type StoredTypical = { ok: true; currency: string; total: number; basis: string; lines: number[] } | { ok: false; why: 'needs_photos' | 'no_price' | 'per_unit' }

export interface StoredTypicalDoc {
  v: 1
  /** The fingerprint of everything `result` was worked out from */
  fp: string
  /** When it was worked out */
  at: string
  result: StoredTypical
}

/** JSON with every object's keys in order, so the same content always makes the same text */
export function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)
  return `{${entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`
}

/** Which build of the web app this is; empty on a developer's machine. A name of the host's, never a secret. */
export const buildOf = (env: Record<string, string | undefined> = process.env): string => env.VERCEL_DEPLOYMENT_ID || env.VERCEL_GIT_COMMIT_SHA || ''

/**
 * The fingerprint of everything one service's typical price is worked out from. Pure but for
 * `build`. Two services, or one service before and after ANY change to what the worker is sent or
 * to the business's tax, currency, region or units, never share one.
 */
export function typicalFingerprint(b: Pick<VoiceBusiness, 'id' | 'currency' | 'locale' | 'region' | 'pricedWith'>, service: Pick<VoiceService, 'row' | 'rules' | 'fields'>, build: string = buildOf()): string {
  const { [TYPICAL_STORED_COLUMN]: _stored, ...row } = service.row
  void _stored
  const from = { v: TYPICAL_STORE_VERSION, build, business: { id: b.id, currency: b.currency, locale: b.locale, region: b.region, pricedWith: b.pricedWith ?? null }, service: row, rules: service.rules ?? null, fields: service.fields }
  return createHash('sha256').update(stableJson(from)).digest('hex')
}

const LASTING = ['needs_photos', 'no_price', 'per_unit'] as const
const amount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** A stored typical price, read: null unless it is exactly what this file writes AND its fingerprint is `fp`. Pure. */
export function readStored(raw: unknown, fp: string): StoredTypical | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const doc = raw as Partial<StoredTypicalDoc>
  if (doc.v !== 1 || typeof doc.fp !== 'string' || doc.fp !== fp) return null
  const result = doc.result as Record<string, unknown> | null | undefined
  if (typeof result !== 'object' || result === null) return null
  if (result.ok === false) return (LASTING as readonly unknown[]).includes(result.why) ? { ok: false, why: result.why as (typeof LASTING)[number] } : null
  if (result.ok !== true || typeof result.currency !== 'string' || !result.currency || !amount(result.total) || !(result.total > 0) || typeof result.basis !== 'string' || !result.basis) return null
  if (!Array.isArray(result.lines) || !result.lines.every(amount)) return null
  return { ok: true, currency: result.currency, total: result.total, basis: result.basis, lines: [...(result.lines as number[])] }
}

/** What is kept for one service's worked-out typical price; null for one that must not be kept ("unavailable") */
export function toStore(fp: string, worked: { given?: TypicalGiven; missing?: TypicalMissing }, now: Date = new Date()): StoredTypicalDoc | null {
  if (worked.given) return { v: 1, fp, at: now.toISOString(), result: { ok: true, currency: worked.given.currency, total: worked.given.total, basis: worked.given.basis, lines: [...worked.given.lines] } }
  if (worked.missing && worked.missing.why !== 'unavailable') return { v: 1, fp, at: now.toISOString(), result: { ok: false, why: worked.missing.why } }
  return null
}

/** A stored price as the call is given it: the same shape, and the same words to say, as one just worked out */
const givenFrom = (b: Pick<VoiceBusiness, 'locale'>, service: Pick<VoiceService, 'id' | 'name'>, stored: Extract<StoredTypical, { ok: true }>): TypicalGiven => ({
  serviceId: service.id,
  service: service.name,
  currency: stored.currency,
  total: stored.total,
  say: priceOut(stored.total, stored.currency, b.locale).say,
  basis: stored.basis,
  lines: stored.lines,
})

export type KeepTypical = (serviceId: string, doc: StoredTypicalDoc) => Promise<void>

/** Keep one service's typical price on its row. Never throws: a price that is not kept is worked out again next time. */
export const keepOnService =
  (db: Db, tenantId: string): KeepTypical =>
  async (serviceId, doc) => {
    try {
      const { error } = await db.from('services').update({ [TYPICAL_STORED_COLUMN]: doc }).eq('id', serviceId).eq('tenant_id', tenantId)
      if (error) console.error('[Assistant] a typical price could not be kept:', error.code ?? 'unknown')
    } catch (error) {
      console.error('[Assistant] a typical price could not be kept:', error instanceof Error ? error.name : 'unknown error')
    }
  }

export interface TypicalForCall {
  given: TypicalGiven[]
  missing: TypicalMissing[]
  /** The services whose price had to be worked out now (nothing stored, or stored from something since changed) */
  worked: string[]
}

/**
 * Every service's typical price for a call: the stored one where its fingerprint is today's, and
 * for the rest exactly what `typicalPrices` gives (the same path, the same wait), which is then
 * kept. `keep` absent: nothing is kept (the platform's test page reads and writes nothing more
 * than it did).
 */
export async function typicalPricesFor(
  b: VoiceBusiness,
  deps: Pick<ToolDeps, 'price'>,
  { most = TYPICAL_SERVICES, withinMs = 4_000, keep, build = buildOf(), now = new Date() }: { most?: number; withinMs?: number; keep?: KeepTypical; build?: string; now?: Date } = {}
): Promise<TypicalForCall> {
  const services = b.services.slice(0, most)
  const prints = new Map(services.map((service) => [service.id, typicalFingerprint(b, service, build)]))
  const stored = new Map(services.map((service) => [service.id, readStored(service.typicalStored, prints.get(service.id)!)]))
  const toWork = services.filter((service) => !stored.get(service.id))
  // exactly as before, for those alone
  const worked = toWork.length > 0 ? await typicalPrices({ ...b, services: toWork }, deps, { most, withinMs }) : { given: [], missing: [] }

  const given: TypicalGiven[] = []
  const missing: TypicalMissing[] = []
  const keeping: Array<Promise<void>> = []
  for (const service of services) {
    const kept = stored.get(service.id)
    if (kept) {
      // T-234: a service with no working price is never given a typical price, whatever was stored for it before
      if (kept.ok && servicePriced(service)) given.push(givenFrom(b, service, kept))
      else missing.push({ serviceId: service.id, why: kept.ok ? 'no_price' : kept.why })
      continue
    }
    const one = { given: worked.given.find((g) => g.serviceId === service.id), missing: worked.missing.find((m) => m.serviceId === service.id) }
    if (one.given) given.push(one.given)
    else missing.push(one.missing ?? { serviceId: service.id, why: 'unavailable' })
    const doc = keep ? toStore(prints.get(service.id)!, one, now) : null
    if (doc && keep) keeping.push(keep(service.id, doc))
  }
  // one small write a service, together: the call waits for them only when something had to be worked out
  await Promise.all(keeping)
  return { given, missing, worked: toWork.map((service) => service.id) }
}

/**
 * Work out and keep the typical price of a business's services whose stored one is missing or out
 * of date (all of them, or the one named). Reads the business fresh. Never throws.
 */
export async function refreshTypicalPrices(db: Db, tenantId: string, { serviceId, withinMs = 20_000, price = previewPriceNow, build = buildOf() }: { serviceId?: string; withinMs?: number; price?: ToolDeps['price']; build?: string } = {}): Promise<{ worked: number; kept: number }> {
  try {
    const business = await loadVoiceBusiness(db as never, tenantId)
    if (!business) return { worked: 0, kept: 0 }
    const mine = business.services.slice(0, TYPICAL_SERVICES).filter((service) => !serviceId || service.id === serviceId)
    let kept = 0
    const counted: KeepTypical = async (id, doc) => {
      await keepOnService(db, tenantId)(id, doc)
      kept++
    }
    const done = await typicalPricesFor({ ...business, services: mine }, { price }, { withinMs, keep: counted, build })
    return { worked: done.worked.length, kept }
  } catch (error) {
    console.error('[Assistant] typical prices could not be refreshed:', error instanceof Error ? error.name : 'unknown error')
    return { worked: 0, kept: 0 }
  }
}

export interface FillResult {
  /** Businesses looked at */
  businesses: number
  /** Services whose typical price was worked out, and how many of those were kept */
  worked: number
  kept: number
  /** True when the run stopped at its limit or its time with businesses still to look at: the next run carries on */
  more: boolean
}

/**
 * T-224 (B1): fill the stored typical price of services that are ALREADY THERE. For the daily job.
 *
 * It looks only at businesses that have set her up (a row in assistant_settings) and that she is
 * open for, and at each one's services a call would be given a price for. A price that is up to
 * date is not touched, so running it again does nothing more; `limit` is the most services worked
 * out in one run and `budgetMs` the most time, and the next run carries on from a different
 * business each day (so one business that can never be priced does not hold the others back).
 * Never throws.
 */
export async function fillTypicalPrices(db: Db, { limit = 40, budgetMs = 20_000, now = new Date(), price = previewPriceNow, open = assistantOpen, build = buildOf() }: { limit?: number; budgetMs?: number; now?: Date; price?: ToolDeps['price']; open?: (tenantId: string) => boolean; build?: string } = {}): Promise<FillResult> {
  const out: FillResult = { businesses: 0, worked: 0, kept: 0, more: false }
  const started = Date.now()
  try {
    const { data, error } = await db.from('assistant_settings').select('tenant_id').order('tenant_id', { ascending: true }).limit(5000)
    if (error) throw new Error(error.message)
    const all = ((data ?? []) as Array<{ tenant_id: string }>).map((row) => row.tenant_id).filter((id) => open(id))
    if (all.length === 0) return out
    // a different business first each day
    const first = Math.floor(now.getTime() / 86_400_000) % all.length
    const tenants = [...all.slice(first), ...all.slice(0, first)]
    for (const tenantId of tenants) {
      if (out.worked >= limit || Date.now() - started >= budgetMs) {
        out.more = true
        break
      }
      out.businesses++
      const left = Math.max(1_000, budgetMs - (Date.now() - started))
      const done = await refreshTypicalPrices(db, tenantId, { withinMs: left, price, build })
      out.worked += done.worked
      out.kept += done.kept
    }
  } catch (error) {
    console.error('[Assistant] typical prices could not be filled:', error instanceof Error ? error.name : 'unknown error')
  }
  return out
}
