/**
 * T-211: where strikes, blocks and call counts are kept. Server only.
 *
 * T-221: they are ALWAYS kept somewhere. Until now the store was Upstash or nothing: with Upstash
 * not set up, or the rate limits' switch off, the guard let every call through and counted
 * nothing, so a visitor who had been struck or blocked was never stopped and the day's call limits
 * did not exist. Now:
 *   Upstash set up        Upstash, and when it fails or is slow, our own database (abuse-db-store.ts)
 *   Upstash not set up    our own database
 * The rate limits' one switch (RATE_LIMITS_OFF) no longer reaches here: it turns the rate limits
 * off, not the protection of a call that costs money from its first second.
 *
 * T-225 (D7): and when the database cannot be asked either, they are kept in this server
 * instance's own memory instead of not at all (`guardWithMemory` below). Before this, with both
 * out, a strike was not recorded and the day's call limits were not counted, so the guard let
 * every call through for as long as the outage lasted. Memory is per instance and is lost at a
 * restart: it is the floor under an outage, nothing more. The guard's own time limit is unchanged
 * (a call never waits longer for it than it did).
 */
import { Redis } from '@upstash/redis'
import { dbGuardStore, guardWithFallback } from '@/lib/abuse-db-store'
import { rateLimitsSwitchedOff } from '@/lib/rate-limit-config'
import { TtlMap } from '@/lib/rate-limit-memory'
import type { GuardStore } from './guard'

/** How long Upstash has to answer one question before the database is asked instead */
export const GUARD_FIRST_STORE_MS = 250

/**
 * T-225: how long Upstash and the database have together before this instance's memory answers.
 * Under the guard's own limit for a whole question (guard-config.ts, 600 ms), so memory can still
 * answer inside it; Upstash's quarter second comes out of this.
 */
export const GUARD_ALL_STORES_MS = 550
/** The most keys an instance keeps in memory (strike records, struck calls, the day's call counts) */
export const GUARD_MEMORY_MAX_ENTRIES = 5000

/** T-225: strikes, blocks and call counts in this instance's own memory. Each key runs out as it would in a store. */
export function memoryGuardStore(clock: () => number = Date.now, maxEntries: number = GUARD_MEMORY_MAX_ENTRIES): GuardStore {
  const kept = new TtlMap<string>(maxEntries)
  return {
    async get(key) {
      return kept.get(key, clock()) ?? null
    },
    async set(key, value, ttlSeconds) {
      kept.set(key, value, ttlSeconds, clock())
    },
    async increment(key, ttlSeconds) {
      const count = (Number(kept.get(key, clock()) ?? 0) || 0) + 1
      kept.set(key, String(count), ttlSeconds, clock())
      return count
    },
    async remove(keys) {
      for (const key of keys) kept.drop(key)
    },
  }
}

/**
 * T-225: the stores we have, with this instance's memory under them. A question the stores cannot
 * answer (an error, or no answer in `timeoutMs`) is answered from memory, and for the next minute
 * memory is asked directly: a guard has little time, and waiting on stores that are down at each
 * step would use it up. Once the stores answer again theirs is the word: what they hold for a key
 * wins (a block made before the outage is seen again), and what memory kept during the outage is
 * read only for a key the stores hold nothing for, until a later write to the stores replaces it.
 */
export function guardWithMemory(stores: GuardStore, memory: GuardStore, timeoutMs: number, onFallback: () => void = () => undefined, restMs = 60_000, clock: () => number = Date.now): GuardStore {
  let restUntil = 0
  const within = <T,>(work: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the stores did not answer in time')), timeoutMs)
      work.then(
        (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        (error) => {
          clearTimeout(timer)
          reject(error)
        }
      )
    })
  const either = async <T,>(fromStores: () => Promise<T>, fromMemory: () => Promise<T>): Promise<T> => {
    if (clock() < restUntil) return fromMemory()
    try {
      return await within(fromStores())
    } catch {
      restUntil = clock() + restMs
      onFallback()
      return fromMemory()
    }
  }
  return {
    get: (key) => either(async () => (await stores.get(key)) ?? (await memory.get(key)), () => memory.get(key)),
    set: (key, value, ttl) =>
      either(
        async () => {
          await stores.set(key, value, ttl)
          await memory.remove([key])
        },
        () => memory.set(key, value, ttl)
      ),
    increment: (key, ttl) => either(() => stores.increment(key, ttl), () => memory.increment(key, ttl)),
    remove: async (keys) => {
      await memory.remove(keys)
      await either(() => stores.remove(keys), async () => undefined)
    },
  }
}

let cached: GuardStore | undefined

function upstashStore(url: string, token: string): GuardStore {
  // No retries: a guard that waits on a failing store would hold up the call it is meant to let through
  const redis = new Redis({ url, token, retry: { retries: 0 } })
  return {
    async get(key) {
      const value = await redis.get<unknown>(key)
      return value === null || value === undefined ? null : typeof value === 'string' ? value : JSON.stringify(value)
    },
    async set(key, value, ttlSeconds) {
      await redis.set(key, value, { ex: ttlSeconds })
    },
    async increment(key, ttlSeconds) {
      const pipeline = redis.pipeline()
      pipeline.incr(key)
      pipeline.expire(key, ttlSeconds)
      const [count] = await pipeline.exec()
      return Number(count)
    },
    async remove(keys) {
      if (keys.length > 0) await redis.del(...keys)
    },
  }
}

/** Which store the guard uses here: said in words for the log and the checks, with no value of any setting */
export function guardStoreKind(env: Record<string, string | undefined> = process.env): 'upstash_then_database' | 'database' {
  return env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN ? 'upstash_then_database' : 'database'
}

export function guardStore(): GuardStore {
  if (cached !== undefined) return cached
  const database = dbGuardStore()
  // T-225: under whichever stores there are, this instance's own memory
  const withMemory = (stores: GuardStore): GuardStore =>
    guardWithMemory(stores, memoryGuardStore(), GUARD_ALL_STORES_MS, () =>
      console.error('[Assistant] No store answered: strikes, blocks and call limits are kept in this server instance’s memory for the next minute')
    )
  if (guardStoreKind() === 'database') {
    console.warn('[Assistant] Upstash is not set up: strikes, blocks and call limits are kept in the database')
    cached = withMemory(database)
    return cached
  }
  cached = withMemory(
    guardWithFallback(upstashStore(process.env.UPSTASH_REDIS_REST_URL!, process.env.UPSTASH_REDIS_REST_TOKEN!), database, GUARD_FIRST_STORE_MS, () =>
      console.error('[Assistant] Upstash did not answer: strikes, blocks and call limits are kept in the database for the next minute')
    )
  )
  return cached
}

let cachedForTestPage: GuardStore | null | undefined

/**
 * The store of the PLATFORM'S OWN test page (/admin/voice-test, T-210): Upstash or nothing, as it
 * always was. That page is for the platform's signed-in admin alone and is not a customer's way
 * in, so it keeps no row of ours: with Upstash not set up (or the limits switched off) its guard
 * counts nothing, and says so on the page.
 */
export function testPageGuardStore(): GuardStore | null {
  if (cachedForTestPage !== undefined) return cachedForTestPage
  cachedForTestPage = guardStoreKind() === 'upstash_then_database' && !rateLimitsSwitchedOff() ? upstashStore(process.env.UPSTASH_REDIS_REST_URL!, process.env.UPSTASH_REDIS_REST_TOKEN!) : null
  return cachedForTestPage
}

/** Test hook: put a store in (undefined puts back the one the settings give) */
export function setGuardStoreForTesting(store: GuardStore | undefined): void {
  cached = store
}
