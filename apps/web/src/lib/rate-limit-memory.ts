/**
 * T-225 (D7): the last count, kept in this server instance's own memory.
 *
 * What costs money to serve (COST_BEARING_SCOPES: a request for a quote, a chat turn, a call with
 * the assistant, the AI setup routes) is counted in Upstash, and since T-221 in our own database
 * when Upstash does not answer. One hole was left: when Upstash does not answer AND the database
 * cannot count either, the request went ahead uncounted, so for as long as both were out anybody
 * could ask the models for as much as they liked. Now a small count is also kept here, in memory,
 * from the moment Upstash fails, and a caller over it is refused whatever the database says.
 *
 * It is deliberately loose. One instance only sees its own share of the traffic, and the numbers
 * below are at or above every per-minute limit of every scope it guards (a unit test holds that),
 * so it never refuses a request the real limiter would have let through. It is a floor under an
 * outage, not a second rate limit.
 *
 *   one caller's address   30 requests a minute, per scope, on this instance
 *   one business (key)    120 requests a minute, per scope, on this instance
 *   entries kept          5 000 at most (run-out ones go first, then the oldest)
 *
 * It costs no wait at all: a look in a Map. Nothing here is shared between instances or kept
 * across a restart, and nothing but a count and a time is stored against a key.
 */
import type { RateLimitScope } from './rate-limit-config'
import type { RateLimitResult } from './rate-limit-counters'

export const MEMORY_LIMIT = { windowSeconds: 60, perIp: 30, perKey: 120, maxEntries: 5000 } as const

interface Entry<T> {
  value: T
  expiresAt: number
}

/** A small map whose entries run out, with a cap on how many it holds. No timers: it is tidied as it is used. */
export class TtlMap<T> {
  private readonly entries = new Map<string, Entry<T>>()

  constructor(private readonly maxEntries: number) {}

  get(key: string, nowMs: number): T | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    if (entry.expiresAt <= nowMs) {
      this.entries.delete(key)
      return undefined
    }
    return entry.value
  }

  set(key: string, value: T, ttlSeconds: number, nowMs: number): void {
    if (!this.entries.has(key) && this.entries.size >= this.maxEntries) this.makeRoom(nowMs)
    this.entries.set(key, { value, expiresAt: nowMs + Math.max(1, ttlSeconds) * 1000 })
  }

  /** Forget one key */
  drop(key: string): void {
    this.entries.delete(key)
  }

  get size(): number {
    return this.entries.size
  }

  clear(): void {
    this.entries.clear()
  }

  /** What has run out goes first; if that frees nothing, the oldest tenth goes */
  private makeRoom(nowMs: number): void {
    for (const [key, entry] of this.entries) if (entry.expiresAt <= nowMs) this.entries.delete(key)
    if (this.entries.size < this.maxEntries) return
    let toDrop = Math.max(1, Math.floor(this.maxEntries / 10))
    for (const key of this.entries.keys()) {
      if (toDrop-- <= 0) break
      this.entries.delete(key)
    }
  }
}

const counts = new TtlMap<number>(MEMORY_LIMIT.maxEntries)

/** Attacker-supplied values go into keys: no whitespace, capped length (as rate-limit-counters.ts does) */
const safe = (value: string): string => value.replace(/\s/g, '').slice(0, 128) || 'unknown'

/**
 * Count one request on this instance and say whether it is over. The minute is the clock's, as
 * the real limiter's windows are. Synchronous, and it cannot fail.
 */
export function countInMemory(scope: RateLimitScope, identifiers: { ip?: string; key?: string }, nowMs: number = Date.now()): RateLimitResult {
  const nowSeconds = Math.floor(nowMs / 1000)
  const windowStart = Math.floor(nowSeconds / MEMORY_LIMIT.windowSeconds)
  const resetsInSeconds = Math.max(1, (windowStart + 1) * MEMORY_LIMIT.windowSeconds - nowSeconds)
  // each is counted, whichever is over: true when this one is past its limit
  const bump = (type: 'ip' | 'key', id: string | undefined, limit: number): boolean => {
    if (id === undefined) return false
    const key = `${scope}:${type}:${safe(id)}:${windowStart}`
    const count = (counts.get(key, nowMs) ?? 0) + 1
    counts.set(key, count, MEMORY_LIMIT.windowSeconds + 1, nowMs)
    return count > limit
  }
  const overIp = bump('ip', identifiers.ip, MEMORY_LIMIT.perIp)
  const overKey = bump('key', identifiers.key, MEMORY_LIMIT.perKey)
  if (!overIp && !overKey) return { allowed: true, retryAfterSeconds: 0 }
  return { allowed: false, limitType: overIp ? 'ip' : 'key', retryAfterSeconds: resetsInSeconds }
}

/** How many counters this instance holds (a test reads it; no key is given out) */
export function memoryCountersHeld(): number {
  return counts.size
}

/** Test hook: forget every count */
export function resetMemoryLimitsForTesting(): void {
  counts.clear()
}
