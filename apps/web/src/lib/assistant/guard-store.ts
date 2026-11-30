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
 */
import { Redis } from '@upstash/redis'
import { dbGuardStore, guardWithFallback } from '@/lib/abuse-db-store'
import { rateLimitsSwitchedOff } from '@/lib/rate-limit-config'
import type { GuardStore } from './guard'

/** How long Upstash has to answer one question before the database is asked instead */
export const GUARD_FIRST_STORE_MS = 250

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
  if (guardStoreKind() === 'database') {
    console.warn('[Assistant] Upstash is not set up: strikes, blocks and call limits are kept in the database')
    cached = database
    return cached
  }
  cached = guardWithFallback(upstashStore(process.env.UPSTASH_REDIS_REST_URL!, process.env.UPSTASH_REDIS_REST_TOKEN!), database, GUARD_FIRST_STORE_MS, () =>
    console.error('[Assistant] Upstash did not answer: strikes, blocks and call limits are kept in the database for the next minute')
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
