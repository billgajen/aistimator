/**
 * T-221 B11, C13, C14, C15, C19: the limits work without Upstash for what costs money, the AI
 * setup routes are counted, uploads never linked are cleaned up, the asset route gives one
 * answer, and a secret is compared in the same time whatever was sent.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dbGuardStore, dbRateLimitStore, emptyExpiredCounters, guardWithFallback, storedKey } from '@/lib/abuse-db-store'
import { hasPaidPlan } from '@/lib/ai-setup-limit'
import type { GuardStore } from '@/lib/assistant/guard'
import { startCall } from '@/lib/assistant/guard'
import { CALL_GUARD } from '@/lib/assistant/guard-config'
import { guardStoreKind } from '@/lib/assistant/guard-store'
import { checkRateLimit, setRateLimitFallbackForTesting, setRateLimitStoreForTesting, type RateLimitStore } from '@/lib/rate-limit'
import { COST_BEARING_SCOPES, RATE_LIMITS } from '@/lib/rate-limit-config'
import { sameSecret } from '@/lib/secret-compare'
import { UNLINKED_UPLOAD_HOURS, cleanUpStaleUploads, staleUploadCutoff } from '@/lib/stale-uploads'
import { fakeDb, has } from './t221-helpers'

const ROOT = join(__dirname, '..', '..', '..', '..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

/** A store in memory that counts, as the database function does */
function memoryStore(): RateLimitStore & { counts: Map<string, number> } {
  const counts = new Map<string, number>()
  return { counts, async incrementWithExpiry(keys) { return keys.map(({ key }) => { counts.set(key, (counts.get(key) ?? 0) + 1); return counts.get(key)! }) } }
}
const failing: RateLimitStore = { incrementWithExpiry: async () => { throw new Error('upstash is down') } }

afterEach(() => {
  setRateLimitStoreForTesting(undefined)
  setRateLimitFallbackForTesting(undefined)
  vi.restoreAllMocks()
})

describe('T-221 B11: what costs money is counted in the database when Upstash is off or does not answer', () => {
  it('the scopes: a call, a request for a quote, a chat turn, the AI setup routes', () => {
    expect([...COST_BEARING_SCOPES].sort()).toEqual(['ai_setup', 'ai_setup_free_day', 'assistant_start', 'chat', 'phone_action', 'quotes'])
  })

  it('Upstash not set up: a cost-bearing scope is counted by the fallback and refused past its limit; any other scope still goes ahead', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    setRateLimitStoreForTesting(null)
    const database = memoryStore()
    setRateLimitFallbackForTesting(database)
    const perIp = RATE_LIMITS.assistant_start[0].perIp
    for (let i = 0; i < perIp; i++) expect((await checkRateLimit('assistant_start', { ip: '203.0.113.9', key: 'tnt_a' })).allowed).toBe(true)
    expect((await checkRateLimit('assistant_start', { ip: '203.0.113.9', key: 'tnt_a' })).allowed).toBe(false)
    const before = database.counts.size
    for (let i = 0; i < 500; i++) expect((await checkRateLimit('quote_page', { ip: '203.0.113.9', key: 'tnt_a' })).allowed).toBe(true)
    expect(database.counts.size).toBe(before)
  })

  it('Upstash failing: the same, and the log says it was counted in the database (never "went ahead unchecked")', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    setRateLimitStoreForTesting(failing)
    setRateLimitFallbackForTesting(memoryStore())
    const perIp = RATE_LIMITS.quotes[0].perIp
    for (let i = 0; i < perIp; i++) expect((await checkRateLimit('quotes', { ip: '203.0.113.9', key: 'tnt_a' })).allowed).toBe(true)
    expect((await checkRateLimit('quotes', { ip: '203.0.113.9', key: 'tnt_a' })).allowed).toBe(false)
    expect(errors.mock.calls.every((c) => String(c[0]).includes('counted in the database instead'))).toBe(true)
  })

  it('neither store: the request goes ahead, and says so (it could not be served without the database anyway)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    setRateLimitStoreForTesting(failing)
    setRateLimitFallbackForTesting(failing)
    expect((await checkRateLimit('chat', { ip: '203.0.113.9', key: 'tnt_a' })).allowed).toBe(true)
    expect(errors.mock.calls.some((c) => String(c[0]).includes('neither Upstash nor the database'))).toBe(true)
  })

  it('the database store: one call adds to every key, and a key is a hash (no address or business is written)', async () => {
    const { db, calls } = fakeDb(() => ({ data: [3, 1] }))
    const counts = await dbRateLimitStore(() => db).incrementWithExpiry([{ key: 'rl:quotes:ip:203.0.113.9:1', ttlSeconds: 60 }, { key: 'rl:quotes:key:tnt_a:1', ttlSeconds: 60.4 }])
    expect(counts).toEqual([3, 1])
    const sent = calls[0]!.values as { p_keys: string[]; p_ttls: number[] }
    expect(calls[0]!.table).toBe('abuse_counter_add')
    expect(sent.p_ttls).toEqual([60, 60])
    expect(sent.p_keys).toEqual([storedKey('rl:quotes:ip:203.0.113.9:1'), storedKey('rl:quotes:key:tnt_a:1')])
    for (const key of sent.p_keys) {
      expect(key).toMatch(/^[0-9a-f]{40}$/)
      expect(key).not.toContain('203.0.113.9')
      expect(key).not.toContain('tnt_a')
    }
    const broken = fakeDb(() => ({ data: null, error: { code: '57014' } }))
    await expect(dbRateLimitStore(() => broken.db).incrementWithExpiry([{ key: 'k', ttlSeconds: 1 }])).rejects.toThrow('abuse counters')
  })

  it('the assistant\'s guard is always kept somewhere: Upstash then the database, or the database alone; the rate limits\' switch does not reach it', () => {
    expect(guardStoreKind({})).toBe('database')
    expect(guardStoreKind({ UPSTASH_REDIS_REST_URL: 'https://example.test', UPSTASH_REDIS_REST_TOKEN: 'not-a-real-token' })).toBe('upstash_then_database')
    expect(guardStoreKind({ UPSTASH_REDIS_REST_URL: 'https://example.test', UPSTASH_REDIS_REST_TOKEN: 'not-a-real-token', RATE_LIMITS_OFF: 'true' })).toBe('upstash_then_database')
    const source = read('apps/web/src/lib/assistant/guard-store.ts')
    expect(source).not.toContain('rateLimitingConfigured')
    expect(source).toContain('export function guardStore(): GuardStore {')
  })

  it('a guard kept in the database stops a visitor past the day\'s calls (with no store at all, it never did)', async () => {
    const rows = new Map<string, { count: number; value: string | null; expires_at: string }>()
    const { db } = fakeDb((asked) => {
      if (asked.op === 'rpc') {
        const { p_keys } = asked.values as { p_keys: string[] }
        return { data: p_keys.map((key) => { const row = rows.get(key) ?? { count: 0, value: null, expires_at: new Date(Date.now() + 60_000).toISOString() }; row.count++; rows.set(key, row); return row.count }) }
      }
      const key = asked.filters.find(([n, c]) => n === 'eq' && c === 'key')?.[2] as string
      return { data: rows.get(key) ?? null }
    })
    const store = dbGuardStore(() => db)
    const visitor = { deviceId: 'device-0000-0000-0000-0001', ipHash: 'a'.repeat(32) }
    const now = Math.floor(Date.now() / 1000)
    for (let i = 0; i < CALL_GUARD.callsPerDevicePerDay; i++) expect((await startCall(store, visitor, 'tnt_a', now, CALL_GUARD)).allowed).toBe(true)
    expect(await startCall(store, visitor, 'tnt_a', now, CALL_GUARD)).toMatchObject({ allowed: false, why: 'device_limit' })
    // before T-221: no store, so nothing was counted and every call was let through
    for (let i = 0; i < CALL_GUARD.callsPerDevicePerDay + 3; i++) expect((await startCall(null, visitor, 'tnt_a', now, CALL_GUARD)).allowed).toBe(true)
  })

  it('Upstash slow or failing: the database is asked instead, and Upstash is left alone for a minute', async () => {
    let now = 1_000_000
    const asked = { first: 0, second: 0 }
    const first: GuardStore = { get: async () => { asked.first++; throw new Error('down') }, set: async () => { asked.first++; throw new Error('down') }, increment: async () => { asked.first++; return new Promise<number>(() => undefined) }, remove: async () => { asked.first++ } }
    const second: GuardStore = { get: async () => { asked.second++; return 'kept' }, set: async () => { asked.second++ }, increment: async () => { asked.second++; return 4 }, remove: async () => { asked.second++ } }
    const told = vi.fn()
    const store = guardWithFallback(first, second, 20, told, 60_000, () => now)
    expect(await store.increment('k', 60)).toBe(4)
    expect(told).toHaveBeenCalledTimes(1)
    expect(await store.get('k')).toBe('kept')
    expect(asked).toEqual({ first: 1, second: 2 })
    now += 61_000
    expect(await store.get('k')).toBe('kept')
    expect(asked.first).toBe(2)
  })

  it('the daily job empties what has run out', async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ key: 'a' }, { key: 'b' }] }))
    const now = new Date('2026-11-30T12:00:00Z')
    expect(await emptyExpiredCounters(db, now)).toBe(2)
    expect(calls[0]).toMatchObject({ table: 'abuse_counters', op: 'delete' })
    expect(has(calls[0]!, 'lt', 'expires_at', now.toISOString())).toBe(true)
    expect(read('apps/web/src/app/api/cron/passes.ts')).toContain('await emptyExpiredCounters(supabase)')
  })
})

describe('T-221 C13: the AI setup routes are counted', () => {
  it('every one of them asks the limit before it reads the request, for the signed-in business', () => {
    const folder = 'apps/web/src/app/api/services/ai-draft'
    const routes = [`${folder}/route.ts`, ...readdirSync(join(ROOT, folder), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `${folder}/${d.name}/route.ts`), 'apps/web/src/app/api/learning/analyze/route.ts']
    expect(routes.length).toBeGreaterThanOrEqual(7)
    for (const file of routes) {
      const text = read(file)
      expect(text, file).toContain('const limited = await limitAiSetup(request, profile.tenant_id)')
      expect(text.indexOf('await limitAiSetup('), file).toBeLessThan(text.indexOf('await request.json()'))
    }
  })

  it('a business with no paid plan also has a day\'s number; one with a live plan does not', () => {
    expect(hasPaidPlan(null)).toBe(false)
    expect(hasPaidPlan({ plan_id: 'plan_us_pro', status: 'canceled' })).toBe(false)
    expect(hasPaidPlan({ plan_id: 'no_such_plan', status: 'active' })).toBe(false)
    expect(hasPaidPlan({ plan_id: 'plan_us_pro', status: 'active' })).toBe(true)
    expect(RATE_LIMITS.ai_setup_free_day).toEqual([{ seconds: 86_400, perIp: 1000, perKey: 60 }])
    expect(RATE_LIMITS.ai_setup.map((w) => w.seconds)).toEqual([60, 3600, 86_400])
    const source = read('apps/web/src/lib/ai-setup-limit.ts')
    expect(source.indexOf("checkRateLimit('ai_setup',")).toBeLessThan(source.indexOf("checkRateLimit('ai_setup_free_day',"))
    expect(source).toContain('if (error || hasPaidPlan(')
  })
})

describe('T-221 C14: uploads never linked to a request go after 24 hours', () => {
  it('the files are chosen in the database; the stored object goes first, then the row, and only a row still unlinked', async () => {
    const stale = [{ id: 'ast_1', tenant_id: 'tnt_a', r2_key: 'tnt_a/170000-room.jpg', kind: 'image' }, { id: 'ast_2', tenant_id: 'tnt_a', r2_key: 'tnt_a/dashboard/170001-plan.pdf', kind: 'document' }]
    const order: string[] = []
    const { db, calls } = fakeDb((asked) => {
      order.push(asked.op === 'rpc' ? 'find' : 'rows')
      return asked.op === 'rpc' ? { data: stale } : { data: [{ id: 'ast_1' }, { id: 'ast_2' }] }
    })
    const deleted: string[][] = []
    const now = new Date('2026-11-30T12:00:00Z')
    const result = await cleanUpStaleUploads(db, { now, deleteObjects: async (keys) => { order.push('objects'); deleted.push(keys); return keys.length } })
    expect(result).toEqual({ found: 2, rows: 2, objects: 2 })
    // the files, the photos' small copies, the photos' vision copies (T-224), then the rows
    expect(order).toEqual(['find', 'objects', 'objects', 'objects', 'rows'])
    expect(calls[0]).toMatchObject({ table: 'stale_unlinked_uploads', values: { p_before: '2026-11-29T12:00:00.000Z' } })
    expect(deleted[0]).toEqual(['tnt_a/170000-room.jpg', 'tnt_a/dashboard/170001-plan.pdf'])
    // a photo's small copy goes with it; a document has none
    expect(deleted[1]).toEqual(['tnt_a/170000-room.jpg.small'])
    expect(has(calls[1]!, 'in', 'id', ['ast_1', 'ast_2']) && has(calls[1]!, 'is', 'quote_request_id', null)).toBe(true)
    expect(UNLINKED_UPLOAD_HOURS).toBe(24)
    expect(staleUploadCutoff(now)).toBe('2026-11-29T12:00:00.000Z')
  })

  it('storage failing keeps the rows for tomorrow; nothing found deletes nothing', async () => {
    const some = fakeDb((asked) => (asked.op === 'rpc' ? { data: [{ id: 'ast_1', tenant_id: 'tnt_a', r2_key: 'tnt_a/1-a.jpg', kind: 'image' }] } : { data: [] }))
    await expect(cleanUpStaleUploads(some.db, { deleteObjects: async () => { throw new Error('storage is down') } })).rejects.toThrow('storage is down')
    expect(some.calls.filter((c) => c.op === 'delete')).toHaveLength(0)
    const none = fakeDb(() => ({ data: [] }))
    expect(await cleanUpStaleUploads(none.db, { deleteObjects: async () => 0 })).toEqual({ found: 0, rows: 0, objects: 0 })
    expect(none.calls).toHaveLength(1)
  })

  it('what is never touched: a logo, a screenshot of a problem report, a PDF, a file a request or a held request names, the assistant\'s reading', () => {
    const sql = read('supabase/migrations/00000000000059_t221_security.sql')
    const fn = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION stale_unlinked_uploads'), sql.indexOf('-- 6. two functions'))
    expect(fn).toContain('a.quote_request_id IS NULL')
    expect(fn).toContain("a.type::TEXT IN ('image', 'document')")
    expect(fn).toContain("~ '^(dashboard/)?[0-9]+-'")
    for (const kept of ['FROM quote_requests qr WHERE qr.tenant_id = a.tenant_id AND qr.asset_ids ? a.id', 'FROM request_leads rl WHERE rl.tenant_id = a.tenant_id AND rl.asset_ids ? a.id', 'FROM support_reports sr WHERE sr.screenshot_asset_id = a.id', "t.branding_json ->> 'logoAssetId' = a.id", 'FROM quotes q WHERE q.pdf_asset_id = a.id']) expect(fn, kept).toContain(kept)
    expect(read('apps/web/src/app/api/cron/passes.ts')).toContain('cleanUpStaleUploads(supabase, { deleteObjects: isR2Configured() ? deleteFromR2 : null })')
    // the public "start an upload" route is counted by address and by business before anything is made
    const init = read('apps/web/src/app/api/public/uploads/init/route.ts')
    expect(init.indexOf("checkPublicRateLimit('uploads'")).toBeLessThan(init.indexOf(".from('assets')"))
  })
})

describe('T-221 C15, C19: the asset route gives one answer; a secret is compared in the same time', () => {
  it('no token, no such file, a file with no request and a wrong token are all the same 404; counted by address first, then by file', () => {
    const route = read('apps/web/src/app/api/public/assets/[assetId]/route.ts')
    expect(route).not.toMatch(/status: 40[13]/)
    expect(route).not.toContain('MISSING_TOKEN')
    expect(route).not.toContain("'UNAUTHORIZED'")
    expect(route.match(/return notFound\(\)/g)!.length).toBeGreaterThanOrEqual(3)
    expect(route.indexOf("checkRateLimit('public_asset', { ip })")).toBeLessThan(route.indexOf('createAdminClient()'))
    expect(route).toContain("checkRateLimit('public_asset', { key: asset.id })")
    // the quote that opens a file is the same business's as the file
    expect(route).toMatch(/\.or\(quoteTokenFilter\(tokenHash\)\)\s*\.eq\('tenant_id', asset\.tenant_id\)\s*\.eq\('quote_request_id', asset\.quote_request_id\)/)
    expect(RATE_LIMITS.public_asset).toEqual([{ seconds: 60, perIp: 120, perKey: 120 }])
  })

  it('sameSecret: right is right; wrong, shorter, longer, empty and missing are all wrong', () => {
    expect(sameSecret('Bearer local-cron', 'Bearer local-cron')).toBe(true)
    for (const given of ['Bearer local-cro', 'Bearer local-cron ', 'bearer local-cron', '', null, undefined]) expect(sameSecret(given, 'Bearer local-cron'), String(given)).toBe(false)
    expect(sameSecret('', '')).toBe(false)
    expect(sameSecret('x', undefined)).toBe(false)
    // T-225: every daily job is authorised in one place (lib/cron-job.ts), and the passes are in one file
    const cron = read('apps/web/src/lib/cron-job.ts') + read('apps/web/src/app/api/cron/passes.ts')
    expect(cron).toContain("if (!sameSecret(request.headers.get('authorization'), `Bearer ${cronSecret}`)) {")
    expect(cron).not.toContain("!== `Bearer ${cronSecret}`")
    // no error object that can carry a customer's row is logged whole
    expect(cron).not.toContain("console.error('[Lifecycle] Reminder failed for a quote:', rowError)")
    const intake = read('apps/web/src/lib/quote-intake.ts')
    expect(intake).not.toContain("console.error('Failed to create quote request:', qrError)")
    expect(intake).not.toContain("console.error('Failed to create quote:', quoteError)")
  })
})
