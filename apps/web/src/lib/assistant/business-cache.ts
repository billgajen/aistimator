/**
 * T-224 (B5): the business a call's tools are run for, kept for a few minutes between tool calls.
 *
 * Every tool call of a call read the same five things from the database again: the business, its
 * services, their pricing rules, their questions, and how the business has her set. Now:
 *
 *   - a tool that prices nothing (every tool but get_estimate and send_estimate) reads the
 *     business alone: no services, no rules, no questions. With or without a cache.
 *   - where Upstash is set up, what was read is kept there for `CALL_BUSINESS_TTL_SECONDS` and
 *     the next tool call of any of the business's calls is given it.
 *
 * WHAT IS KEPT is the business's own configuration and nothing else: what `loadVoiceBusiness`
 * returns and her four switches. NOTHING OF A CALLER is ever in it: not a name, a number, an
 * answer, a call. It is keyed by the business, and a value is used only when it names that
 * business.
 *
 * IT NEVER OUTLIVES A SAVE of a service or of her settings. Deleting the kept value is not enough
 * for that (a tool call that read the database just before a save could put the old value back
 * just after it), so each business has a number that a save adds one to (`clearCallBusiness`), a
 * kept value carries the number it was read under, and a value under any other number is not used.
 *
 * Upstash is optional. With none (a developer's machine, most checks), or when it is slow, fails
 * or holds something that is not what this file wrote, the database is read, as before. Nothing
 * here throws, and nothing here waits on Upstash longer than `CACHE_WAIT_MS`.
 *
 * Server only.
 */
import { Redis } from '@upstash/redis'
import type { AssistantSwitches } from '@qolumns/shared'
import { loadVoiceBusiness, type VoiceBusiness } from './business'
import { switchesOf, type AssistantSettingsRow } from './settings'
import type { ToolName } from './tool-names'

type Admin = Parameters<typeof loadVoiceBusiness>[0]

/** How long a kept business is used. Short: a save clears it at once, and this bounds anything a save does not reach. */
export const CALL_BUSINESS_TTL_SECONDS = 300
/** How long Upstash is given to answer before the database is read instead */
export const CACHE_WAIT_MS = 250
/** A business too large to be worth keeping (Upstash refuses a very large value) is read from the database each time */
export const CACHE_MAX_CHARS = 600_000
/** The save counter is kept much longer than any value kept under it */
const EPOCH_TTL_SECONDS = 7 * 86_400

/** The tools that price, or make a request from a price: the only ones that need the services, their rules and their questions */
export const PRICING_TOOLS: readonly ToolName[] = ['get_estimate', 'send_estimate']
export const needsServices = (tool: unknown): boolean => (PRICING_TOOLS as readonly unknown[]).includes(tool)

export interface CallBusiness {
  business: VoiceBusiness
  switches: AssistantSwitches
}

type SwitchRow = Pick<AssistantSettingsRow, 'prices_mode' | 'bookings' | 'questions' | 'advice'>

interface Kept {
  v: 1
  /** The business's save counter when this was read */
  epoch: number
  business: VoiceBusiness
  /** Her four switches as stored; null when the business has no settings row */
  settings: SwitchRow | null
}

/** The little of a key-value store this needs. Upstash in production; a plain map in a unit test. */
export interface BusinessCacheStore {
  /** Several values at once, null for each that is not there */
  getMany(keys: string[]): Promise<unknown[]>
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>
  /** Add one to a counter and keep it for `ttlSeconds` */
  bump(key: string, ttlSeconds: number): Promise<void>
  remove(keys: string[]): Promise<void>
}

const keys = (tenantId: string) => ({ epoch: `murph:business:v1:${tenantId}:saves`, full: `murph:business:v1:${tenantId}:full`, light: `murph:business:v1:${tenantId}:light` })

let cached: BusinessCacheStore | null | undefined

/** Upstash when it is set up, else null (the database is then read every time) */
export function businessCacheStore(env: Record<string, string | undefined> = process.env): BusinessCacheStore | null {
  if (cached !== undefined) return cached
  const url = env.UPSTASH_REDIS_REST_URL
  const token = env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) {
    cached = null
    return cached
  }
  // No retries: a cache that waits on a failing store would slow the tool call it is meant to speed up
  const redis = new Redis({ url, token, retry: { retries: 0 } })
  cached = {
    async getMany(names) {
      return (await redis.mget<unknown[]>(...names)) ?? names.map(() => null)
    },
    async set(key, value, ttlSeconds) {
      await redis.set(key, value, { ex: ttlSeconds })
    },
    async bump(key, ttlSeconds) {
      const pipeline = redis.pipeline()
      pipeline.incr(key)
      pipeline.expire(key, ttlSeconds)
      await pipeline.exec()
    },
    async remove(names) {
      if (names.length > 0) await redis.del(...names)
    },
  }
  return cached
}

/** Test hook: put a store in (undefined puts back the one the settings give) */
export function setBusinessCacheStoreForTesting(store: BusinessCacheStore | null | undefined): void {
  cached = store
}

const within = async <T,>(work: Promise<T>, ms: number): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)))])
  } catch {
    return undefined
  } finally {
    if (timer) clearTimeout(timer)
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const parsed = (value: unknown): unknown => {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

/** A kept value, only if it is one this file wrote, for this business, under the business's present save counter. Pure. */
export function readKept(raw: unknown, tenantId: string, epoch: number): CallBusiness | null {
  const kept = parsed(raw)
  if (!isRecord(kept) || kept.v !== 1 || kept.epoch !== epoch) return null
  const business = kept.business
  if (!isRecord(business) || business.id !== tenantId || !Array.isArray(business.services) || typeof business.name !== 'string' || typeof business.timeZone !== 'string' || typeof business.locale !== 'string') return null
  if (kept.settings !== null && !isRecord(kept.settings)) return null
  return { business: business as unknown as VoiceBusiness, switches: switchesOf(kept.settings as SwitchRow | null) }
}

const epochOf = (raw: unknown): number => {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : 0
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

async function fromDatabase(db: Admin, tenantId: string, services: boolean): Promise<{ business: VoiceBusiness; settings: SwitchRow | null } | null> {
  const [business, settings] = await Promise.all([loadVoiceBusiness(db, tenantId, { services }), db.from('assistant_settings').select('prices_mode, bookings, questions, advice').eq('tenant_id', tenantId).maybeSingle()])
  return business ? { business, settings: (settings.data as SwitchRow | null) ?? null } : null
}

/**
 * The business one tool call is run for, and her switches. `tool` decides how much is read: a tool
 * that prices needs the services; any other is given the business with no services at all.
 * Null: there is no such business.
 */
export async function businessForTool(
  db: Admin,
  tenantId: string,
  tool: unknown,
  { store = businessCacheStore(), load = fromDatabase }: { store?: BusinessCacheStore | null; load?: typeof fromDatabase } = {}
): Promise<CallBusiness | null> {
  const full = needsServices(tool)
  const key = keys(tenantId)
  let epoch: number | null = null
  if (store) {
    const got = await within(store.getMany([key.epoch, key.full, key.light]), CACHE_WAIT_MS)
    if (Array.isArray(got)) {
      epoch = epochOf(got[0])
      // the full one serves every tool; the light one only a tool that prices nothing
      const kept = readKept(got[1], tenantId, epoch) ?? (full ? null : readKept(got[2], tenantId, epoch))
      if (kept) return kept
    }
  }
  const read = await load(db, tenantId, full)
  if (!read) return null
  // kept only when the store answered just now (so the counter is known), and never awaited past its limit
  if (store && epoch !== null) {
    const value: Kept = { v: 1, epoch, business: read.business, settings: read.settings }
    const text = JSON.stringify(value)
    if (text.length <= CACHE_MAX_CHARS) await within(store.set(full ? key.full : key.light, text, CALL_BUSINESS_TTL_SECONDS), CACHE_WAIT_MS)
  }
  return { business: read.business, switches: switchesOf(read.settings) }
}

/**
 * A service or her settings were saved: nothing kept for this business is used again. Never throws,
 * and never waits on the store longer than its limit (a save is never held up by it).
 */
export async function clearCallBusiness(tenantId: string, { store = businessCacheStore() }: { store?: BusinessCacheStore | null } = {}): Promise<void> {
  if (!store || !tenantId) return
  const key = keys(tenantId)
  // the counter is what makes a value read before the save unusable, even one written after it; removing what is
  // kept only tidies up. Both at once, so a save waits for one answer from the store, not two.
  await Promise.all([within(store.bump(key.epoch, EPOCH_TTL_SECONDS), CACHE_WAIT_MS * 2), within(store.remove([key.full, key.light]), CACHE_WAIT_MS)])
}
