/**
 * Public endpoint rate limiting (Upstash Redis, fixed windows).
 *
 * Every limit is in lib/rate-limit-config.ts. A scope has one or more
 * windows; in each, one counter is kept per IP address and one per key (the
 * business, the quote or the email address). A call is refused when any
 * counter is over its limit. The check runs before any database write or AI
 * call. (The worker's own limiter only guards AI processing on the queue path.)
 *
 * Fail-open by design (same decision as plan-limits): with Upstash not
 * configured, slow or returning errors, the request goes ahead and the
 * failure is logged. A limiter must never take the product down with it.
 *
 * T-221: except for what costs money. For the scopes in COST_BEARING_SCOPES
 * (a call with the assistant, a request for a quote, a chat turn, the AI
 * setup routes) a count is kept in our own database when Upstash is not set
 * up or does not answer (lib/abuse-db-store.ts), instead of allowing
 * everything. Only when the database cannot be asked either does such a
 * request go ahead unchecked (it could not be served without the database
 * anyway). The one switch, RATE_LIMITS_OFF, still turns every limit off.
 *
 * T-225 (D7): that last hole is closed. From the moment Upstash fails, what costs money is also
 * counted in this server instance's own memory (lib/rate-limit-memory.ts: 30 a minute from one
 * address, 120 a minute for one business, per scope), and a caller over that is refused whether
 * or not the database can count. The numbers are above every real per-minute limit of those
 * scopes, so no request the real limiter would allow is refused. Cheap scopes are untouched: they
 * still go ahead when Upstash does not answer. It adds no wait (a look in a Map), and Upstash's
 * own half second is unchanged.
 *   Upstash set up, not answering        memory, then the database        (this ticket)
 *   Upstash not set up, live site        the same: on the live site that is a fault, not a choice
 *   Upstash not set up, anywhere else    the database only, as before     (development, the checks)
 *   RATE_LIMITS_OFF                      nothing is counted anywhere, as before
 */

import { Redis } from '@upstash/redis'
import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { addressProxyCaller } from '@qolumns/shared'
import { COST_BEARING_SCOPES, RATE_LIMIT_TIMEOUT_MS, blockedMessage, rateLimitsSwitchedOff, type LimitWindow, type RateLimitScope } from './rate-limit-config'
import { buildCounters, evaluateCounters, getScopeWindows, type RateLimitResult, type WindowCounter } from './rate-limit-counters'
import { countInMemory } from './rate-limit-memory'

export type { RateLimitScope, LimitWindow, RateLimitResult, WindowCounter }
// The counting itself is pure and lives in rate-limit-counters.ts, so the middleware (Edge) can share it (T-178)
export { buildCounters, evaluateCounters, getScopeWindows }

/**
 * Store abstraction so the decision logic is unit-testable without Redis.
 * Must atomically increment each key and make sure it expires.
 */
export interface RateLimitStore {
  incrementWithExpiry(keys: Array<{ key: string; ttlSeconds: number }>): Promise<number[]>
}

class UpstashStore implements RateLimitStore {
  constructor(private redis: Redis) {}

  async incrementWithExpiry(keys: Array<{ key: string; ttlSeconds: number }>): Promise<number[]> {
    const pipeline = this.redis.pipeline()
    for (const { key, ttlSeconds } of keys) {
      pipeline.incr(key)
      pipeline.expire(key, ttlSeconds)
    }
    const results = await pipeline.exec()
    // Results alternate [incr, expire, incr, expire, ...] — keep the incr values
    return keys.map((_, i) => Number(results[i * 2]))
  }
}

let cachedStore: RateLimitStore | null | undefined

function getStore(): RateLimitStore | null {
  if (cachedStore !== undefined) return cachedStore
  if (rateLimitsSwitchedOff()) {
    console.warn('[RateLimit] PROTECTION OFF: switched off with RATE_LIMITS_OFF, so no public rate limit applies')
    cachedStore = null
    return cachedStore
  }
  const url = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) {
    console.warn('[RateLimit] PROTECTION REDUCED: Upstash Redis is not configured (UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN): only what costs money is rate limited, counted in the database; no other public rate limit applies')
    cachedStore = null
    return cachedStore
  }
  // No retries: a limiter that waits on a failing store slows every request
  cachedStore = new UpstashStore(new Redis({ url, token, retry: { retries: 0 } }))
  return cachedStore
}

/** Whether rate limiting is switched on (Upstash is configured) */
export function rateLimitingConfigured(): boolean {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) && !rateLimitsSwitchedOff()
}

/** Test hook: inject a fake store (pass undefined to reset to env-based). */
export function setRateLimitStoreForTesting(store: RateLimitStore | null | undefined): void {
  cachedStore = store
}

// T-221: the database store behind what costs money. Loaded only when it is needed (the admin
// client is not something the limiter's every caller should pull in).
let fallbackStore: RateLimitStore | null | undefined

async function getFallbackStore(): Promise<RateLimitStore | null> {
  if (fallbackStore !== undefined) return fallbackStore
  try {
    fallbackStore = (await import('./abuse-db-store')).dbRateLimitStore()
  } catch {
    fallbackStore = null
  }
  return fallbackStore
}

/** Test hook: the store used when Upstash is off or fails (undefined puts back the database's) */
export function setRateLimitFallbackForTesting(store: RateLimitStore | null | undefined): void {
  fallbackStore = store
}

const costBearing = (scope: RateLimitScope): boolean => (COST_BEARING_SCOPES as readonly string[]).includes(scope)

/** The live site (the host says so itself). Read when asked, so a test can set it. */
const liveSite = (): boolean => process.env.VERCEL_ENV === 'production'

/**
 * T-225 (D7): this instance's own count of a request that costs money, kept while Upstash cannot
 * be asked. Answers a refusal when the caller is over it, null when the request may go on to the
 * database's count. Synchronous: it adds no wait.
 */
function refusedInMemory(scope: RateLimitScope, identifiers: { ip?: string; key?: string }): RateLimitResult | null {
  const result = countInMemory(scope, identifiers)
  if (result.allowed) return null
  console.warn(`[RateLimit] Blocked ${scope} request, counted on this server instance while Upstash cannot be asked (${result.limitType} limit, ${result.retryAfterSeconds}s left)`)
  return result
}

/** The database's count for a scope that costs money. Any failure lets the request through, and says so. */
async function countInDatabase(scope: RateLimitScope, counters: WindowCounter[], inMemory = false): Promise<RateLimitResult> {
  try {
    const store = await getFallbackStore()
    if (!store) return { allowed: true, retryAfterSeconds: 0 }
    // the database is ours and near: it is given longer than Upstash is
    const counts = await withTimeout(store.incrementWithExpiry(counters), RATE_LIMIT_TIMEOUT_MS * 4)
    const result = evaluateCounters(counters, counts)
    if (!result.allowed) console.warn(`[RateLimit] Blocked ${scope} request, counted in the database (${result.limitType} limit, ${result.retryAfterSeconds}s left)`)
    return result
  } catch (error) {
    // T-225: where this instance's own count was kept (it was asked first, and let this one through), "unchecked" is no longer true
    console.error(`[RateLimit] FAILING OPEN: neither Upstash nor the database could count a ${scope} request; it went ahead ${inMemory ? 'on this server instance’s own count alone' : 'unchecked'}:`, error instanceof Error ? error.message : 'unknown error')
    return { allowed: true, retryAfterSeconds: 0 }
  }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms)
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
}

/**
 * Count one request against the scope's limits and say whether it may go
 * ahead. `ip` and `key` are each optional: pass only the one a check is for.
 * Fails open when Upstash is not configured, slow or failing.
 */
export async function checkRateLimit(
  scope: RateLimitScope,
  identifiers: { ip?: string; key?: string }
): Promise<RateLimitResult> {
  const store = getStore()
  const nowSeconds = Math.floor(Date.now() / 1000)
  const counters = buildCounters(scope, identifiers, nowSeconds)
  if (counters.length === 0) return { allowed: true, retryAfterSeconds: 0 }
  if (!store) {
    // T-221: Upstash is not set up: what costs money is counted in the database (unless every limit is switched off)
    if (costBearing(scope) && !rateLimitsSwitchedOff()) {
      // T-225: on the live site a missing Upstash is treated as one that does not answer: this instance's own count first
      const live = liveSite()
      return (live ? refusedInMemory(scope, identifiers) : null) ?? countInDatabase(scope, counters, live)
    }
    return { allowed: true, retryAfterSeconds: 0 }
  }

  try {
    const counts = await withTimeout(store.incrementWithExpiry(counters), RATE_LIMIT_TIMEOUT_MS)
    const result = evaluateCounters(counters, counts)
    if (!result.allowed) {
      // The scope and which counter only: never the address, the business or the email
      console.warn(`[RateLimit] Blocked ${scope} request (${result.limitType} limit, ${result.retryAfterSeconds}s left)`)
    }
    return result
  } catch (error) {
    if (costBearing(scope)) {
      console.error(`[RateLimit] Upstash did not answer for ${scope} (${RATE_LIMIT_TIMEOUT_MS} ms limit); the request is counted in the database instead, after this server instance’s own count:`, error instanceof Error ? error.message : 'unknown error')
      // T-225: this instance's own count first (no wait); over it, the request is refused whatever the database can say
      return refusedInMemory(scope, identifiers) ?? countInDatabase(scope, counters, true)
    }
    console.error(`[RateLimit] FAILING OPEN: Upstash did not answer for ${scope} (${RATE_LIMIT_TIMEOUT_MS} ms limit); the request went ahead unchecked:`, error instanceof Error ? error.message : 'unknown error')
    return { allowed: true, retryAfterSeconds: 0 }
  }
}

/** The older name and shape: per IP and per business key */
export async function checkPublicRateLimit(
  scope: RateLimitScope,
  identifiers: { ip: string; tenantKey: string }
): Promise<RateLimitResult> {
  return checkRateLimit(scope, { ip: identifiers.ip, key: identifiers.tenantKey })
}

/** An email address as a rate-limit key: lower-cased and hashed, so no address is stored in Redis */
export function emailKey(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32)
}

/**
 * Extract the client IP from proxy headers (Vercel sets x-forwarded-for).
 * T-199: a request that came through the Worker serving businesses' own
 * addresses carries the customer's own address, believed only with the key
 * both sides hold (ADDRESS_PROXY_KEY); otherwise every customer on every
 * address would be counted as one caller.
 */
export function getClientIp(request: Request | { headers: Headers }): string {
  const throughAddress = addressProxyCaller(request.headers, process.env.ADDRESS_PROXY_KEY)
  if (throughAddress) return throughAddress
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first
  }
  return request.headers.get('x-real-ip')?.trim() || 'unknown'
}

/** Standard 429 response. The message is plain and gives no billing or configuration detail. */
export function rateLimitedResponse(result: RateLimitResult): NextResponse {
  const retryAfterSeconds = result.retryAfterSeconds || 60
  return NextResponse.json(
    {
      error: {
        code: 'RATE_LIMITED',
        message: blockedMessage(retryAfterSeconds),
        retryAfterSeconds,
      },
    },
    {
      status: 429,
      headers: { 'Retry-After': String(retryAfterSeconds) },
    }
  )
}
