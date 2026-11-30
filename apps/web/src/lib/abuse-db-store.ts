/**
 * T-221: the counters behind the rate limits and the assistant's guard, kept in OUR database
 * (`abuse_counters`, migration 59), for when Upstash is not set up or does not answer.
 *
 * Before this, Upstash being off or unreachable meant "allow everything": no rate limit, no
 * strike, no block, no daily call limit. That is still right for a page view; it is wrong for
 * what costs money (a call with the assistant, a request that runs the pricing AI). For those the
 * counting falls back to here.
 *
 * A key is hashed before it is stored: no address, device or business is written to the table in
 * the clear. Server only.
 */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GuardStore } from './assistant/guard'
import type { RateLimitStore } from './rate-limit'
import { createAdminClient } from './supabase/server'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

/** The name a key is stored under: a hash, so nothing of who it counts is readable in the table */
export const storedKey = (key: string): string => createHash('sha256').update(`qolumns:abuse:v1:${key}`).digest('hex').slice(0, 40)

async function add(db: Db, keys: Array<{ key: string; ttlSeconds: number }>): Promise<number[]> {
  if (keys.length === 0) return []
  const { data, error } = await db.rpc('abuse_counter_add', { p_keys: keys.map((k) => storedKey(k.key)), p_ttls: keys.map((k) => Math.max(1, Math.round(k.ttlSeconds))) })
  if (error) throw new Error(`abuse counters: ${error.code ?? 'failed'}`)
  const counts = Array.isArray(data) ? data.map(Number) : []
  if (counts.length !== keys.length || counts.some((n) => !Number.isFinite(n))) throw new Error('abuse counters: no counts came back')
  return counts
}

/** The rate limits' store, in the database */
export function dbRateLimitStore(db: () => Db = createAdminClient): RateLimitStore {
  return { incrementWithExpiry: (keys) => add(db(), keys) }
}

/** The assistant's guard store (strikes, blocks, the day's call counts), in the database */
export function dbGuardStore(db: () => Db = createAdminClient): GuardStore {
  return {
    async get(key) {
      const { data, error } = await db().from('abuse_counters').select('count, value, expires_at').eq('key', storedKey(key)).maybeSingle()
      if (error) throw new Error(`abuse counters: ${error.code ?? 'failed'}`)
      const row = data as { count: number; value: string | null; expires_at: string } | null
      if (!row || Date.parse(row.expires_at) <= Date.now()) return null
      // a counter answers its count, a record its value: what Upstash answers for each
      return row.value ?? String(row.count)
    },
    async set(key, value, ttlSeconds) {
      const { error } = await db().from('abuse_counters').upsert({ key: storedKey(key), value, count: 0, expires_at: new Date(Date.now() + Math.max(1, ttlSeconds) * 1000).toISOString() }, { onConflict: 'key' })
      if (error) throw new Error(`abuse counters: ${error.code ?? 'failed'}`)
    },
    async increment(key, ttlSeconds) {
      return (await add(db(), [{ key, ttlSeconds }]))[0]!
    },
    async remove(keys) {
      if (keys.length === 0) return
      const { error } = await db().from('abuse_counters').delete().in('key', keys.map(storedKey))
      if (error) throw new Error(`abuse counters: ${error.code ?? 'failed'}`)
    },
  }
}

/** The daily job empties what has run out. Returns how many rows went. */
export async function emptyExpiredCounters(db: Db, now: Date = new Date()): Promise<number> {
  const { data, error } = await db.from('abuse_counters').delete().lt('expires_at', now.toISOString()).select('key')
  if (error) throw new Error(`abuse counters: ${error.code ?? 'failed'}`)
  return (data ?? []).length
}

/**
 * A store that asks the first and, when that fails or is slow, the second. `onFallback` is told
 * once per failure (for the log line), never with a key.
 */
export function guardWithFallback(first: GuardStore, second: GuardStore, timeoutMs: number, onFallback: () => void = () => undefined, restMs = 60_000, clock: () => number = Date.now): GuardStore {
  // once the first has failed it is left alone for a minute: a call's guard has little time, and waiting on a store that is down each time would use it up
  let restUntil = 0
  const within = <T,>(work: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the store did not answer in time')), timeoutMs)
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
  const either = async <T,>(a: () => Promise<T>, b: () => Promise<T>): Promise<T> => {
    if (clock() < restUntil) return b()
    try {
      return await within(a())
    } catch {
      restUntil = clock() + restMs
      onFallback()
      return b()
    }
  }
  return {
    get: (key) => either(() => first.get(key), () => second.get(key)),
    set: (key, value, ttl) => either(() => first.set(key, value, ttl), () => second.set(key, value, ttl)),
    increment: (key, ttl) => either(() => first.increment(key, ttl), () => second.increment(key, ttl)),
    remove: (keys) => either(() => first.remove(keys), () => second.remove(keys)),
  }
}
