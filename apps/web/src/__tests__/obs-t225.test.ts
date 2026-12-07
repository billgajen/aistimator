/**
 * T-225, helper "obs": E2 (the providers' list), E3 (error tracking, web), E4 (/api/health).
 * (E6, the fifteen pages moved onto the fetch helper, is held in no-raw-errors-t222.test.ts,
 * whose list is now empty.)
 *
 *   - the scrubber: an email, a phone number, a signed link's query and a signed token never
 *     survive; our own ids do;
 *   - the envelope: its three lines, its headers, and nothing in it that was not meant to be sent;
 *   - no DSN, no request; a tracker that fails or never answers changes nothing;
 *   - a route's fault is reported with the route's PATTERN, after the answer, never in front of it;
 *   - /api/health: its keys, 503 on a failing check, and no detail in the answer;
 *   - the two error screens, and that no other browser file reaches the sender;
 *   - every outside host and provider package the code names is placed against the providers' list.
 *
 * No network: `fetch` is a stand-in.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APP_DOMAIN,
  ERROR_REPORT_CLIENT,
  ERROR_REPORT_MAX_FRAMES,
  ERROR_REPORT_MAX_MESSAGE,
  ERROR_REPORT_TIMEOUT_MS,
  buildErrorEnvelope,
  isOwnId,
  parseDsn,
  reportError,
  scrubPath,
  scrubText,
  stackFrames,
} from '@qolumns/shared'

const state = vi.hoisted(() => ({
  database: 'ok' as 'ok' | 'error' | 'throw',
  storage: 'missing' as 'missing' | 'refused',
  storageConfigured: true,
  storageKeys: [] as string[],
  tables: [] as string[],
}))
vi.mock('next/cache', () => ({ unstable_noStore: () => undefined }))
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => {
    if (state.database === 'throw') throw new Error('Missing Supabase admin environment variables')
    return {
      from: (table: string) => {
        state.tables.push(table)
        const chain = {
          select: () => chain,
          limit: () => chain,
          abortSignal: async () => ({ data: state.database === 'ok' ? [{ id: 'free' }] : null, error: state.database === 'ok' ? null : { message: 'connection refused at db.internal.example.test' } }),
        }
        return chain
      },
    }
  },
}))
vi.mock('@/lib/r2', () => ({
  isR2Configured: () => state.storageConfigured,
  readObjectStart: async (key: string) => {
    state.storageKeys.push(key)
    if (state.storage === 'refused') throw Object.assign(new Error('AccessDenied for bucket qolumns-private'), { name: 'AccessDenied' })
    return null
  },
}))

import { INTERNAL_ERROR_MESSAGE, jsonRoute, routePattern } from '@/lib/api-route'
import { HEALTH_KEEP_MS, HEALTH_NAMES, HEALTH_PROBES, HEALTH_STORAGE_KEY, HEALTH_TIMEOUT_MS, forgetHealthForTesting, readHealth, runHealthChecks, settle, type HealthProbe } from '@/app/api/health/checks'
import { GET as healthGET } from '@/app/api/health/route'
import { NOT_SUB_PROCESSORS, OUTBOUND_HOSTS, SUB_PROCESSORS, outboundHostFamily, subProcessorLine } from '@/lib/legal/sub-processors'

/** A made-up key's prefix, joined at run time: a key-shaped text in the repository is refused by GitHub's secret scanning */
const FAKE_KEY_PREFIX = ['sk', 'live', ''].join('_')

/**
 * A provider reached through its own package and not by an address written in the code (web app,
 * worker, mobile app): the provider it belongs to, or the reason it is not one. (Kept here and not
 * beside the hosts: older tests hold that some of these names are written in one file only.)
 */
const OUTBOUND_PACKAGES: Readonly<Record<string, { provider: string } | { not: string }>> = {
  '@supabase/supabase-js': { provider: 'Supabase' },
  '@supabase/ssr': { provider: 'Supabase' },
  '@aws-sdk/client-s3': { provider: 'Cloudflare' },
  '@aws-sdk/s3-request-presigner': { provider: 'Cloudflare' },
  '@upstash/redis': { provider: 'Upstash' },
  '@vercel/analytics': { provider: 'Vercel' },
  stripe: { provider: 'Stripe' },
  '@anthropic-ai/sdk': { provider: 'Anthropic' },
  'expo-notifications': { provider: 'Expo' },
  '@expo-google-fonts/bricolage-grotesque': { not: 'A font file built into the app; nothing is asked of anyone when it is shown.' },
  '@expo-google-fonts/instrument-sans': { not: 'A font file built into the app; nothing is asked of anyone when it is shown.' },
}

const SRC = join(__dirname, '..')
const ROOT = join(SRC, '../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

function walk(dir: string, keep: (file: string) => boolean, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (name === 'node_modules' || name === '__tests__' || name === '.next' || name === 'dist') continue
    if (statSync(full).isDirectory()) walk(full, keep, out)
    else if (keep(full)) out.push(full)
  }
  return out
}

const DSN = 'https://0123456789abcdef0123456789abcdef@o123456.ingest.example-tracker.test/4507'
const QUOTE = 'qte_4a8b1279627378f3db5e12a6'
const BUSINESS = 'tnt_cfc197a38d548bc3ef53b798'
// made by hand for this test: three dotted runs in the shape of a signed token
const SIGNED_TOKEN = `eyJhbGciOiJIUzI1NiJ9.${'eyJzdWIiOiJzb21lYm9keSJ9'}.${'q1W2e3R4t5Y6u7I8o9P0aSdFgHjKlZxCvBnM'}`
const SIGNED_LINK = `https://files.example.test/private/${BUSINESS}/ast_1.jpg?X-Amz-Signature=5d41402abc4b2a76b9719d911017c592&X-Amz-Expires=300`

const answerOk = () => new Response('{"id":"x"}', { status: 200 })
const stubFetch = (impl: (url: string, init?: RequestInit) => Promise<Response>) => {
  const fn = vi.fn((url: unknown, init?: RequestInit) => impl(String(url), init))
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// ===========================================================================
describe('E3: the scrubber', () => {
  it('an email, a phone number, a signed link’s query and a signed token never survive', () => {
    const cases: Array<[string, string[]]> = [
      ['Mail to jane.doe+quotes@example.co.uk bounced', ['jane.doe', 'example.co.uk']],
      ['Call +1 (415) 555-0132 or 07700 900123 after six', ['555-0132', '0132', '07700', '900123']],
      [`GET ${SIGNED_LINK} was refused`, ['X-Amz-Signature', '5d41402abc4b2a76b9719d911017c592', 'Expires']],
      [`Bad session ${SIGNED_TOKEN} for this call`, ['eyJhbGci', 'q1W2e3R4t5Y6u7I8o9P0', 'eyJzdWIi']],
      [`Authorization: Bearer ${FAKE_KEY_PREFIX}abcdEFGH1234567890xyz was rejected`, ['sk_live', 'abcdEFGH1234567890xyz']],
      ['request failed with token=abc123XYZ and api_key: "zzzTopSecret9"', ['abc123XYZ', 'zzzTopSecret9']],
      ['/api/public/quotes/x?token=tok_live_9f8e7d6c5b4a&view=1 timed out', ['tok_live_9f8e7d6c5b4a', 'view=1']],
      ['no row for user 550e8400-e29b-41d4-a716-446655440000', ['550e8400', '446655440000']],
      ['hash 5d41402abc4b2a76b9719d911017c5925d41402abc4b2a76 did not match', ['5d41402abc4b2a76']],
    ]
    for (const [text, gone] of cases) {
      const out = scrubText(text, 300)
      for (const piece of gone) expect(out, `${text} -> ${out}`).not.toContain(piece)
      expect(out.length).toBeGreaterThan(5)
    }
    expect(scrubText('Mail to jane.doe+quotes@example.co.uk bounced')).toBe('Mail to [email] bounced')
    expect(scrubText('Call +1 (415) 555-0132 or 07700 900123 after six')).toBe('Call [number] or [number] after six')
    expect(scrubText(`GET ${SIGNED_LINK} was refused`, 300)).toBe(`GET https://files.example.test/private/${BUSINESS}/ast_1.jpg was refused`)
  })

  it('somebody’s words inside quotes, and a database’s "Key (column)=(value)", are taken out; one quoted name of ours stays', () => {
    expect(scrubText(`Unexpected token 'A', "An error o"... is not valid JSON`)).toBe(`Unexpected token 'A', "[text]"... is not valid JSON`)
    expect(scrubText('invalid input syntax for type integer: "about four metres, call me"')).not.toContain('four metres')
    expect(scrubText('Key (name)=(Jane Doe) already exists')).toBe('Key (name)=([value]) already exists')
    expect(scrubText('duplicate key value violates unique constraint "services_create_key_idx"')).toBe('duplicate key value violates unique constraint "services_create_key_idx"')
    expect(scrubText("Cannot read properties of undefined (reading 'tenant_id')")).toBe("Cannot read properties of undefined (reading 'tenant_id')")
    // an apostrophe inside a word is not a quote
    expect(scrubText("can't price it, don't retry")).toBe("can't price it, don't retry")
    // two quoted runs are paired in order: the words BETWEEN them are the message's own, the words inside are not
    expect(scrubText('column "secret_thing" does not exist: they said "ring me after six"')).toBe('column "secret_thing" does not exist: they said "[text]"')
    // marks that cannot be paired: everything from the first to the last goes
    expect(scrubText('a 5" pipe, they said "ring me after six" today')).toBe('a 5"[text]" today')
    // one of our ids in the middle of somebody's sentence does not split the sentence in two
    expect(scrubText(`they wrote "please look at ${QUOTE} again soon"`)).toBe('they wrote "[text]"')
  })

  it('our own ids stay (they name a row and open nothing); they are the only ids that do', () => {
    expect(isOwnId(QUOTE)).toBe(true)
    expect(isOwnId('qte_1')).toBe(false)
    expect(isOwnId(`${FAKE_KEY_PREFIX}4a8b1279627378f3db5e12a6`)).toBe(false)
    expect(scrubText(`Quote ${QUOTE} of ${BUSINESS} could not be priced`)).toBe(`Quote ${QUOTE} of ${BUSINESS} could not be priced`)
    // the same 24 characters at the end of something longer are not "our own id"
    expect(scrubText(`key x9_${QUOTE}`)).not.toContain('4a8b1279627378f3db5e12a6')
  })

  it('the result is one line and never longer than asked', () => {
    const long = scrubText(`first line\nsecond   line ${'word '.repeat(200)}`, 80)
    expect(long.length).toBeLessThanOrEqual(80)
    expect(long).not.toContain('\n')
    expect(long.endsWith('…')).toBe(true)
    expect(scrubText(undefined)).toBe('')
    expect(scrubText(42)).toBe('')
    // a secret half way across the cut cannot leave its first half behind
    const edge = scrubText(`${'a '.repeat(30)}${SIGNED_TOKEN}`, 70)
    expect(edge).not.toContain('eyJhbGci')
  })

  it('a path is sent without its query, with our own ids and plain words only', () => {
    expect(scrubPath(`/app/quotes/${QUOTE}/trace?tab=x#y`)).toBe(`/app/quotes/${QUOTE}/trace`)
    expect(scrubPath(`/q/${QUOTE}?token=tok_live_9f8e7d6c5b4a`)).toBe(`/q/${QUOTE}`)
    expect(scrubPath('/approve/8f3db5e12a64a8b127962737')).toBe('/approve/[id]')
    expect(scrubPath('/visit/1234567')).toBe('/visit/[id]')
    expect(scrubPath('/x/jane@example.com/y')).toBe('/x/[id]/y')
    expect(scrubPath('/quote/harbor-lane-painting')).toBe('/quote/harbor-lane-painting')
    expect(scrubPath('/admin/support/problems/7')).toBe('/admin/support/problems/7')
    expect(scrubPath(`/app/${'a'.repeat(60)}`)).toBe('/app/[id]')
    expect(scrubPath('')).toBe('/')
    expect(scrubPath(null)).toBe('/')
  })

  it('this file’s top level is functions and literals only, so the bundler can leave it out of every page that does not ask for it', () => {
    const source = code(read('packages/shared/src/error-report.ts'))
    expect(source).not.toMatch(/^import /m)
    const declared = [...source.matchAll(/^(?:export )?const (\w+)(?::[^=]+)? = (.*)$/gm)]
    expect(declared.length).toBeGreaterThan(5)
    for (const [, name, value] of declared) expect(value, name).toMatch(/^(?:'[^']*'|[0-9_]+|\/.+\/[a-z]*)$/)
    // nothing else runs at the top level: every other line that starts a statement is a declaration
    for (const line of source.split('\n')) {
      if (/^\S/.test(line) && !/^[})]/.test(line)) expect(line).toMatch(/^(?:export )?(?:const|function|async function|interface|type) /)
    }
    // exported last from the shared index
    expect(read('packages/shared/src/index.ts')).toContain("export * from './error-report'")
  })
})

// ===========================================================================
describe('E3: the envelope', () => {
  it('a DSN is read as its public key, host and project; anything else is no DSN', () => {
    expect(parseDsn(DSN)).toEqual({ publicKey: '0123456789abcdef0123456789abcdef', host: 'o123456.ingest.example-tracker.test', projectId: '4507', endpoint: 'https://o123456.ingest.example-tracker.test/api/4507/envelope/' })
    expect(parseDsn('https://key@tracker.example.test/prefix/12')?.endpoint).toBe('https://tracker.example.test/prefix/api/12/envelope/')
    expect(parseDsn('http://key@127.0.0.1:8799/1')?.endpoint).toBe('http://127.0.0.1:8799/api/1/envelope/')
    for (const bad of [undefined, null, '', 'not a dsn', 'https://tracker.example.test/12', 'https://key@tracker.example.test', 'https://key@tracker.example.test/abc', 'ftp://key@tracker.example.test/1', 'https://key@tracker.example.test/1?x=1']) expect(parseDsn(bad), String(bad)).toBeNull()
  })

  it('three lines: the envelope’s header, the item’s header with the payload’s length in bytes, and the event', () => {
    const error = Object.assign(new TypeError('Could not read the “price” of undefined'), {})
    const now = new Date('2026-12-02T10:00:00.000Z')
    const envelope = buildErrorEnvelope(DSN, error, { where: 'POST /api/quotes/[quoteId]/approve', release: 'f7704a15114f07bf96560a53b5fce681a6f31e46', environment: 'production', tags: { quoteId: QUOTE } }, now)!
    expect(envelope.url).toBe('https://o123456.ingest.example-tracker.test/api/4507/envelope/')
    expect(envelope.headers).toEqual({
      'Content-Type': 'application/x-sentry-envelope',
      'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=0123456789abcdef0123456789abcdef, sentry_client=${ERROR_REPORT_CLIENT}`,
    })
    expect(ERROR_REPORT_CLIENT).toBe('qolumns-report/1')
    expect(envelope.body.endsWith('\n')).toBe(true)
    const lines = envelope.body.trimEnd().split('\n')
    expect(lines).toHaveLength(3)
    const [header, item, event] = lines.map((line) => JSON.parse(line)) as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]
    expect(header.event_id).toMatch(/^[0-9a-f]{32}$/)
    expect(header.event_id).toBe(envelope.eventId)
    expect(header.sent_at).toBe('2026-12-02T10:00:00.000Z')
    expect(header.dsn).toBe(DSN)
    expect(item).toEqual({ type: 'event', length: new TextEncoder().encode(lines[2]!).length, content_type: 'application/json' })
    // (the message holds two characters that are three bytes each: a length in characters would be wrong)
    expect(item.length).toBeGreaterThan(lines[2]!.length)
    expect(event.event_id).toBe(header.event_id)
    expect(event.timestamp).toBe(now.getTime() / 1000)
    expect(event.platform).toBe('javascript')
    expect(event.level).toBe('error')
    expect(event.transaction).toBe('POST /api/quotes/[quoteId]/approve')
    expect(event.release).toBe('f7704a15114f07bf96560a53b5fce681a6f31e46')
    expect(event.environment).toBe('production')
    expect(event.tags).toEqual({ quoteId: QUOTE })
    // the tracker is told not to work out the sender's network address
    expect(event.sdk).toEqual({ name: 'qolumns.javascript', version: '1.0.0', settings: { infer_ip: 'never' } })
    const exception = (event.exception as { values: Array<{ type: string; value: string; mechanism: unknown; stacktrace?: { frames: Array<Record<string, unknown>> } }> }).values
    expect(exception).toHaveLength(1)
    expect(exception[0]!.type).toBe('TypeError')
    expect(exception[0]!.value).toBe('Could not read the “price” of undefined')
    expect(exception[0]!.mechanism).toEqual({ type: 'generic', handled: false })
    const frames = exception[0]!.stacktrace!.frames
    expect(frames.length).toBeGreaterThan(0)
    expect(frames.length).toBeLessThanOrEqual(ERROR_REPORT_MAX_FRAMES)
    // oldest first: the frame that threw (this test file) is the last one
    expect(String(frames[frames.length - 1]!.filename)).toContain('obs-t225.test.ts')
    for (const frame of frames) expect(Object.keys(frame).every((key) => ['filename', 'function', 'lineno', 'colno', 'in_app'].includes(key))).toBe(true)
    // and nothing that was never meant to be sent has a place in the event at all
    expect(Object.keys(event).sort()).toEqual(['environment', 'event_id', 'exception', 'level', 'platform', 'release', 'sdk', 'tags', 'timestamp', 'transaction'])
    for (const never of ['request', 'user', 'breadcrumbs', 'extra', 'contexts', 'server_name', 'cookies', 'headers', 'vars']) expect(lines[2]).not.toContain(`"${never}"`)
  })

  it('whatever the error says, the body carries no email, phone number, signed link or signed token', () => {
    const error = new Error(`Could not email jane.doe@example.co.uk (+44 7700 900123) the link ${SIGNED_LINK} with ${SIGNED_TOKEN}; they wrote "please ring me after six on 07700 900123"`)
    error.stack = `Error: ${error.message}\n    at send (/var/task/apps/web/.next/server/app/api/quotes/[quoteId]/resend/route.js:1:2345)\n    at async /var/task/node_modules/next/dist/server/x.js:5:6\n    at fetchIt (https://files.example.test/chunk.js?token=${SIGNED_TOKEN}:1:99)`
    const envelope = buildErrorEnvelope(DSN, error, { where: `GET /api/public/approval/8f3db5e12a64a8b127962737?email=jane.doe@example.co.uk`, tags: { customer: 'jane.doe@example.co.uk', phone: '+44 7700 900123', quoteId: QUOTE } })!
    for (const never of ['jane.doe', 'example.co.uk', '7700', '900123', 'X-Amz-Signature', '5d41402abc4b2a76b9719d911017c592', 'eyJhbGci', 'q1W2e3R4t5Y6u7I8o9P0', 'ring me', '8f3db5e12a64a8b127962737']) expect(envelope.body, never).not.toContain(never)
    const event = JSON.parse(envelope.body.trimEnd().split('\n')[2]!) as { transaction: string; tags: Record<string, string>; exception: { values: Array<{ value: string; stacktrace: { frames: Array<{ filename: string; function?: string; lineno: number }> } }> } }
    expect(event.tags.quoteId).toBe(QUOTE)
    expect(event.exception.values[0]!.value.length).toBeLessThanOrEqual(ERROR_REPORT_MAX_MESSAGE)
    // the stack's own first line (the message again) is not a frame; the three frames are, oldest first, without a query
    const frames = event.exception.values[0]!.stacktrace.frames
    expect(frames.map((frame) => frame.filename)).toEqual(['https://files.example.test/chunk.js', '/var/task/node_modules/next/dist/server/x.js', '/var/task/apps/web/.next/server/app/api/quotes/[quoteId]/resend/route.js'])
    expect(frames[2]).toEqual({ filename: '/var/task/apps/web/.next/server/app/api/quotes/[quoteId]/resend/route.js', function: 'send', lineno: 1, colno: 2345, in_app: true })
    expect(frames[1]).toMatchObject({ in_app: false })
  })

  it('a release or an environment that is not a plain name is left out; a thrown value that is not an error is still an event', () => {
    const odd = JSON.parse(buildErrorEnvelope(DSN, 'a string was thrown', { where: 'job', release: 'has spaces and jane@example.com', environment: 'prod uction' })!.body.trimEnd().split('\n')[2]!) as Record<string, unknown>
    expect(odd.release).toBeUndefined()
    expect(odd.environment).toBeUndefined()
    expect(odd.exception).toEqual({ values: [{ type: 'Error', value: 'a string was thrown', mechanism: { type: 'generic', handled: false } }] })
    expect(JSON.parse(buildErrorEnvelope(DSN, null, { where: '' })!.body.trimEnd().split('\n')[2]!)).toMatchObject({ transaction: 'unknown', exception: { values: [{ type: 'Error', value: 'No message' }] } })
    expect(stackFrames('Error: x\nfoo@https://app.example.test/_next/static/chunks/app/(dashboard)/app/error-abc.js?dpl=1:2:3')).toEqual([{ filename: 'https://app.example.test/_next/static/chunks/app/(dashboard)/app/error-abc.js', function: 'foo', lineno: 2, colno: 3, in_app: true }])
    expect(stackFrames(undefined)).toEqual([])
  })
})

// ===========================================================================
describe('E3: sending', () => {
  it('no DSN, or a malformed one: no request at all', async () => {
    const fetched = stubFetch(async () => answerOk())
    await reportError(undefined, new Error('x'), { where: 'a' })
    await reportError('', new Error('x'), { where: 'a' })
    await reportError('https://no-key.example.test/1', new Error('x'), { where: 'a' })
    expect(buildErrorEnvelope(undefined, new Error('x'), { where: 'a' })).toBeNull()
    expect(fetched).not.toHaveBeenCalled()
  })

  it('with a DSN: one POST of the envelope, and nothing else on the request', async () => {
    const fetched = stubFetch(async () => answerOk())
    await reportError(DSN, new Error('boom'), { where: 'queue quote-jobs', environment: 'production' })
    expect(fetched).toHaveBeenCalledTimes(1)
    const [url, init] = fetched.mock.calls[0]! as [string, RequestInit]
    expect(url).toBe('https://o123456.ingest.example-tracker.test/api/4507/envelope/')
    expect(init.method).toBe('POST')
    expect(Object.keys(init.headers as Record<string, string>).sort()).toEqual(['Content-Type', 'X-Sentry-Auth'])
    expect(String(init.body).split('\n')[1]).toContain('"type":"event"')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect((init as { credentials?: string }).credentials).toBeUndefined()
  })

  it('a tracker that refuses, fails or throws changes nothing: it never throws', async () => {
    stubFetch(async () => new Response('rate limited', { status: 429 }))
    await expect(reportError(DSN, new Error('x'), { where: 'a' })).resolves.toBeUndefined()
    stubFetch(async () => {
      throw new TypeError('fetch failed')
    })
    await expect(reportError(DSN, new Error('x'), { where: 'a' })).resolves.toBeUndefined()
    vi.stubGlobal('fetch', undefined)
    await expect(reportError(DSN, new Error('x'), { where: 'a' })).resolves.toBeUndefined()
    // an error whose own fields throw when read
    stubFetch(async () => answerOk())
    const hostile = new Proxy({}, { get: () => { throw new Error('no') } })
    await expect(reportError(DSN, hostile, { where: 'a' })).resolves.toBeUndefined()
  })

  it('a tracker that never answers is given three seconds, then the request is stopped', async () => {
    vi.useFakeTimers()
    let aborted = false
    stubFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted = true
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          })
        })
    )
    let done = false
    const sent = reportError(DSN, new Error('x'), { where: 'a' }).then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(ERROR_REPORT_TIMEOUT_MS - 10)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(20)
    await sent
    expect(aborted).toBe(true)
    expect(ERROR_REPORT_TIMEOUT_MS).toBe(3000)
  })
})

// ===========================================================================
describe('E3: a route’s fault is reported with its pattern, after the answer', () => {
  const request = (path: string, method = 'GET') => new Request(`https://app.example.test${path}`, { method })

  it('the pattern: each parameter’s value becomes its name; one of our own ids goes along as a tag, nothing else does', () => {
    expect(routePattern([request(`/api/quotes/${QUOTE}/approve?x=1`, 'POST'), { params: { quoteId: QUOTE } }])).toEqual({ where: 'POST /api/quotes/[quoteId]/approve', tags: { quoteId: QUOTE } })
    expect(routePattern([request('/api/public/approval/8f3db5e12a64a8b127962737/photos/ast_1'), { params: { token: '8f3db5e12a64a8b127962737', assetId: 'ast_1' } }])).toEqual({ where: 'GET /api/public/approval/[token]/photos/[assetId]', tags: {} })
    expect(routePattern([request('/api/public/address/harbor%20lane'), { params: { name: 'harbor lane' } }]).where).toBe('GET /api/public/address/[name]')
    expect(routePattern([request('/api/files/a/b'), { params: { path: ['a', 'b'] } }]).where).toBe('GET /api/files/[path]/[path]')
    // a value that was not a parameter cannot travel either
    expect(routePattern([request('/api/x/8f3db5e12a64a8b127962737?token=abc')]).where).toBe('GET /api/x/[id]')
    expect(routePattern([])).toEqual({ where: 'a route', tags: {} })
  })

  it('with SENTRY_DSN set: the 500 is answered without waiting for the tracker, and the report carries the pattern', async () => {
    vi.stubEnv('SENTRY_DSN', DSN)
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'f7704a15114f07bf96560a53b5fce681a6f31e46')
    vi.stubEnv('VERCEL_ENV', 'production')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    // the tracker never answers
    const fetched = stubFetch(() => new Promise<Response>(() => undefined))
    const wrapped = jsonRoute(async (_request: Request, _context: { params: { quoteId: string } }): Promise<Response> => {
      throw new Error('column "secret_thing" does not exist: jane.doe@example.co.uk said "ring me on 07700 900123"')
    })
    const response = await wrapped(request(`/api/quotes/${QUOTE}?token=tok_live_9f8e7d6c5b4a`, 'PATCH'), { params: { quoteId: QUOTE } })
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE } })
    expect(fetched).toHaveBeenCalledTimes(1)
    const [url, init] = fetched.mock.calls[0]! as [string, RequestInit]
    expect(url).toContain('/api/4507/envelope/')
    const body = String(init.body)
    const event = JSON.parse(body.trimEnd().split('\n')[2]!) as { transaction: string; tags: Record<string, string>; release: string; environment: string }
    expect(event.transaction).toBe('PATCH /api/quotes/[quoteId]')
    expect(event.tags).toEqual({ quoteId: QUOTE })
    expect(event.release).toBe('f7704a15114f07bf96560a53b5fce681a6f31e46')
    expect(event.environment).toBe('production')
    for (const never of ['jane.doe', '07700', '900123', 'tok_live', 'ring me', 'app.example.test']) expect(body, never).not.toContain(never)
  })

  it('a handler that ends without answering is reported too; the framework’s own signals and a handler’s own answers are not', async () => {
    vi.stubEnv('SENTRY_DSN', DSN)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const fetched = stubFetch(async () => answerOk())
    expect((await jsonRoute(async (_request: Request) => undefined)(request('/api/made-up'))).status).toBe(500)
    expect(fetched).toHaveBeenCalledTimes(1)
    expect(String((fetched.mock.calls[0]![1] as RequestInit).body)).toContain('A route ended without an answer')
    const signal = Object.assign(new Error('signal'), { digest: 'NEXT_NOT_FOUND' })
    await expect(jsonRoute(async () => { throw signal })()).rejects.toBe(signal)
    expect((await jsonRoute(async () => new Response('{"error":{"code":"NOT_FOUND"}}', { status: 404 }))()).status).toBe(404)
    expect(fetched).toHaveBeenCalledTimes(1)
  })

  it('without SENTRY_DSN nothing is sent; and the report is handed to the host’s "after the response", never awaited', async () => {
    vi.stubEnv('SENTRY_DSN', '')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const fetched = stubFetch(async () => answerOk())
    await jsonRoute(async (_request: Request): Promise<Response> => {
      throw new Error('x')
    })(request('/api/made-up'))
    expect(fetched).not.toHaveBeenCalled()
    const source = code(read('apps/web/src/lib/api-route.ts'))
    expect(source).toContain('afterResponse(reportError(dsn, error, {')
    expect(source).not.toMatch(/await\s+(?:reportError|reportRouteFault|afterResponse)\(/)
    expect(source).toContain('const dsn = process.env.SENTRY_DSN')
    // the wrapper is the server's: no browser file imports it
    const clientFiles = walk(SRC, (file) => /\.tsx?$/.test(file)).filter((file) => /^['"]use client['"]/.test(readFileSync(file, 'utf8').trimStart()))
    expect(clientFiles.length).toBeGreaterThan(100)
    expect(clientFiles.filter((file) => /from '@\/lib\/api-route'/.test(readFileSync(file, 'utf8'))).map((file) => relative(SRC, file))).toEqual([])
  })
})

// ===========================================================================
describe('E3: the two error screens', () => {
  // T-226 (H2): app/global-error.tsx is now a door that lazy-loads this screen (pages-t226.test.ts holds the door)
  const ROOT_SCREEN = 'components/errors/GlobalErrorScreen.tsx'
  const DASHBOARD_SCREEN = 'app/(dashboard)/app/error.tsx'
  const screen = (path: string) => readFileSync(join(SRC, path), 'utf8')

  it('both exist, say a plain sentence and "Try again", and never show the error’s own text', () => {
    for (const path of [ROOT_SCREEN, DASHBOARD_SCREEN]) {
      const text = screen(path)
      const body = code(text)
      expect(text.trimStart().startsWith("'use client'"), path).toBe(true)
      expect(body, path).toContain('Try again')
      expect(body, path).toContain('onClick={() => reset()}')
      expect(body, path).toContain('role="alert"')
      expect(body, path).not.toMatch(/\{\s*error\.(message|stack|digest|name)\s*\}/)
      expect(body, path).not.toMatch(/\berror\.(message|stack)\b/)
      // no exclamation mark in the words on screen
      expect(body, path).not.toMatch(/>[^<{]*![^<{]*</)
    }
    expect(code(screen(DASHBOARD_SCREEN))).toContain('Something went wrong on this page.')
    // the root screen stands in for the whole document, with styles of its own
    const root = code(screen(ROOT_SCREEN))
    expect(root).toContain('<html lang="en">')
    expect(root).toContain('<body')
    expect(root).not.toContain('className=')
    // the dashboard's is not yellow (no dashboard button is)
    expect(code(screen(DASHBOARD_SCREEN))).not.toMatch(/accent|MAIN_CTA/)
  })

  it('both report through NEXT_PUBLIC_SENTRY_DSN, with the sender fetched only when a fault is shown and only when the setting is there', () => {
    for (const path of [ROOT_SCREEN, DASHBOARD_SCREEN]) {
      const body = code(screen(path))
      expect(body, path).toContain('const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN')
      expect(body.indexOf('if (!dsn) return'), path).toBeLessThan(body.indexOf("import('@qolumns/shared/src/error-report')"))
      expect(body.indexOf('if (!dsn) return'), path).toBeGreaterThan(0)
      expect(body, path).toContain("void import('@qolumns/shared/src/error-report')")
      expect(body, path).toContain('where: `page ${scrubPath(window.location.pathname)}`')
      expect(body, path).toContain('release: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA')
      // never a static import of the sender (it would be in the page's own bundle), and never the server's DSN
      expect(body, path).not.toMatch(/^import .*error-report/m)
      expect(body, path).not.toMatch(/^import .*\breportError\b/m)
      expect(body, path).not.toContain('process.env.SENTRY_DSN')
      expect(body, path).not.toContain('window.location.href')
      expect(body, path).not.toContain('location.search')
    }
    // the root screen is handed to every page by the framework: it imports nothing but React
    const imports = [...code(screen(ROOT_SCREEN)).matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1])
    expect(imports).toEqual(['react'])
  })

  it('no other browser file reaches the sender, and neither customer page nor the form carries it', () => {
    const all = walk(SRC, (file) => /\.tsx?$/.test(file)).map((file) => relative(SRC, file))
    const reaching = all.filter((file) => /error-report|\breportError\b|process\.env\.(?:NEXT_PUBLIC_)?SENTRY_DSN/.test(code(readFileSync(join(SRC, file), 'utf8')))).sort()
    expect(reaching).toEqual([DASHBOARD_SCREEN, ROOT_SCREEN, 'lib/api-route.ts'].sort())
    // the quote page keeps the error screen it had, untouched by this
    expect(existsSync(join(SRC, 'app/q/[quoteId]/error.tsx'))).toBe(true)
    // the widget's own package
    const widget = walk(join(ROOT, 'packages/widget'), (file) => /\.(ts|tsx|js)$/.test(file))
    expect(widget.filter((file) => /error-report|reportError|SENTRY/.test(readFileSync(file, 'utf8')))).toEqual([])
  })

  it('both settings are written down by name only', () => {
    const env = read('apps/web/.env.example')
    expect(env).toMatch(/^# SENTRY_DSN=$/m)
    expect(env).toMatch(/^# NEXT_PUBLIC_SENTRY_DSN=$/m)
    expect(env).not.toMatch(/SENTRY_DSN=\S/)
  })
})

// ===========================================================================
describe('E4: /api/health', () => {
  const ok: HealthProbe = async () => true
  const all = (over: Partial<Record<(typeof HEALTH_NAMES)[number], HealthProbe>> = {}) => ({ database: ok, queue: ok, storage: ok, email: ok, ...over })

  beforeEach(() => {
    forgetHealthForTesting()
    state.database = 'ok'
    state.storage = 'missing'
    state.storageConfigured = true
    state.storageKeys = []
    state.tables = []
  })

  it('four checks by name, each "ok" or "fail", and the time of the run: nothing else', async () => {
    const now = new Date('2026-12-02T10:00:00.000Z')
    expect(HEALTH_NAMES).toEqual(['database', 'queue', 'storage', 'email'])
    expect(await runHealthChecks(all(), now)).toEqual({ ok: true, checks: { database: 'ok', queue: 'ok', storage: 'ok', email: 'ok' }, at: '2026-12-02T10:00:00.000Z' })
    const failing = await runHealthChecks(
      all({
        queue: async () => false,
        storage: async () => {
          throw new Error('AccessDenied for bucket qolumns-private at https://account.r2.example.test')
        },
      }),
      now
    )
    expect(failing).toEqual({ ok: false, checks: { database: 'ok', queue: 'fail', storage: 'fail', email: 'ok' }, at: '2026-12-02T10:00:00.000Z' })
    expect(JSON.stringify(failing)).not.toMatch(/AccessDenied|bucket|example\.test|Error/)
  })

  it('a check that does not answer in its time is a "fail", is told to stop, and holds nobody else up', async () => {
    let stopped = false
    const never: HealthProbe = (signal) =>
      new Promise<boolean>(() => {
        signal.addEventListener('abort', () => {
          stopped = true
        })
      })
    const started = Date.now()
    const answer = await runHealthChecks(all({ email: never }), new Date(), 40)
    expect(answer.checks).toEqual({ database: 'ok', queue: 'ok', storage: 'ok', email: 'fail' })
    expect(stopped).toBe(true)
    expect(Date.now() - started).toBeLessThan(1000)
    expect(HEALTH_TIMEOUT_MS).toBe(2000)
    // anything but a plain true is a fail
    expect(await settle((async () => 'yes') as unknown as HealthProbe)).toBe('fail')
    // side by side: four checks of 30 ms take about 30 ms, not 120
    const slow: HealthProbe = () => new Promise((resolve) => setTimeout(() => resolve(true), 30))
    const began = Date.now()
    await runHealthChecks({ database: slow, queue: slow, storage: slow, email: slow })
    expect(Date.now() - began).toBeLessThan(100)
  })

  it('an answer is kept for 30 seconds: asking often asks nothing of anybody; requests that arrive together share one run', async () => {
    let runs = 0
    const counted = all({ database: async () => (runs += 1) > 0 })
    const t0 = 1_800_000_000_000
    const [a, b] = await Promise.all([readHealth(counted, t0), readHealth(counted, t0 + 5)])
    expect(runs).toBe(1)
    expect(a).toBe(b)
    expect(await readHealth(counted, t0 + HEALTH_KEEP_MS - 1)).toBe(a)
    expect(runs).toBe(1)
    const later = await readHealth(counted, t0 + HEALTH_KEEP_MS + 1)
    expect(runs).toBe(2)
    expect(later.at).not.toBe(a.at)
    expect(HEALTH_KEEP_MS).toBe(30_000)
  })

  it('the route: 200 when all four are fine', async () => {
    vi.stubEnv('CLOUDFLARE_WORKER_URL', 'https://worker.example.test/')
    vi.stubEnv('POSTMARK_API_TOKEN', 'pm-test-token-value')
    vi.stubEnv('POSTMARK_API_BASE_URL', '')
    const fetched = stubFetch(async () => new Response('{"status":"ok"}', { status: 200 }))
    const response = await healthGET()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = (await response.json()) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['at', 'checks', 'ok'])
    expect(body.ok).toBe(true)
    expect(body.checks).toEqual({ database: 'ok', queue: 'ok', storage: 'ok', email: 'ok' })
    expect(Number.isNaN(Date.parse(String(body.at)))).toBe(false)
    // what was asked, and of whom: one small table; the worker's open health route with no secret; a key that is
    // not a file; Postmark's "which server" read. Nothing is written and no email is sent
    expect(state.tables).toEqual(['plans'])
    expect(state.storageKeys).toEqual([HEALTH_STORAGE_KEY])
    const calls = fetched.mock.calls.map(([url, init]) => ({ url: String(url), init: (init ?? {}) as RequestInit }))
    expect(calls.map((call) => call.url).sort()).toEqual(['https://api.postmarkapp.com/server', 'https://worker.example.test/health'])
    for (const call of calls) expect(call.init.method ?? 'GET').toBe('GET')
    const worker = calls.find((call) => call.url.includes('worker'))!
    expect(JSON.stringify(worker.init.headers ?? {})).not.toMatch(/authorization|bearer/i)
    const email = calls.find((call) => call.url.includes('postmark'))!
    expect(email.init.headers).toEqual({ Accept: 'application/json', 'X-Postmark-Server-Token': 'pm-test-token-value' })
    expect(email.init.body).toBeUndefined()
  })

  it('the route: 503 with "fail" beside each check that failed, and not a word of why', async () => {
    vi.stubEnv('CLOUDFLARE_WORKER_URL', 'https://worker.example.test')
    vi.stubEnv('POSTMARK_API_TOKEN', 'pm-test-token-value')
    state.database = 'error'
    state.storage = 'refused'
    stubFetch(async (url) => {
      if (url.includes('worker')) throw new TypeError('fetch failed: getaddrinfo ENOTFOUND worker.example.test')
      return new Response('{"ErrorCode":10,"Message":"No Account or Server API tokens were supplied"}', { status: 401 })
    })
    const response = await healthGET()
    expect(response.status).toBe(503)
    const text = await response.text()
    const body = JSON.parse(text) as { ok: boolean; checks: Record<string, string> }
    expect(body.ok).toBe(false)
    expect(body.checks).toEqual({ database: 'fail', queue: 'fail', storage: 'fail', email: 'fail' })
    expect(text).not.toMatch(/refused|ENOTFOUND|example\.test|AccessDenied|bucket|token|ErrorCode|pm-test|supabase|postmark|cloudflare|worker/i)
  })

  it('a check that is not set up on this server is a "fail", and its setting is not named; one failing check is enough for 503', async () => {
    vi.stubEnv('CLOUDFLARE_WORKER_URL', '')
    vi.stubEnv('POSTMARK_API_TOKEN', '')
    state.storageConfigured = false
    state.database = 'throw'
    const fetched = stubFetch(async () => answerOk())
    const response = await healthGET()
    expect(response.status).toBe(503)
    const text = await response.text()
    expect(JSON.parse(text).checks).toEqual({ database: 'fail', queue: 'fail', storage: 'fail', email: 'fail' })
    expect(text).not.toMatch(/[A-Z]{3,}_[A-Z]/)
    expect(fetched).not.toHaveBeenCalled()
    expect(state.storageKeys).toEqual([])
    // only email down
    forgetHealthForTesting()
    const one = await readHealth({ ...HEALTH_PROBES, database: ok, queue: ok, storage: ok })
    expect(one).toMatchObject({ ok: false, checks: { database: 'ok', queue: 'ok', storage: 'ok', email: 'fail' } })
  })

  it('outside production a check can point email at a stand-in; in production it is always Postmark', async () => {
    vi.stubEnv('POSTMARK_API_TOKEN', 'pm-test-token-value')
    vi.stubEnv('POSTMARK_API_BASE_URL', 'http://127.0.0.1:8794/')
    const fetched = stubFetch(async () => answerOk())
    await HEALTH_PROBES.email(new AbortController().signal)
    expect(String(fetched.mock.calls[0]![0])).toBe('http://127.0.0.1:8794/server')
    vi.stubEnv('NODE_ENV', 'production')
    await HEALTH_PROBES.email(new AbortController().signal)
    expect(String(fetched.mock.calls[1]![0])).toBe('https://api.postmarkapp.com/server')
  })

  it('the route is open, answers through the shared wrapper, is never kept by the framework, and sends nothing to anybody', () => {
    const route = code(read('apps/web/src/app/api/health/route.ts'))
    expect(route).toContain("export const dynamic = 'force-dynamic'")
    expect(route).toContain('const routeGET = jsonRoute(GET)')
    expect(route.indexOf('noStore()')).toBeLessThan(route.indexOf('readHealth()'))
    expect(route).not.toMatch(/requireTenant|requireAdmin|getUser|cookies\(/)
    const checks = code(read('apps/web/src/app/api/health/checks.ts'))
    expect(checks).not.toMatch(/method:\s*'(POST|PUT|PATCH|DELETE)'/)
    expect(checks).not.toMatch(/\.(insert|update|upsert|delete)\(/)
    expect(checks).not.toMatch(/sendEmail|\/email\b|enqueue|\/trigger|\/process/)
    expect(checks).not.toContain('CLOUDFLARE_WORKER_TOKEN')
  })
})

// ===========================================================================
describe('E2: every company the code sends data to is on the list', () => {
  const listed = new Set(SUB_PROCESSORS.map((p) => p.name))

  it('Anthropic, OpenAI, Expo and Sentry are on it, each with the words the two pages print', () => {
    for (const name of ['Anthropic', 'OpenAI', 'Expo', 'Sentry']) expect(listed.has(name), name).toBe(true)
    const line = (name: string) => subProcessorLine(SUB_PROCESSORS.find((p) => p.name === name)!)
    expect(line('Anthropic')).toBe('Anthropic: a second AI model that reads a request’s photos and words when the first is too busy to answer')
    expect(line('OpenAI')).toBe('OpenAI, on a call with the AI assistant, if we move its voice to this provider: hearing and answering the caller')
    expect(line('Expo')).toBe('Expo, for a business that turns on notifications in the mobile app: notifications to that phone, which can name a customer and an accepted price, delivered by Apple’s or Google’s notification service')
    expect(line('Sentry')).toBe('Sentry: technical reports of faults in our own software, with no photo or message in them and with email addresses and phone numbers removed')
    // the ones used only in some cases come after the ones always in use, and Meta is still last
    const firstSometimes = SUB_PROCESSORS.findIndex((p) => p.onlyFor)
    expect(SUB_PROCESSORS.slice(firstSometimes).every((p) => p.onlyFor)).toBe(true)
    expect(SUB_PROCESSORS[SUB_PROCESSORS.length - 1]!.name).toBe('Meta')
    // no bracket in any entry (the Privacy Policy prints each inside brackets), and no exclamation mark
    for (const p of SUB_PROCESSORS) expect(`${p.does} ${p.onlyFor ?? ''}`, p.name).not.toMatch(/[()!]/)
    // both pages print the list itself
    expect(read('apps/web/src/app/terms/page.tsx')).toContain('list: SUB_PROCESSORS.map(subProcessorLine)')
    expect(read('apps/web/src/app/privacy/page.tsx')).toContain('${subProcessorSentence()}')
  })

  it('each provider’s setting is named where the list says: the web app’s file, or the worker’s', () => {
    const web = read('apps/web/.env.example')
    const worker = read('apps/worker/wrangler.toml')
    for (const p of SUB_PROCESSORS) {
      const file = p.in === 'worker' ? worker : web
      expect(new RegExp(`(^|[^A-Z0-9_])${p.setting}([^A-Z0-9_]|$)`, 'm').test(file), `${p.name}: ${p.setting} in ${p.in ?? 'web'}`).toBe(true)
    }
    expect(SUB_PROCESSORS.find((p) => p.name === 'Anthropic')).toMatchObject({ setting: 'ANTHROPIC_API_KEY', in: 'worker' })
    // the code that proves each of the three the review found
    expect(read('apps/worker/src/ai/anthropic.ts')).toContain('new Anthropic({')
    expect(read('apps/web/src/lib/assistant/openai-live.ts')).toContain('api.openai.com')
    expect(read('packages/shared/src/push.ts')).toContain('exp.host')
  })

  it('every outside host written in the code is placed: with a provider on the list, or with the reason it is not one', () => {
    const roots = ['apps/web/src', 'apps/worker/src', 'packages/shared/src', 'packages/widget/src', 'apps/mobile/src', 'apps/mobile/app']
    const files = [...roots.flatMap((root) => walk(join(ROOT, root), (file) => /\.(ts|tsx|js|mjs)$/.test(file))), join(ROOT, 'scripts/indexnow-ping.mjs'), join(ROOT, 'apps/web/public/widget.js')].filter((file) => existsSync(file))
    expect(files.length).toBeGreaterThan(800)
    const found = new Map<string, string>()
    // T-230: the carriers' data cites, for each carrier, the page its forwarding codes came from (`source: '…'`): a
    // citation a person may read, never an address the code calls. That file asks nothing of anyone (proved here).
    const CITATIONS = join(ROOT, 'packages/shared/src/phone-carriers.ts')
    expect(readFileSync(CITATIONS, 'utf8')).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket/)
    for (const file of files) {
      const text = file === CITATIONS ? readFileSync(file, 'utf8').replace(/source: '[^']*'/g, "source: ''") : readFileSync(file, 'utf8')
      for (const match of text.matchAll(/(?:https?|wss?):\/\/([A-Za-z0-9.-]+\.[a-z]{2,})/g)) {
        const host = match[1]!.toLowerCase()
        if (!found.has(host)) found.set(host, relative(ROOT, file))
      }
    }
    // not outside at all: the standards' namespaces, made-up example hosts, a placeholder, and our own address
    const ours = (host: string) =>
      /(^|\.)(w3\.org|schema\.org|example\.(com|org|test)|localhost)$/.test(host) || host.startsWith('your-') || host === APP_DOMAIN || host.endsWith(`.${APP_DOMAIN}`)
    const outside = [...found.keys()].filter((host) => !ours(host)).sort()
    expect(outside.length).toBeGreaterThan(12)
    for (const host of outside) {
      const family = outboundHostFamily(host)
      expect(family, `${host} (in ${found.get(host)}) is not placed in OUTBOUND_HOSTS: name its provider there and in SUB_PROCESSORS, or say why it is not one`).toBeDefined()
      const placed = OUTBOUND_HOSTS[family!]!
      if ('provider' in placed) expect(listed.has(placed.provider), `${host}: ${placed.provider}`).toBe(true)
      else expect(placed.not.length, host).toBeGreaterThan(10)
    }
    // the families the review named, found by the walk itself
    for (const host of ['api.openai.com', 'exp.host', 'generativelanguage.googleapis.com', 'api.postmarkapp.com', 'docraptor.com', 'graph.facebook.com', 'challenges.cloudflare.com']) expect(outside, host).toContain(host)
    expect(outboundHostFamily('graph.facebook.com')).toBe('graph.facebook.com')
    expect(outboundHostFamily('business.facebook.com')).toBe('facebook.com')
    expect(outboundHostFamily('o1.ingest.us.sentry.io')).toBe('sentry.io')
    expect(outboundHostFamily('never-heard-of.example.net')).toBeUndefined()
    // every provider a host or a package points to exists, and every reason given is one of the written ones
    for (const placed of [...Object.values(OUTBOUND_HOSTS), ...Object.values(OUTBOUND_PACKAGES)]) if ('provider' in placed) expect(listed.has(placed.provider), placed.provider).toBe(true)
    expect(Object.keys(NOT_SUB_PROCESSORS)).toEqual(expect.arrayContaining(['META_PIXEL', 'META_CAPI', 'INDEXNOW', 'OPS_ALERT']))
  })

  it('every provider reached through its own package (web app, worker, mobile app) is placed too', () => {
    const looksOutside = /supabase|aws-sdk|upstash|vercel|stripe|anthropic|openai|sentry|google|twilio|postmark|sendgrid|resend|mailgun|notifications|firebase|segment|posthog|datadog|mixpanel|amplitude|bugsnag|logrocket|intercom|algolia|pusher|ably|redis|mongodb|planetscale|neon|clerk|auth0|docraptor/
    const seen: string[] = []
    for (const app of ['apps/web', 'apps/worker', 'apps/mobile']) {
      const manifest = JSON.parse(read(`${app}/package.json`)) as { dependencies?: Record<string, string> }
      for (const name of Object.keys(manifest.dependencies ?? {})) {
        if (!looksOutside.test(name)) continue
        seen.push(name)
        const placed = OUTBOUND_PACKAGES[name]
        expect(placed, `${name} (${app}) is not placed in OUTBOUND_PACKAGES`).toBeDefined()
        if (placed && 'provider' in placed) expect(listed.has(placed.provider), `${name}: ${placed.provider}`).toBe(true)
      }
    }
    for (const name of ['@supabase/supabase-js', '@upstash/redis', 'stripe', '@anthropic-ai/sdk', 'expo-notifications', '@aws-sdk/client-s3', '@vercel/analytics']) expect(seen, name).toContain(name)
    // no error tracker's own package was added: the sender is ours
    expect(seen.filter((name) => /sentry/.test(name))).toEqual([])
  })
})
