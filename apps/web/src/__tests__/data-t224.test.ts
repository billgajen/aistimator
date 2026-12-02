/**
 * T-224, the dashboard and database part:
 *   C2  the dashboard's pulse: every 20 seconds, one read of quotes.updated_at, the menu's numbers with it
 *   D1  indexes
 *   D2  /api/analytics and /api/admin/tenants: counted in the database, the same numbers
 *   D3  a quote's older PDFs are removed when a new one is made (the daily clean-up of unlinked uploads is T-221's)
 *   D4  one storage client per server instance; a quote's photos are signed together
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import path from 'path'
import { FREE_ALLOWANCE, isSetupTest, offeredPlans, quoteWasAccepted, quoteWasOpened, quoteWasSent } from '@qolumns/shared'
import { PULSE_INTERVAL_MS, PULSE_LATEST_QUOTES, PULSE_RETRY_MS, pulseStamp, type PulseParts } from '@/lib/dashboard-pulse'
import { analyticsMetrics, type AnalyticsQuoteRow } from '@/lib/analytics-metrics'
import { ADMIN_STAT_STATUSES, countByTenant, metricsFromCounts, readAnalyticsCounts, readQuoteCountsByTenant, readQuoteStatusStats, statusStatsFromCounts, statusStatsOfRows, tenantCountsFromRows } from '@/lib/quote-counts'
import { analyticsUsage } from '@/lib/analytics-usage'
import { OLD_PDF_MARGIN_MS, isQuotePdfKey, quotePdfKeyPrefix, quotePdfMadeAt, removeOldQuotePdfs } from '@/lib/quote-pdf'
import { UNLINKED_UPLOAD_HOURS, staleUploadCutoff } from '@/lib/stale-uploads'

const ROOT = path.resolve(__dirname, '../../../..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
/** A source file without its comments, for checks on what the code does */
const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const MIGRATION = read('supabase/migrations/00000000000063_t224.sql')
/** This part's SQL: what stands between its two markers */
const SQL = MIGRATION.slice(MIGRATION.indexOf('-- [T224-DATA-BEGIN]'), MIGRATION.indexOf('-- [T224-DATA-END]'))
/** The same with the comments taken out: what the database runs */
const SQL_RUN = SQL.replace(/^\s*--.*$/gm, '')

// ---------------------------------------------------------------------------------------------
// A database stand-in: every call is recorded, and `answer` says what comes back
// ---------------------------------------------------------------------------------------------
interface Call {
  table: string
  steps: Array<[string, ...unknown[]]>
}
type Answer = { data?: unknown; error?: unknown; count?: number | null }

function fakeDb(answer: (call: Call) => Answer | Promise<Answer>) {
  const calls: Call[] = []
  const builder = (call: Call): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') return (resolve: (value: Answer) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(answer(call)).then(resolve, reject)
          return (...args: unknown[]) => {
            call.steps.push([String(prop), ...args])
            return builder(call)
          }
        },
      }
    )
  const db = {
    from(table: string) {
      const call: Call = { table, steps: [] }
      calls.push(call)
      return builder(call)
    },
    rpc(name: string, args: unknown) {
      const call: Call = { table: `rpc:${name}`, steps: [['rpc', args]] }
      calls.push(call)
      return Promise.resolve(answer(call))
    },
  }
  return { db: db as never, calls }
}
const did = (call: Call, step: string) => call.steps.some(([name]) => name === step)
const argOf = (call: Call, step: string) => call.steps.find(([name]) => name === step)?.slice(1)

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.doUnmock('@/lib/current-tenant')
  vi.doUnmock('@/lib/support')
  vi.doUnmock('@/lib/assistant-open')
  vi.doUnmock('@/lib/auth-tenant')
  vi.doUnmock('@/lib/r2')
  vi.doUnmock('@/lib/small-photo-server')
  vi.doUnmock('@aws-sdk/client-s3')
  vi.doUnmock('@aws-sdk/s3-request-presigner')
  vi.resetModules()
})

// =============================================================================================
// C2. The pulse
// =============================================================================================
describe('T-224 C2: the stamp moves for everything it moved for before, and for nothing else', () => {
  const T = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, '0')}:00.000000+00:00`
  const quiet = (over: Partial<PulseParts> = {}): PulseParts => ({
    quotes: { count: 40, latest: [T(30), T(20), T(10)] },
    unfinished: { listed: 2, fresh: 1, lastActiveAt: T(5) },
    questions: 1,
    calls: { ended: 3, latest: T(1) },
    ...over,
  })
  const stamp = pulseStamp(quiet())

  it('nothing happened: the same stamp, whatever order the database answered in', () => {
    expect(pulseStamp(quiet())).toBe(stamp)
    expect(pulseStamp(quiet({ quotes: { count: 40, latest: [T(10), T(30), T(20)] } }))).toBe(stamp)
    expect(stamp).toMatch(/^[0-9a-f]{8}$/)
  })

  // Every event the pulse of T-204 noticed, as it now shows: a row of `quotes` that is new or
  // changed carries a later updated_at (the database sets it), so it is at the top of "latest".
  const events: Array<[string, PulseParts]> = [
    ['a new request (a new quote row)', quiet({ quotes: { count: 41, latest: [T(31), T(30), T(20), T(10)] } })],
    ['a quote priced (its status changed)', quiet({ quotes: { count: 40, latest: [T(32), T(30), T(20)] } })],
    ['a quote sent', quiet({ quotes: { count: 40, latest: [T(33), T(30), T(20)] } })],
    ['a quote opened by the customer', quiet({ quotes: { count: 40, latest: [T(34), T(30), T(20)] } })],
    ['a quote accepted', quiet({ quotes: { count: 40, latest: [T(35), T(30), T(20)] } })],
    ['a quote declined', quiet({ quotes: { count: 40, latest: [T(36), T(30), T(20)] } })],
    ['a quote edited (its version and last_amended_at change)', quiet({ quotes: { count: 40, latest: [T(37), T(30), T(20)] } })],
    ['the quote that changed last changes again', quiet({ quotes: { count: 40, latest: [T(38), T(20), T(10)] } })],
    ['a quote deleted (a setup test removed), none of the last-changed ones', quiet({ quotes: { count: 39, latest: [T(30), T(20), T(10)] } })],
    ['a change saved late: stamped before the newest one, so it lands under it', quiet({ quotes: { count: 40, latest: [T(30), T(25), T(20)] } })],
    ['a customer’s question (quote_feedback, pending)', quiet({ questions: 2 })],
    ['a question dealt with', quiet({ questions: 0 })],
    ['someone starts a request and does not finish', quiet({ unfinished: { listed: 3, fresh: 2, lastActiveAt: T(40) } })],
    ['the business looks at the unfinished requests', quiet({ unfinished: { listed: 2, fresh: 0, lastActiveAt: T(5) } })],
    ['an unfinished request moves on', quiet({ unfinished: { listed: 2, fresh: 1, lastActiveAt: T(41) } })],
    ['a call with the assistant ends', quiet({ calls: { ended: 4, latest: T(42) } })],
    ['a finished call changes (its status set by the business, its notes written)', quiet({ calls: { ended: 3, latest: T(43) } })],
  ]

  it.each(events)('%s moves it', (_name, parts) => {
    expect(pulseStamp(parts)).not.toBe(stamp)
  })

  it('no two of those give the same stamp', () => {
    expect(new Set(events.map(([, parts]) => pulseStamp(parts))).size).toBe(events.length)
  })

  it('a business the assistant is not open for has no calls in its stamp, and is still told about everything else', () => {
    const without = quiet({ calls: undefined })
    expect(pulseStamp(without)).toBe(pulseStamp(quiet({ calls: null })))
    expect(pulseStamp({ ...without, questions: 2 })).not.toBe(pulseStamp(without))
  })

  it('a business with no quotes at all has a stamp, and its first quote moves it', () => {
    const none = quiet({ quotes: { count: 0, latest: [] } })
    expect(pulseStamp(none)).toMatch(/^[0-9a-f]{8}$/)
    expect(pulseStamp(quiet({ quotes: { count: 1, latest: [T(50)] } }))).not.toBe(pulseStamp(none))
  })
})

describe('T-224 C2: the dashboard asks every 20 seconds', () => {
  it('20 seconds, not 5; a failed ask still waits longer', () => {
    expect(PULSE_INTERVAL_MS).toBe(20_000)
    expect(PULSE_RETRY_MS).toBeGreaterThan(PULSE_INTERVAL_MS)
  })

  it('the hook hands the whole answer to the menu, with the moment its question was asked', () => {
    const hook = code('apps/web/src/components/dashboard/LivePulse.tsx')
    expect(hook).toContain('export function useDashboardPulse(onAnswer?: (answer: PulseAnswer, askedAt: number) => void): void')
    expect(hook).toMatch(/const askedAt = performance\.now\(\)\s+try \{\s+const response = await fetch\('\/api\/quotes\/pulse', \{ cache: 'no-store' \}\)/)
    expect(hook).toContain('report.current?.(answer, askedAt)')
    expect(hook).toContain('let wait = PULSE_INTERVAL_MS')
  })
})

describe('T-224 C2: the pulse route', () => {
  const T1 = '2026-12-01T10:30:00.123456+00:00'
  const T0 = '2026-12-01T09:00:00.000000+00:00'

  /** The route, with a stand-in for the session and the database */
  async function pulseWith(opts: { answer: (call: Call) => Answer; signedIn?: boolean; assistant?: boolean; unread?: number | Error }) {
    // each ask loads the route afresh, with this ask's stand-ins
    vi.resetModules()
    const { db, calls } = fakeDb(opts.answer)
    const currentTenant = vi.fn(async () =>
      opts.signedIn === false
        ? { ok: false, response: new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 }) }
        : { ok: true, supabase: db, tenantId: 'tnt_a' }
    )
    vi.doMock('@/lib/current-tenant', () => ({ currentTenant }))
    vi.doMock('@/lib/assistant-open', () => ({ assistantOpen: () => opts.assistant === true }))
    vi.doMock('@/lib/support', () => ({
      unreadReplies: async () => {
        if (opts.unread instanceof Error) throw opts.unread
        return opts.unread ?? 0
      },
    }))
    const { GET } = await import('@/app/api/quotes/pulse/route')
    const response = (await (GET as unknown as () => Promise<Response>)()) as Response
    return { response, body: (await response.json()) as Record<string, unknown>, calls, currentTenant }
  }

  const rows = (over: { latest?: string[]; count?: number; leads?: unknown[]; questions?: number; calls?: { at: string | null; count: number } | 'fail'; quotesFail?: boolean } = {}) => (call: Call): Answer => {
    if (call.table === 'quotes') return over.quotesFail ? { data: null, error: { code: 'X' } } : { data: (over.latest ?? [T1, T0]).map((updated_at) => ({ updated_at })), count: over.count ?? 2, error: null }
    if (call.table === 'request_leads') return { data: over.leads ?? [], error: null }
    if (call.table === 'quote_feedback') return { count: over.questions ?? 0, error: null }
    if (call.table === 'assistant_calls') return over.calls === 'fail' ? { data: null, error: { code: 'X' } } : { data: over.calls?.at ? [{ updated_at: over.calls.at }] : [], count: over.calls?.count ?? 0, error: null }
    return { data: null, error: null }
  }

  it('asks about quotes ONCE: the business’s own, by updated_at, newest first, a handful of rows and the count', async () => {
    const { response, calls } = await pulseWith({ answer: rows() })
    expect(response.status).toBe(200)
    const quotes = calls.filter((call) => call.table === 'quotes')
    expect(quotes).toHaveLength(1)
    expect(argOf(quotes[0]!, 'select')).toEqual(['updated_at', { count: 'exact' }])
    expect(argOf(quotes[0]!, 'eq')).toEqual(['tenant_id', 'tnt_a'])
    expect(argOf(quotes[0]!, 'order')).toEqual(['updated_at', { ascending: false }])
    expect(argOf(quotes[0]!, 'limit')).toEqual([PULSE_LATEST_QUOTES])
    // no five-column OR any more, and no status list
    expect(did(quotes[0]!, 'or')).toBe(false)
  })

  it('the session is checked once, by the route itself, and a signed-out ask gets its 401', async () => {
    const signedIn = await pulseWith({ answer: rows() })
    expect(signedIn.currentTenant).toHaveBeenCalledTimes(1)
    const signedOut = await pulseWith({ answer: rows(), signedIn: false })
    expect(signedOut.response.status).toBe(401)
    expect(signedOut.calls).toHaveLength(0)
    const route = code('apps/web/src/app/api/quotes/pulse/route.ts')
    expect(route.match(/currentTenant\(\)/g)).toHaveLength(1)
    expect(route).not.toMatch(/auth\.getUser|createAdminClient|createClient\(/)
  })

  it('answers the stamp and the menu’s two numbers, and nothing else: no quote, name or figure', async () => {
    const leads = [{ id: 'led_1', service_id: 'svc_a', customer_email: 'a@example.com', customer_phone: null, progress: 'details', created_at: T0, updated_at: T0, seen_at: null }]
    const { body, response } = await pulseWith({ answer: rows({ leads }), unread: 2 })
    expect(Object.keys(body).sort()).toEqual(['helpUnread', 'newUnfinished', 'stamp'])
    expect(body.stamp).toMatch(/^[0-9a-f]{8}$/)
    expect(body.newUnfinished).toBe(1)
    expect(body.helpUnread).toBe(2)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })

  it('quiet stays quiet; a changed quote, a new quote, a deleted quote and a question each move the stamp', async () => {
    const quiet = (await pulseWith({ answer: rows() })).body.stamp
    expect((await pulseWith({ answer: rows() })).body.stamp).toBe(quiet)
    const moved = [
      rows({ latest: ['2026-12-01T10:31:00.000000+00:00', T0] }),
      rows({ latest: ['2026-12-01T10:32:00.000000+00:00', T1, T0], count: 3 }),
      rows({ latest: [T1], count: 1 }),
      rows({ questions: 1 }),
    ]
    const stamps = []
    for (const answer of moved) stamps.push((await pulseWith({ answer })).body.stamp)
    for (const other of stamps) expect(other).not.toBe(quiet)
    expect(new Set(stamps).size).toBe(stamps.length)
  })

  it('finished calls are asked about only for a business the assistant is open for, and a call still under way is never read', async () => {
    const closed = await pulseWith({ answer: rows() })
    expect(closed.calls.some((call) => call.table === 'assistant_calls')).toBe(false)
    const open = await pulseWith({ answer: rows({ calls: { at: T0, count: 1 } }), assistant: true })
    const asked = open.calls.filter((call) => call.table === 'assistant_calls')
    expect(asked).toHaveLength(1)
    expect(asked[0]!.steps.filter(([name]) => name === 'eq').map((step) => step.slice(1))).toEqual([['tenant_id', 'tnt_a'], ['status', 'ended']])
    expect(argOf(asked[0]!, 'select')).toEqual(['updated_at', { count: 'exact' }])
    // a call that ended moves the stamp
    const later = await pulseWith({ answer: rows({ calls: { at: T1, count: 2 } }), assistant: true })
    expect(later.body.stamp).not.toBe(open.body.stamp)
  })

  it('a failed read of quotes is the error it was; a failed count is "none" and never stops the answer', async () => {
    const failed = await pulseWith({ answer: rows({ quotesFail: true }) })
    expect(failed.response.status).toBe(500)
    expect(failed.body).toEqual({ error: { code: 'DB_ERROR', message: 'Failed to load' } })
    const noDot = await pulseWith({ answer: rows(), unread: new Error('down') })
    expect(noDot.response.status).toBe(200)
    expect(noDot.body.helpUnread).toBe(0)
    const noCalls = await pulseWith({ answer: rows({ calls: 'fail' }), assistant: true })
    expect(noCalls.response.status).toBe(200)
  })
})

describe('T-224 C2: the menu’s numbers come from the pulse, plus one read when the dashboard loads', () => {
  const layout = code('apps/web/src/app/(dashboard)/layout.tsx')

  it('nothing is fetched because the address changed (a click in the menu)', () => {
    // the one effect that reads the menu and the Help dot runs once: its only dependency is the stable reader
    expect(layout).toMatch(/useEffect\(\(\) => \{\s+loadMenu\(\)\s+const askedAt = performance\.now\(\)\s+fetch\('\/api\/support\/unread'\)[\s\S]{0,400}\}, \[loadMenu\]\)/)
    expect(layout.match(/fetch\(/g)).toHaveLength(2)
    expect(layout.match(/fetch\('\/api\/leads\/new-count'\)/g)).toHaveLength(1)
    expect(layout.match(/fetch\('\/api\/support\/unread'\)/g)).toHaveLength(1)
    // `loadMenu` itself depends on nothing, so it is the same function for the life of the layout
    expect(layout).toMatch(/const loadMenu = useCallback\(\(\) => \{[\s\S]*?\n {2}\}, \[\]\)/)
    // no effect of the layout depends on the address any more
    expect(layout).not.toMatch(/\}, \[[^\]]*pathname[^\]]*\]\)/)
  })

  it('the Unfinished badge and the Help dot are set from every answer of the pulse', () => {
    expect(layout).toContain('setNewUnfinished(answer.newUnfinished)')
    expect(layout).toContain('setHelpUnread(answer.helpUnread)')
  })

  it('a page that changes a number still says so, and the menu reads again at once', () => {
    expect(layout).toContain('window.addEventListener(UNFINISHED_CHANGED_EVENT, changedHere)')
    expect(layout).toContain("window.addEventListener('assistant-calls-changed', changedHere)")
    expect(layout).toContain('<HelpPanel open={helpOpen} initial={helpAt} pathname={pathname} onClose={closeHelp} onUnread={onHelpUnread} />')
  })

  it('an answer that was on its way before the business changed a number does not put the old number back', () => {
    expect(layout).toContain('askedAt >= menuTouchedAt.current')
    expect(layout).toContain('askedAt >= helpTouchedAt.current')
    expect(layout).toMatch(/const changedHere = \(\) => \{\s+menuTouchedAt\.current = performance\.now\(\)\s+loadMenu\(\)/)
    // and of two reads of the menu, only the later one's answer is used
    expect(layout).toContain('if (read !== menuRead.current) return')
  })

  it('when the pulse says something changed, the menu reads its numbers once (the assistant’s New count among them)', () => {
    expect(layout).toContain('useDashboardChanged(loadMenu)')
  })

  it('a read of the menu that failed on load is tried again when the pulse is answered, until it has worked once, and never beside a read on its way', () => {
    expect(layout).toContain('if (json) menuKnown.current = true')
    expect(layout).toContain('if (!menuKnown.current && menuReading.current === 0) loadMenu()')
    expect(layout).toMatch(/menuReading\.current \+= 1\s+fetch\('\/api\/leads\/new-count'\)[\s\S]*?\.finally\(\(\) => \{\s+menuReading\.current -= 1/)
  })

  it('the two older addresses still answer in the shapes they had', () => {
    const count = code('apps/web/src/app/api/leads/new-count/route.ts')
    expect(count).toContain('return NextResponse.json({ count, ...(calendarOpen(auth.tenantId) && { calendar: true }), ...(assistantOpen(auth.tenantId) && { assistant: true, assistantNew }) })')
    const unread = code('apps/web/src/app/api/support/unread/route.ts')
    expect(unread).toContain('return NextResponse.json({ count: await unreadReplies(auth.supabase, auth.tenantId) })')
  })

  it('the phone app uses none of the three addresses (checked when this was built; a use added later must be kept working)', () => {
    const dir = path.join(ROOT, 'apps/mobile')
    if (!existsSync(dir)) return
    const hits: string[] = []
    const walk = (folder: string) => {
      for (const name of readdirSync(folder)) {
        if (name === 'node_modules' || name.startsWith('.') || name === 'ios' || name === 'android' || name === 'dist') continue
        const full = path.join(folder, name)
        if (statSync(full).isDirectory()) walk(full)
        else if (/\.(ts|tsx|js|json)$/.test(name) && /quotes\/pulse|leads\/new-count|support\/unread/.test(readFileSync(full, 'utf8'))) hits.push(path.relative(ROOT, full))
      }
    }
    walk(dir)
    expect(hits).toEqual([])
  })
})

describe('T-224 C2: quotes.updated_at in the migration', () => {
  const at = (text: string) => {
    const index = SQL_RUN.indexOf(text)
    expect(index, text).toBeGreaterThan(-1)
    return index
  }

  it('the order: the column, the fill of existing rows, the default, then the trigger, then the index', () => {
    const column = at('ALTER TABLE public.quotes ADD COLUMN updated_at TIMESTAMPTZ;')
    const fill = at('UPDATE public.quotes')
    const byDefault = at('ALTER TABLE public.quotes ALTER COLUMN updated_at SET DEFAULT NOW();')
    const trigger = at('CREATE TRIGGER quotes_touch_updated_at')
    const index = at('CREATE INDEX IF NOT EXISTS idx_quotes_tenant_updated_at ON quotes (tenant_id, updated_at DESC);')
    expect(column).toBeLessThan(fill)
    expect(fill).toBeLessThan(byDefault)
    expect(byDefault).toBeLessThan(trigger)
    expect(trigger).toBeLessThan(index)
  })

  it('safe to run twice: the column and the fill happen only while the column is not there, in one statement', () => {
    const block = SQL_RUN.slice(SQL_RUN.indexOf('DO $$'), SQL_RUN.indexOf('$$;', SQL_RUN.indexOf('DO $$')))
    expect(block).toMatch(/IF NOT EXISTS \(\s+SELECT 1 FROM information_schema\.columns\s+WHERE table_schema = 'public' AND table_name = 'quotes' AND column_name = 'updated_at'\s+\) THEN/)
    for (const inside of ['ADD COLUMN updated_at', 'UPDATE public.quotes', 'SET DEFAULT NOW()']) expect(block, inside).toContain(inside)
    // the fill is nowhere else: with the trigger in place it would stamp every quote "now"
    expect(SQL_RUN.match(/UPDATE public\.quotes/g)).toHaveLength(1)
    expect(SQL_RUN).toContain('DROP TRIGGER IF EXISTS quotes_touch_updated_at ON quotes;')
    expect(SQL_RUN).toContain('CREATE OR REPLACE FUNCTION public.quotes_touch_updated_at()')
  })

  it('an existing quote is given the time it last really changed: the latest of its own event times, never "now"', () => {
    const fill = SQL_RUN.slice(SQL_RUN.indexOf('UPDATE public.quotes'), SQL_RUN.indexOf('ALTER TABLE public.quotes ALTER COLUMN'))
    const greatest = /GREATEST\(([^)]*)\)/.exec(fill)?.[1]?.split(',').map((name) => name.trim()) ?? []
    // the times the pulse of T-204 read, and the ones lib/won.ts filters on
    for (const column of ['created_at', 'sent_at', 'viewed_at', 'accepted_at', 'declined_at', 'last_amended_at']) expect(greatest, column).toContain(column)
    // every one of them is a column of `quotes` that says when something happened
    const known = ['created_at', 'sent_at', 'viewed_at', 'accepted_at', 'paid_at', 'declined_at', 'last_amended_at', 'approved_at', 'reminder_sent_at', 'final_invoice_recorded_at']
    expect([...greatest].sort()).toEqual([...known].sort())
    // a link's expiry is in the future: it is not something that happened
    expect(greatest).not.toContain('token_expires_at')
    // never later than the moment of the migration, and no row is left without a time (created_at is never NULL)
    expect(fill).toMatch(/SET updated_at = LEAST\(\s+NOW\(\),\s+GREATEST\(/)
    expect(fill).not.toMatch(/WHERE/)
  })

  it('the database alone says when: every new row and every change is stamped, whatever the caller sent', () => {
    const fn = SQL_RUN.slice(SQL_RUN.indexOf('CREATE OR REPLACE FUNCTION public.quotes_touch_updated_at()'), SQL_RUN.indexOf('DROP TRIGGER IF EXISTS quotes_touch_updated_at'))
    expect(fn).toMatch(/BEGIN\s+NEW\.updated_at := clock_timestamp\(\);\s+RETURN NEW;\s+END;/)
    expect(fn).toContain('SET search_path = public')
    // no condition on who asks or on what was sent: a client's own value never survives
    expect(fn).not.toMatch(/\bIF\b|auth\.|OLD\./)
    expect(SQL_RUN).toMatch(/CREATE TRIGGER quotes_touch_updated_at\s+BEFORE INSERT OR UPDATE ON quotes\s+FOR EACH ROW EXECUTE FUNCTION quotes_touch_updated_at\(\);/)
  })

  it('it does not fight migration 60’s guard: the guard does not look at updated_at, and runs first', () => {
    const guard = read('supabase/migrations/00000000000060_t221_server_only_writes.sql')
    const body = guard.slice(guard.indexOf('CREATE OR REPLACE FUNCTION quotes_system_guard()'), guard.indexOf('DROP TRIGGER IF EXISTS quotes_system_guard'))
    expect(body).not.toContain('updated_at')
    // BEFORE triggers of one table run in the order of their names: the guard, then the stamp
    const names = ['quotes_inherit_demo', 'quotes_keep_link_tokens', 'quotes_system_guard', 'quotes_touch_updated_at', 'quotes_vision_stage_guard']
    expect([...names].sort()).toEqual(names)
    // the one trigger named after the stamp (part 1 of the same migration) is on its own column, and only refuses or lets through
    const visionGuard = MIGRATION.slice(MIGRATION.indexOf('CREATE OR REPLACE FUNCTION public.quotes_vision_stage_guard()'), MIGRATION.indexOf('-- [T224-WORKER-END]'))
    if (visionGuard.length > 0) {
      expect(visionGuard).not.toMatch(/NEW\.\w+\s*:?=/)
      expect(visionGuard).toContain('BEFORE UPDATE OF vision_stage_json ON quotes')
    }
    // and nothing in this part touches the guard or the other triggers
    expect(SQL_RUN).not.toMatch(/quotes_system_guard|quotes_keep_link_tokens|quotes_inherit_demo|quotes_invalidate_approval_links|quotes_vision_stage_guard/)
  })

  it('additive only: nothing is dropped but this part’s own trigger, and nothing is re-typed or made NOT NULL', () => {
    expect(SQL_RUN.match(/\bDROP\b[^;]*;/g)).toEqual(['DROP TRIGGER IF EXISTS quotes_touch_updated_at ON quotes;'])
    expect(SQL_RUN).not.toMatch(/SET NOT NULL|TIMESTAMPTZ NOT NULL|ALTER COLUMN \w+ TYPE|RENAME|TRUNCATE|DELETE FROM/)
  })
})

// =============================================================================================
// D1. Indexes
// =============================================================================================
describe('T-224 D1: the indexes', () => {
  it('each is there, made the plain way (a migration runs in a transaction)', () => {
    for (const index of [
      'CREATE INDEX IF NOT EXISTS idx_quotes_tenant_updated_at ON quotes (tenant_id, updated_at DESC);',
      'CREATE INDEX IF NOT EXISTS idx_quote_requests_tenant_customer_email ON quote_requests (tenant_id, customer_email);',
      'CREATE INDEX IF NOT EXISTS idx_services_tenant_active ON services (tenant_id) WHERE active;',
      "CREATE INDEX IF NOT EXISTS assistant_calls_ended_updated_idx ON assistant_calls (tenant_id, updated_at DESC) WHERE status = 'ended';",
    ]) {
      expect(SQL_RUN, index).toContain(index)
    }
    expect(SQL_RUN).not.toMatch(/CONCURRENTLY/i)
    expect(SQL_RUN.match(/CREATE INDEX /g)).toHaveLength(4)
    expect(SQL_RUN.match(/CREATE INDEX IF NOT EXISTS /g)).toHaveLength(4)
  })

  it('the columns and values are the real ones', () => {
    const core = read('supabase/migrations/00000000000002_core_schema.sql')
    // services.active is a boolean: "switched on" is `active`, with no value to compare
    expect(core).toMatch(/CREATE TABLE services \([\s\S]*?\bactive BOOLEAN/)
    // the worker's "has this customer asked before?" is by email and business
    const triage = read('apps/worker/src/agents/triage.ts')
    expect(triage).toMatch(/\.from\('quote_requests'\)[\s\S]{0,160}\.eq\('customer_email', customerEmail\)\s+\.eq\('tenant_id', tenantId\)/)
  })

  it('a business’s pending questions were indexed already (migration 17), so no second index is made', () => {
    expect(read('supabase/migrations/00000000000017_quote_amendments.sql')).toContain("CREATE INDEX IF NOT EXISTS idx_quote_feedback_status ON quote_feedback(tenant_id, status) WHERE status = 'pending';")
    expect(SQL_RUN).not.toMatch(/ON quote_feedback/)
    // and 'pending' is the value the pulse asks for
    expect(read('apps/web/src/app/api/quotes/pulse/route.ts')).toContain(".from('quote_feedback').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('status', 'pending')")
  })
})

// =============================================================================================
// D2. Grouped counts: the same numbers
// =============================================================================================
const STATUSES = ['queued', 'generating', 'pending_review', 'awaiting_clarification', 'sent', 'viewed', 'feedback_received', 'revised', 'accepted', 'declined', 'paid', 'expired', 'failed']

/** One function of this part, as the database runs it */
function sqlFunction(name: string): string {
  const start = SQL_RUN.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  expect(start, name).toBeGreaterThan(-1)
  return SQL_RUN.slice(start, SQL_RUN.indexOf('GRANT EXECUTE', start))
}

/**
 * The analytics function's own definition, read out of the migration's text and run on rows here:
 * each `count(*) FILTER (WHERE …)` is "this column is set, or the status is one of these", and the
 * WHERE says which rows are counted at all. If the SQL is edited, this reads the edit.
 */
function sqlAnalyticsDefinition() {
  const body = sqlFunction('quote_analytics_counts')
  const filters = [...body.matchAll(/count\(\*\) FILTER \(WHERE ((?:q\.(\w+) IS NOT NULL OR )?q\.status::TEXT IN \(([^)]*)\))\)/g)].map((m) => ({
    column: m[2] as 'sent_at' | 'viewed_at' | undefined,
    statuses: m[3]!.split(',').map((s) => s.trim().replace(/^'|'$/g, '')),
  }))
  const where = /FROM quotes q\s+WHERE ([\s\S]*?)\$\$/.exec(body)?.[1]?.replace(/\s+/g, ' ').trim()
  const selected = /SELECT\s+([\s\S]*?)\s+FROM quotes q/.exec(body)?.[1] ?? ''
  return { filters, where, firstIsCountAll: /^count\(\*\),/.test(selected.trim()), counts: (selected.match(/count\(\*\)/g) ?? []).length }
}

type MadeUpRow = { tenant_id: string; status: string; is_test: boolean | null; sent_at: string | null; viewed_at: string | null; accepted_at: string | null }

/** Made-up quotes: every status, as a setup test or not, with and without a sent time and an opened time */
function madeUpRows(tenantId = 'tnt_a'): MadeUpRow[] {
  const rows: MadeUpRow[] = []
  for (const status of [...STATUSES, 'a_status_added_later']) {
    for (const is_test of [false, true, null]) {
      for (const sent_at of [null, '2026-11-01T10:00:00Z']) {
        for (const viewed_at of [null, '2026-11-02T10:00:00Z']) {
          rows.push({ tenant_id: tenantId, status, is_test, sent_at, viewed_at, accepted_at: status === 'accepted' ? '2026-11-03T10:00:00Z' : null })
        }
      }
    }
  }
  return rows
}

/** What the database's function answers for these rows, by its own definition */
function sqlAnalyticsOn(rows: MadeUpRow[], tenantId: string) {
  const def = sqlAnalyticsDefinition()
  const counted = rows.filter((row) => row.tenant_id === tenantId && row.is_test !== true)
  const by = def.filters.map((filter) => counted.filter((row) => (filter.column ? row[filter.column] !== null : false) || filter.statuses.includes(row.status)).length)
  return { total_quotes: counted.length, quotes_sent: by[0], quotes_viewed: by[1], quotes_accepted: by[2], quotes_paid: by[3] }
}

describe('T-224 D2: the Analytics figures are counted in the database, and are the same figures', () => {
  it('the function is the shape this test reads: a count of everything, then four filtered counts, of one business, setup tests left out', () => {
    const def = sqlAnalyticsDefinition()
    expect(def.counts).toBe(5)
    expect(def.firstIsCountAll).toBe(true)
    expect(def.filters.map((f) => f.column)).toEqual(['sent_at', 'viewed_at', undefined, undefined])
    expect(def.where).toBe('q.tenant_id = p_tenant_id AND q.is_test IS NOT TRUE')
    expect(sqlFunction('quote_analytics_counts')).toContain('RETURNS TABLE (total_quotes BIGINT, quotes_sent BIGINT, quotes_viewed BIGINT, quotes_accepted BIGINT, quotes_paid BIGINT)')
  })

  it('its status lists are the shared rule’s, status by status (packages/shared/src/quote-outcomes.ts)', () => {
    const [sent, opened, accepted, paid] = sqlAnalyticsDefinition().filters
    for (const status of [...STATUSES, 'a_status_added_later']) {
      expect(sent!.statuses.includes(status), `sent: ${status}`).toBe(quoteWasSent({ status }))
      expect(opened!.statuses.includes(status), `opened: ${status}`).toBe(quoteWasOpened({ status }))
      expect(accepted!.statuses.includes(status), `accepted: ${status}`).toBe(quoteWasAccepted({ status }))
      expect(paid!.statuses.includes(status), `paid: ${status}`).toBe(status === 'paid')
    }
    // every status it names is a real one
    for (const filter of [sent!, opened!, accepted!, paid!]) for (const status of filter.statuses) expect(STATUSES, status).toContain(status)
    // "left out" means the same thing: only a row marked as a test (NULL is not a test, in SQL and in the old code)
    expect(isSetupTest({ is_test: null })).toBe(false)
    expect(isSetupTest({ is_test: true })).toBe(true)
  })

  it('on a table of made-up quotes (every status, test or not, with and without each time) it gives what the old counting gave', () => {
    const rows = madeUpRows()
    expect(rows.length).toBe(14 * 3 * 2 * 2)
    expect(metricsFromCounts(sqlAnalyticsOn(rows, 'tnt_a'))).toEqual(analyticsMetrics(rows as AnalyticsQuoteRow[]))
    // and the figures are not trivially zero
    expect(analyticsMetrics(rows as AnalyticsQuoteRow[])).toMatchObject({ totalQuotes: 14 * 2 * 4 })
    expect(analyticsMetrics(rows as AnalyticsQuoteRow[]).quotesSent).toBeGreaterThan(0)
  })

  it('…and on every status by itself, every single row by itself, and no rows at all', () => {
    const rows = madeUpRows()
    for (const status of [...STATUSES, 'a_status_added_later']) {
      const only = rows.filter((row) => row.status === status)
      expect(metricsFromCounts(sqlAnalyticsOn(only, 'tnt_a')), status).toEqual(analyticsMetrics(only as AnalyticsQuoteRow[]))
    }
    for (const row of rows) expect(metricsFromCounts(sqlAnalyticsOn([row], 'tnt_a')), JSON.stringify(row)).toEqual(analyticsMetrics([row] as AnalyticsQuoteRow[]))
    expect(metricsFromCounts(sqlAnalyticsOn([], 'tnt_a'))).toEqual(analyticsMetrics([]))
    expect(metricsFromCounts(null)).toEqual(analyticsMetrics(null))
  })

  it('another business’s quotes are in none of it', () => {
    const mine = madeUpRows('tnt_a')
    const both = [...mine, ...madeUpRows('tnt_b')]
    expect(sqlAnalyticsOn(both, 'tnt_a')).toEqual(sqlAnalyticsOn(mine, 'tnt_a'))
  })

  it('the rate is worked out from the counts as before: accepted ÷ sent, to a whole per cent, 0 with nothing sent', () => {
    expect(metricsFromCounts({ total_quotes: 9, quotes_sent: 3, quotes_viewed: 2, quotes_accepted: 1, quotes_paid: 0 })).toEqual({ totalQuotes: 9, quotesSent: 3, quotesViewed: 2, quotesAccepted: 1, quotesPaid: 0, conversionRate: 33 })
    expect(metricsFromCounts({ total_quotes: 2, quotes_sent: 0, quotes_accepted: 0 }).conversionRate).toBe(0)
    // a large count may arrive as text; anything that is not a count is 0
    expect(metricsFromCounts({ total_quotes: '12', quotes_sent: '8', quotes_viewed: null, quotes_accepted: 'x', quotes_paid: -1 })).toEqual({ totalQuotes: 12, quotesSent: 8, quotesViewed: 0, quotesAccepted: 0, quotesPaid: 0, conversionRate: 0 })
  })

  it('the route asks the database once for the figures, for the business the session belongs to; a failed ask is the error it was', async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ total_quotes: 4, quotes_sent: 2, quotes_viewed: 1, quotes_accepted: 1, quotes_paid: 0 }], error: null }))
    expect(await readAnalyticsCounts(db, 'tnt_a')).toEqual({ totalQuotes: 4, quotesSent: 2, quotesViewed: 1, quotesAccepted: 1, quotesPaid: 0, conversionRate: 50 })
    expect(calls).toEqual([{ table: 'rpc:quote_analytics_counts', steps: [['rpc', { p_tenant_id: 'tnt_a' }]] }])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await readAnalyticsCounts(fakeDb(() => ({ data: null, error: { code: '42883', message: 'no such function' } })).db, 'tnt_a')).toBeNull()

    const route = code('apps/web/src/app/api/analytics/route.ts')
    expect(route).toContain('const metrics = await readAnalyticsCounts(createAdminClient(), tenantId)')
    expect(route).toMatch(/if \(!metrics\) \{\s+return NextResponse\.json\(\s+\{ error: \{ code: 'DB_ERROR', message: 'Failed to fetch quotes' \} \},\s+\{ status: 500 \}/)
    // the business is the session's own, never something the browser sent
    expect(route).toContain('const tenantId = profile.tenant_id')
    expect(route).not.toMatch(/searchParams|request\.json|request\.url/)
    // no quote row is read here any more
    expect(route).not.toContain(".from('quotes')")
    // the server's own client in a GET route: told to read fresh, before it reads
    expect(route.indexOf('noStore()')).toBeGreaterThan(0)
    expect(route.indexOf('noStore()')).toBeLessThan(route.indexOf('readAnalyticsCounts('))
  })
})

describe('T-224 D2: /api/analytics reads each table once, and its limit is the one enforcement uses', () => {
  it('subscriptions once, usage_counters once', () => {
    const route = code('apps/web/src/app/api/analytics/route.ts')
    expect(route.match(/\.from\('subscriptions'\)/g)).toHaveLength(1)
    expect(route.match(/\.from\('usage_counters'\)/g)).toHaveLength(1)
    expect(route).not.toContain('checkPlanLimit(')
    expect(route).toContain('usage: analyticsUsage({')
  })

  /** The rows a business has, answered to `checkPlanLimit` the way the database would */
  const usageDb = (facts: { subscription: Record<string, unknown> | null; rows: Array<Record<string, unknown>>; region: string | null }) =>
    fakeDb((call) => {
      if (call.table === 'subscriptions') return { data: facts.subscription, error: null }
      if (call.table === 'usage_counters') return { data: facts.rows, error: null }
      if (call.table === 'tenants') return { data: { region: facts.region, suspended_at: null }, error: null }
      return { data: null, error: null }
    }).db

  it('on the same rows, `analyticsUsage` gives the numbers `checkPlanLimit` gives: every plan, every subscription status, with and without a plan', async () => {
    const { checkPlanLimit } = await import('@/lib/plan-limits')
    const { getCurrentPeriod } = await import('@/lib/usage')
    const period = getCurrentPeriod()
    const rows = [
      { period_yyyymm: '202001', estimates_created: 4, plan_estimates_created: 0, estimates_sent: 3 },
      { period_yyyymm: '202002', estimates_created: 150, plan_estimates_created: 150, estimates_sent: 140 },
      { period_yyyymm: period, estimates_created: 12, plan_estimates_created: 9, estimates_sent: 7 },
    ]
    const plans = offeredPlans()
    expect(plans.length).toBeGreaterThan(0)
    const subscriptions: Array<Record<string, unknown> | null> = [null, { plan_id: 'a_plan_that_does_not_exist', status: 'active' }]
    for (const plan of plans) for (const status of ['active', 'trialing', 'past_due', 'canceled', 'unpaid', 'incomplete']) subscriptions.push({ plan_id: plan.id, status, stripe_customer_id: 'cus_1' })
    let compared = 0
    for (const subscription of subscriptions) {
      for (const region of [...Object.keys(FREE_ALLOWANCE), null]) {
        for (const usageRows of [rows, [], rows.slice(0, 2)]) {
          const limit = await checkPlanLimit(usageDb({ subscription, rows: usageRows, region }), 'tnt_a')
          const usage = analyticsUsage({ subscription, usageRows, region, period })
          const where = JSON.stringify({ subscription, region, months: usageRows.length })
          // what the route answered before, from `checkPlanLimit`
          expect(usage.estimatesCreated, where).toBe(limit.used)
          expect(usage.planLimit, where).toBe(limit.unlimited ? 0 : limit.limit)
          expect(usage.per, where).toBe(limit.per)
          expect(usage.periodYYYYMM).toBe(period)
          compared += 1
        }
      }
    }
    expect(compared).toBeGreaterThan(50)
  })

  it('the plan’s name and this month’s sent count are what the route answered before', () => {
    const plan = offeredPlans()[0]!
    const period = '202612'
    const rows = [{ period_yyyymm: '202611', estimates_created: 5, estimates_sent: 4 }, { period_yyyymm: period, estimates_created: 3, estimates_sent: 2 }]
    for (const status of ['active', 'trialing', 'past_due']) expect(analyticsUsage({ subscription: { plan_id: plan.id, status }, usageRows: rows, region: 'US', period }).planName).toBe(plan.name)
    for (const status of ['canceled', 'unpaid', null]) expect(analyticsUsage({ subscription: { plan_id: plan.id, status }, usageRows: rows, region: 'US', period }).planName).toBe('Free')
    expect(analyticsUsage({ subscription: null, usageRows: rows, region: 'US', period })).toMatchObject({ planName: 'Free', estimatesSent: 2, periodYYYYMM: period })
    expect(analyticsUsage({ subscription: null, usageRows: [], region: 'US', period }).estimatesSent).toBe(0)
    expect(analyticsUsage({ subscription: null, usageRows: null, region: undefined, period }).estimatesSent).toBe(0)
  })
})

describe('T-224 D2: the platform owner’s pages count in the database, and show the same numbers', () => {
  const quotes = [
    ...madeUpRows('tnt_a'),
    ...madeUpRows('tnt_b').slice(0, 7),
    { tenant_id: 'tnt_c', status: 'sent', is_test: true, sent_at: null, viewed_at: null, accepted_at: null },
  ]
  /** GROUP BY, as the database does it */
  const groupBy = <K extends string>(rows: MadeUpRow[], key: (row: MadeUpRow) => K) => {
    const by = new Map<K, number>()
    for (const row of rows) by.set(key(row), (by.get(key(row)) ?? 0) + 1)
    return by
  }

  it('the list: the function counts every quote of each listed business, with no other condition', () => {
    const body = sqlFunction('quote_counts_for_tenants')
    expect(body.replace(/\s+/g, ' ')).toContain('SELECT q.tenant_id, count(*) FROM quotes q WHERE q.tenant_id = ANY (p_tenant_ids) GROUP BY q.tenant_id $$')
    expect(body).not.toMatch(/is_test|is_demo|status/)
  })

  it('the list: on made-up quotes of three businesses (tests among them) the numbers are the old ones; a business with none shows 0', () => {
    const listed = ['tnt_a', 'tnt_b', 'tnt_c', 'tnt_none']
    const old = countByTenant(quotes.filter((row) => listed.includes(row.tenant_id)))
    const grouped = [...groupBy(quotes.filter((row) => listed.includes(row.tenant_id)), (row) => row.tenant_id)].map(([tenant_id, n]) => ({ tenant_id, quotes: n }))
    expect(tenantCountsFromRows(grouped)).toEqual(old)
    expect(old).toEqual({ tnt_a: 168, tnt_b: 7, tnt_c: 1 })
    expect(tenantCountsFromRows(grouped).tnt_none ?? 0).toBe(0)
    // a business that is not listed is not counted
    const fewer = [...groupBy(quotes.filter((row) => row.tenant_id === 'tnt_b'), (row) => row.tenant_id)].map(([tenant_id, n]) => ({ tenant_id, quotes: n }))
    expect(tenantCountsFromRows(fewer)).toEqual(countByTenant(quotes.filter((row) => row.tenant_id === 'tnt_b')))
  })

  it('the list: one ask for all the listed businesses; none listed asks nothing; a failed ask shows 0, as a failed read did', async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ tenant_id: 'tnt_a', quotes: 12 }, { tenant_id: 'tnt_b', quotes: '3' }], error: null }))
    expect(await readQuoteCountsByTenant(db, ['tnt_a', 'tnt_b', 'tnt_c'])).toEqual({ tnt_a: 12, tnt_b: 3 })
    expect(calls).toEqual([{ table: 'rpc:quote_counts_for_tenants', steps: [['rpc', { p_tenant_ids: ['tnt_a', 'tnt_b', 'tnt_c'] }]] }])
    const none = fakeDb(() => ({ data: [], error: null }))
    expect(await readQuoteCountsByTenant(none.db, [])).toEqual({})
    expect(none.calls).toHaveLength(0)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await readQuoteCountsByTenant(fakeDb(() => ({ data: null, error: { code: 'X' } })).db, ['tnt_a'])).toBeNull()
    const route = code('apps/web/src/app/api/admin/tenants/route.ts')
    expect(route).toContain('const quoteCounts: Record<string, number> = (await readQuoteCountsByTenant(supabase, tenantIds)) ?? {}')
    expect(route).toContain('quoteCount: quoteCounts[tenant.id] || 0,')
    expect(route).not.toContain(".from('quotes')")
    // still the platform owner's page only
    expect(route.indexOf('await verifyAdmin()')).toBeLessThan(route.indexOf('createAdminClient()'))
  })

  it('one business: the function counts its quotes by status, with no other condition', () => {
    const body = sqlFunction('quote_status_counts')
    expect(body.replace(/\s+/g, ' ')).toContain('SELECT q.status::TEXT, count(*) FROM quotes q WHERE q.tenant_id = p_tenant_id GROUP BY q.status $$')
    expect(body).not.toMatch(/is_test|is_demo/)
  })

  it('one business: on made-up quotes the total and every status’s figure are the old ones (a status the page has no figure for is still in the total)', () => {
    const mine = quotes.filter((row) => row.tenant_id === 'tnt_a')
    const grouped = [...groupBy(mine, (row) => row.status)].map(([status, n]) => ({ status, quotes: n }))
    expect(statusStatsFromCounts(grouped)).toEqual(statusStatsOfRows(mine))
    expect(statusStatsOfRows(mine)).toMatchObject({ total: 168, queued: 12, paid: 12 })
    expect(Object.keys(statusStatsFromCounts(grouped)).sort()).toEqual(['total', ...ADMIN_STAT_STATUSES].sort())
    expect(statusStatsFromCounts([])).toEqual(statusStatsOfRows([]))
    expect(statusStatsFromCounts(null)).toEqual(statusStatsOfRows(null))
  })

  it('one business: one ask; a failed ask gives zeros, as a failed read did', async () => {
    const { db, calls } = fakeDb(() => ({ data: [{ status: 'sent', quotes: 5 }, { status: 'pending_review', quotes: 2 }], error: null }))
    expect(await readQuoteStatusStats(db, 'tnt_a')).toMatchObject({ total: 7, sent: 5, queued: 0 })
    expect(calls).toEqual([{ table: 'rpc:quote_status_counts', steps: [['rpc', { p_tenant_id: 'tnt_a' }]] }])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await readQuoteStatusStats(fakeDb(() => ({ data: null, error: { code: 'X' } })).db, 'tnt_a')).toEqual(statusStatsOfRows([]))
    const route = code('apps/web/src/app/api/admin/tenants/[tenantId]/route.ts')
    expect(route).toContain('const stats = await readQuoteStatusStats(supabase, tenantId)')
    expect(route).not.toContain(".from('quotes')")
  })
})

describe('T-224 D2: the three functions are the server’s alone', () => {
  it.each([
    ['quote_analytics_counts', 'TEXT'],
    ['quote_counts_for_tenants', 'TEXT[]'],
    ['quote_status_counts', 'TEXT'],
  ])('%s: read-only, a fixed search path, the caller’s rights, and nobody but the service role may call it', (name, args) => {
    const body = sqlFunction(name)
    expect(body).toContain('LANGUAGE sql')
    expect(body).toContain('STABLE')
    expect(body).toContain('SET search_path = public')
    expect(body).not.toContain('SECURITY DEFINER')
    expect(body).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/)
    expect(SQL_RUN).toContain(`REVOKE ALL ON FUNCTION public.${name}(${args}) FROM PUBLIC, anon, authenticated;`)
    expect(SQL_RUN).toContain(`GRANT EXECUTE ON FUNCTION public.${name}(${args}) TO service_role;`)
    // nothing else is ever granted on it
    expect(SQL_RUN.match(new RegExp(`GRANT [^;]*${name}`, 'g'))).toHaveLength(1)
  })

  it('each says how to go back', () => {
    for (const name of ['quote_analytics_counts(TEXT)', 'quote_counts_for_tenants(TEXT[])', 'quote_status_counts(TEXT)']) expect(SQL).toContain(`--     DROP FUNCTION IF EXISTS public.${name};`)
    for (const line of ['DROP TRIGGER IF EXISTS quotes_touch_updated_at ON quotes;', 'DROP FUNCTION IF EXISTS public.quotes_touch_updated_at();', 'DROP INDEX IF EXISTS idx_quotes_tenant_updated_at;', 'ALTER TABLE quotes DROP COLUMN IF EXISTS updated_at;']) {
      expect(SQL).toContain(`--     ${line}`)
    }
  })
})

// =============================================================================================
// D3. A quote's older PDFs
// =============================================================================================
describe('T-224 D3: when a quote’s PDF is made again, the ones it had before are removed', () => {
  const TENANT = 'tnt_a1'
  const QUOTE = 'qte_b2'
  const key = (when: number, quote = QUOTE, tenant = TENANT) => `${tenant}/pdfs/${quote}-${when}.pdf`
  const NOW = 1796000000000
  const MINUTE = 60_000
  const NEW = { id: 'ast_new', r2_key: key(NOW) }
  const made = { tenantId: TENANT, quoteId: QUOTE, keepAssetId: NEW.id, keepKey: NEW.r2_key }

  /** A stand-in holding asset rows; `pointed` are the ids some quote points at */
  function store(assets: Array<{ id: string; r2_key: string | null }>, opts: { pointed?: string[]; failRead?: boolean; failDelete?: boolean } = {}) {
    const deletedRows: string[][] = []
    const fake = fakeDb((call) => {
      if (call.table === 'assets' && did(call, 'select') && !did(call, 'delete')) return opts.failRead ? { data: null, error: { code: 'X' } } : { data: assets, error: null }
      if (call.table === 'quotes') return { data: (opts.pointed ?? []).map((pdf_asset_id) => ({ pdf_asset_id })), error: null }
      if (call.table === 'assets' && did(call, 'delete')) {
        if (opts.failDelete) return { data: null, error: { code: 'X' } }
        deletedRows.push(argOf(call, 'in')![1] as string[])
        return { data: null, error: null }
      }
      return { data: null, error: null }
    })
    return { ...fake, deletedRows }
  }

  it('which keys are a quote’s PDFs: exactly its business, its id, a number and ".pdf"', () => {
    expect(quotePdfKeyPrefix(TENANT, QUOTE)).toBe('tnt_a1/pdfs/qte_b2-')
    expect(isQuotePdfKey(key(1796000000100), TENANT, QUOTE)).toBe(true)
    for (const other of [
      key(1796000000100, 'qte_b2x'), // another quote whose id starts the same
      key(1796000000100, 'qte_b'), // a shorter id
      key(1796000000100, QUOTE, 'tnt_a'), // another business
      `${TENANT}/pdfs/${QUOTE}-.pdf`,
      `${TENANT}/pdfs/${QUOTE}-12a.pdf`,
      `${TENANT}/pdfs/${QUOTE}-12.pdf.jpg`,
      `${TENANT}/pdfs/${QUOTE}-12/../x.pdf`,
      `${TENANT}/1796000000100-photo.jpg`, // a customer's photo
      `${TENANT}/dashboard/1796000000100-plan.pdf`, // a document sent with a request
      `x/${key(1796000000100)}`,
      null,
      undefined,
      12,
    ]) {
      expect(isQuotePdfKey(other, TENANT, QUOTE), String(other)).toBe(false)
    }
  })

  it('the older PDFs of this quote go: the stored objects first, then their rows; the new one stays', async () => {
    const order: string[] = []
    const old = [{ id: 'ast_1', r2_key: key(NOW - 60 * MINUTE) }, { id: 'ast_2', r2_key: key(NOW - 3 * MINUTE) }]
    const { db, calls, deletedRows } = store([...old, NEW])
    const deleteObjects = vi.fn(async (keys: string[]) => {
      order.push('objects')
      return keys.length
    })
    const removed = await removeOldQuotePdfs(db, made, deleteObjects)
    order.push(...(deletedRows.length ? ['rows'] : []))
    expect(removed).toBe(2)
    expect(deleteObjects).toHaveBeenCalledTimes(1)
    expect(deleteObjects).toHaveBeenCalledWith(old.map((row) => row.r2_key))
    expect(deletedRows).toEqual([['ast_1', 'ast_2']])
    expect(order).toEqual(['objects', 'rows'])
    // the read is this business's PDFs for this quote only, and never the new row
    const readCall = calls[0]!
    expect(readCall.steps.filter(([name]) => name === 'eq').map((step) => step.slice(1))).toEqual([['tenant_id', TENANT], ['type', 'pdf']])
    expect(argOf(readCall, 'like')).toEqual(['r2_key', 'tnt\\_a1/pdfs/qte\\_b2-%'])
    expect(argOf(readCall, 'neq')).toEqual(['id', NEW.id])
    // and the delete says again whose and what
    const deleteCall = calls.find((call) => did(call, 'delete'))!
    expect(deleteCall.steps.filter(([name]) => name === 'eq').map((step) => step.slice(1))).toEqual([['tenant_id', TENANT], ['type', 'pdf']])
  })

  it('never the PDF just made: not by its row, and not by its key under another row', async () => {
    const { db, deletedRows } = store([NEW, { id: 'ast_twin', r2_key: NEW.r2_key }])
    const deleteObjects = vi.fn(async () => 0)
    expect(await removeOldQuotePdfs(db, made, deleteObjects)).toBe(0)
    expect(deleteObjects).not.toHaveBeenCalled()
    expect(deletedRows).toEqual([])
  })

  it('never a PDF made within two minutes of the new one: it may be another request’s, being handed over right now', async () => {
    expect(OLD_PDF_MARGIN_MS).toBe(2 * MINUTE)
    const beside = [
      { id: 'ast_just_before', r2_key: key(NOW - 30_000) },
      { id: 'ast_just_after', r2_key: key(NOW + 5_000) },
      { id: 'ast_same_moment', r2_key: key(NOW - 1) },
      { id: 'ast_inside_margin', r2_key: key(NOW - OLD_PDF_MARGIN_MS + 1) },
    ]
    const older = { id: 'ast_older', r2_key: key(NOW - OLD_PDF_MARGIN_MS) }
    const { db, deletedRows } = store([...beside, older])
    const deleteObjects = vi.fn(async (keys: string[]) => keys.length)
    expect(await removeOldQuotePdfs(db, made, deleteObjects)).toBe(1)
    expect(deleteObjects).toHaveBeenCalledWith([older.r2_key])
    expect(deletedRows).toEqual([['ast_older']])
    expect(quotePdfMadeAt(older.r2_key, TENANT, QUOTE)).toBe(NOW - OLD_PDF_MARGIN_MS)
    expect(quotePdfMadeAt(`${TENANT}/1796000000100-photo.jpg`, TENANT, QUOTE)).toBeNull()
    // a new PDF whose key says no time: nothing can be called older, so nothing goes and nothing is read
    const odd = store([older])
    expect(await removeOldQuotePdfs(odd.db, { ...made, keepKey: 'somewhere/else.pdf' }, deleteObjects)).toBe(0)
    expect(odd.calls).toHaveLength(0)
  })

  it('never a file that is not this quote’s PDF, whatever the database handed back', async () => {
    const strangers = [
      { id: 'ast_photo', r2_key: `${TENANT}/1796000000100-photo.jpg` },
      { id: 'ast_other_quote', r2_key: key(NOW - 60 * MINUTE, 'qte_b2x') },
      { id: 'ast_other_business', r2_key: key(NOW - 60 * MINUTE, QUOTE, 'tnt_zz') },
      { id: 'ast_no_key', r2_key: null },
    ]
    const { db, deletedRows } = store(strangers)
    const deleteObjects = vi.fn(async () => 0)
    expect(await removeOldQuotePdfs(db, made, deleteObjects)).toBe(0)
    expect(deleteObjects).not.toHaveBeenCalled()
    expect(deletedRows).toEqual([])
  })

  it('never a PDF that a quote still points at', async () => {
    const old = [{ id: 'ast_1', r2_key: key(NOW - 60 * MINUTE) }, { id: 'ast_2', r2_key: key(NOW - 3 * MINUTE) }]
    const { db, calls, deletedRows } = store(old, { pointed: ['ast_2'] })
    const deleteObjects = vi.fn(async (keys: string[]) => keys.length)
    expect(await removeOldQuotePdfs(db, made, deleteObjects)).toBe(1)
    expect(deleteObjects).toHaveBeenCalledWith([old[0]!.r2_key])
    expect(deletedRows).toEqual([['ast_1']])
    const pointing = calls.find((call) => call.table === 'quotes')!
    expect(argOf(pointing, 'in')).toEqual(['pdf_asset_id', ['ast_1', 'ast_2']])
    // all of them pointed at: nothing goes
    const all = store(old, { pointed: ['ast_1', 'ast_2'] })
    expect(await removeOldQuotePdfs(all.db, made, deleteObjects)).toBe(0)
    expect(all.deletedRows).toEqual([])
  })

  it('nothing older: nothing is asked of storage', async () => {
    const { db, calls } = store([])
    const deleteObjects = vi.fn(async () => 0)
    expect(await removeOldQuotePdfs(db, made, deleteObjects)).toBe(0)
    expect(deleteObjects).not.toHaveBeenCalled()
    expect(calls).toHaveLength(1)
  })

  it('a failure never throws and never fails the new PDF; storage failing leaves the rows for the next time; only the quote’s id is logged', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const old = [{ id: 'ast_1', r2_key: key(NOW - 60 * MINUTE) }]
    // storage fails: the row stays
    const stuck = store(old)
    const failing = vi.fn(async () => {
      throw Object.assign(new Error(`could not delete ${old[0]!.r2_key} at https://storage.example/secret`), { name: 'StorageDown' })
    })
    await expect(removeOldQuotePdfs(stuck.db, made, failing)).resolves.toBe(0)
    expect(stuck.deletedRows).toEqual([])
    // the database fails, reading or deleting
    await expect(removeOldQuotePdfs(store(old, { failRead: true }).db, made, vi.fn(async () => 1))).resolves.toBe(0)
    await expect(removeOldQuotePdfs(store(old, { failDelete: true }).db, made, vi.fn(async () => 1))).resolves.toBe(0)
    expect(logged).toHaveBeenCalledTimes(3)
    for (const call of logged.mock.calls) {
      const said = call.map(String).join(' ')
      expect(said).toContain(QUOTE)
      expect(said).not.toMatch(/\.pdf|https?:|pdfs\/|ast_/)
    }
  })

  it('in the maker: only after the new PDF is stored, has its row, and the quote points at it', () => {
    const maker = code('apps/web/src/lib/quote-pdf.ts')
    const body = maker.slice(maker.indexOf('export async function makeQuotePdf('))
    const stored = body.indexOf("await uploadToR2(r2Key, result.pdf, 'application/pdf')")
    const row = body.indexOf(".from('assets')\n    .insert({")
    const pointed = body.indexOf('const { data: recorded, error: recordError } = await record.select(\'id\')')
    const removal = body.indexOf('await removeOldQuotePdfs(supabase, { tenantId: ownerId, quoteId, keepAssetId: asset.id as string, keepKey: r2Key })')
    for (const index of [stored, row, pointed, removal]) expect(index).toBeGreaterThan(-1)
    expect(stored).toBeLessThan(row)
    expect(row).toBeLessThan(pointed)
    expect(pointed).toBeLessThan(removal)
    // only when the quote really took the new PDF (a price saved in the meantime records nothing, and removes nothing)
    expect(body).toMatch(/if \(!recordError && \(recorded \?\? \[\]\)\.length > 0\) \{\s+await removeOldQuotePdfs\(/)
    expect(body.match(/removeOldQuotePdfs\(/g)).toHaveLength(1)
    // still recorded only on the version it was made from
    expect(body).toContain("if (typeof quote.version === 'number') record = record.eq('version', quote.version)")
    // the answer of the maker does not depend on the removal
    expect(body.slice(removal)).toMatch(/^[^\n]*\n\s+\}\s+return \{ ok: true, pdf: result\.pdf, fileName, assetId: asset\.id as string, r2Key \}/)
  })
})

describe('T-224 D3: uploads never attached to a request (T-221’s clean-up, read and confirmed, not changed)', () => {
  it('after 24 hours', () => {
    expect(UNLINKED_UPLOAD_HOURS).toBe(24)
    expect(staleUploadCutoff(new Date('2026-12-02T08:00:00.000Z'))).toBe('2026-12-01T08:00:00.000Z')
  })

  it('every day', () => {
    const crons = (JSON.parse(read('apps/web/vercel.json')) as { crons: Array<{ path: string; schedule: string }> }).crons
    // T-225: the daily job is several jobs now; the clean-up has its own
    expect(crons).toContainEqual({ path: '/api/cron/cleanup', schedule: '20 8 * * *' })
    expect(read('apps/web/src/app/api/cron/passes.ts')).toContain('await cleanUpStaleUploads(supabase, { deleteObjects: isR2Configured() ? deleteFromR2 : null })')
  })

  it('never a photo on a real quote: a file with a request, or named by a request or a held request, is not listed', () => {
    const sql = read('supabase/migrations/00000000000059_t221_security.sql')
    const fn = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION stale_unlinked_uploads('), sql.indexOf('REVOKE ALL ON FUNCTION stale_unlinked_uploads('))
    for (const condition of [
      'a.quote_request_id IS NULL',
      'a.created_at < p_before',
      "a.type::TEXT IN ('image', 'document')",
      'AND NOT EXISTS (SELECT 1 FROM quote_requests qr WHERE qr.tenant_id = a.tenant_id AND qr.asset_ids ? a.id)',
      'AND NOT EXISTS (SELECT 1 FROM request_leads rl WHERE rl.tenant_id = a.tenant_id AND rl.asset_ids ? a.id)',
      'AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.pdf_asset_id = a.id)',
    ]) {
      expect(fn, condition).toContain(condition)
    }
    // and the row is deleted only while it still has no request
    expect(read('apps/web/src/lib/stale-uploads.ts')).toContain(".delete().in('id', ids).is('quote_request_id', null)")
  })
})

// =============================================================================================
// D4. Storage
// =============================================================================================
describe('T-224 D4: one storage client per server instance', () => {
  async function r2With(env: Record<string, string>) {
    const made: Array<Record<string, unknown>> = []
    const sent: unknown[] = []
    vi.doMock('@aws-sdk/client-s3', () => {
      class Command {
        constructor(public input: Record<string, unknown>) {}
      }
      return {
        S3Client: class {
          constructor(config: Record<string, unknown>) {
            made.push(config)
          }
          async send(command: unknown) {
            sent.push(command)
            return {}
          }
        },
        PutObjectCommand: class extends Command {},
        GetObjectCommand: class extends Command {},
        DeleteObjectsCommand: class extends Command {},
      }
    })
    vi.doMock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: async (_client: unknown, command: { input: { Key: string } }) => `https://signed.test/${command.input.Key}` }))
    for (const name of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENDPOINT', 'R2_BUCKET_NAME']) vi.stubEnv(name, env[name] ?? '')
    vi.resetModules()
    const r2 = await import('@/lib/r2')
    return { r2, made, sent }
  }

  it('made on first use, and the same one for every signed address, read, upload and delete after it', async () => {
    const { r2, made, sent } = await r2With({ R2_ACCESS_KEY_ID: 'test-id', R2_SECRET_ACCESS_KEY: 'test-secret', R2_ENDPOINT: 'https://storage.test' })
    // nothing is made by loading the module
    expect(made).toHaveLength(0)
    expect(await r2.generateDownloadUrl('a/1.jpg')).toBe('https://signed.test/a/1.jpg')
    expect(made).toHaveLength(1)
    await Promise.all([r2.generateDownloadUrl('a/2.jpg', 300), r2.generateDownloadUrl('a/3.jpg', 300, 'Quote.pdf'), r2.generateUploadUrl('a/4.jpg', 'image/jpeg'), r2.generateUploadUrl('a/5.jpg', 'image/jpeg', 3600, 10)])
    await r2.uploadToR2('a/6.pdf', Buffer.from('x'), 'application/pdf')
    await r2.deleteFromR2(['a/7.pdf'])
    await r2.readObjectStart('a/8.jpg', 12)
    await r2.readObject('a/9.pdf', 100)
    expect(made).toHaveLength(1)
    expect(sent).toHaveLength(4)
  })

  it('with the settings it always had', async () => {
    const withEndpoint = await r2With({ R2_ACCESS_KEY_ID: 'test-id', R2_SECRET_ACCESS_KEY: 'test-secret', R2_ENDPOINT: 'https://storage.test' })
    await withEndpoint.r2.generateDownloadUrl('a/1.jpg')
    expect(withEndpoint.made).toEqual([{ region: 'auto', endpoint: 'https://storage.test', credentials: { accessKeyId: 'test-id', secretAccessKey: 'test-secret' } }])
    const withAccount = await r2With({ R2_ACCESS_KEY_ID: 'test-id', R2_SECRET_ACCESS_KEY: 'test-secret', R2_ACCOUNT_ID: 'acct' })
    await withAccount.r2.generateDownloadUrl('a/1.jpg')
    expect(withAccount.made).toEqual([{ region: 'auto', endpoint: 'https://acct.r2.cloudflarestorage.com', credentials: { accessKeyId: 'test-id', secretAccessKey: 'test-secret' } }])
  })

  it('a server with no credentials still refuses every call, and keeps nothing', async () => {
    const { r2, made } = await r2With({})
    expect(r2.isR2Configured()).toBe(false)
    await expect(r2.generateDownloadUrl('a/1.jpg')).rejects.toThrow('R2 credentials not configured')
    await expect(r2.generateDownloadUrl('a/1.jpg')).rejects.toThrow('R2 credentials not configured')
    expect(made).toHaveLength(0)
  })

  it('in the source: one `new S3Client(`, behind the kept one; the bucket’s default name is not touched', () => {
    const source = code('apps/web/src/lib/r2.ts')
    expect(source.match(/new S3Client\(/g)).toHaveLength(1)
    expect(source).toMatch(/let r2Client: S3Client \| null = null\s+function getR2Client\(\): S3Client \{\s+if \(r2Client\) return r2Client/)
    // T-225 (D5): the default is the one name the worker is bound to, written once in the shared package
    expect(source).toMatch(/const R2_BUCKET_NAME = process\.env\.R2_BUCKET_NAME \|\| R2_DEFAULT_BUCKET/)
  })
})

describe('T-224 D4: the app’s quote signs its photos together', () => {
  const QUOTE_ROW = {
    id: 'qte_1',
    status: 'pending_review',
    created_at: '2026-11-19T10:00:00Z',
    approved_at: null,
    customer_json: { name: 'A Customer' },
    pricing_json: { currency: 'USD', subtotal: 100, taxAmount: 0, total: 100, breakdown: [{ label: 'Visit', amount: 100 }] },
    content_json: {},
    clarification_questions_json: null,
    service_id: 'svc_a',
    sent_at: null,
    viewed_at: null,
    accepted_at: null,
    paid_at: null,
    declined_at: null,
    token_expires_at: null,
    request: { asset_ids: ['ast_3', 'ast_1', 'ast_doc', 'ast_2', 'ast_4'], job_answers: [], job_postcode: null, job_address: null, job_quantity: null, source_json: { type: 'widget' } },
  }
  const ASSETS = [
    { id: 'ast_1', r2_key: 'tnt_a/1-one.jpg' },
    { id: 'ast_2', r2_key: 'tnt_a/2-two.jpg' },
    { id: 'ast_3', r2_key: 'tnt_a/3-three.jpg' },
    { id: 'ast_4', r2_key: 'tnt_a/4-four.jpg' },
  ]

  async function quoteWith(opts: { failFull?: string; failSmall?: string; smallMissing?: string } = {}) {
    // each ask loads the route afresh, with this ask's stand-ins
    vi.resetModules()
    let running = 0
    let most = 0
    const signedKeys: string[] = []
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const { db } = fakeDb((call) => {
      if (call.table === 'quotes') return { data: QUOTE_ROW, error: null }
      if (call.table === 'services') return { data: { name: 'Service A' }, error: null }
      if (call.table === 'tenants') return { data: { name: 'Business A', region: 'US', unit_system: null }, error: null }
      if (call.table === 'widget_configs') return { data: [], error: null }
      if (call.table === 'assets') return { data: ASSETS, error: null }
      return { data: null, error: null }
    })
    vi.doMock('@/lib/auth-tenant', () => ({ requireTenant: async () => ({ ok: true, supabase: db, tenantId: 'tnt_a', userId: 'user_1' }) }))
    vi.doMock('@/lib/r2', () => ({
      isR2Configured: () => true,
      generateDownloadUrl: async (key: string, seconds: number) => {
        running += 1
        most = Math.max(most, running)
        // the first photo is the slowest: an answer in the order of finishing would put it last
        await pause(key.includes('three') ? 30 : 5)
        running -= 1
        if (opts.failFull && key === opts.failFull) throw Object.assign(new Error(`cannot sign ${key}`), { name: 'SignFailed' })
        if (opts.failSmall && key === opts.failSmall) throw new Error('cannot sign the small copy')
        signedKeys.push(key)
        return `https://files.test/${key}?for=${seconds}`
      },
    }))
    vi.doMock('@/lib/small-photo-server', () => ({
      photoKeyToServe: async (key: string) => {
        await pause(5)
        return opts.smallMissing === key ? key : key.replace('.jpg', '.small.webp')
      },
    }))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { GET } = await import('@/app/api/app/quotes/[quoteId]/route')
    const response = (await (GET as unknown as (request: Request, context: { params: { quoteId: string } }) => Promise<Response>)(new Request('http://localhost/api/app/quotes/qte_1'), { params: { quoteId: 'qte_1' } })) as Response
    const body = (await response.json()) as { photos?: Array<{ id: string; url: string; fullUrl: string }>; photoCount?: number }
    return { response, body, most, signedKeys }
  }

  it('all at the same time, and answered in the order the photos were sent, each with its small copy and itself', async () => {
    const { response, body, most } = await quoteWith()
    expect(response.status).toBe(200)
    expect(most).toBeGreaterThan(1)
    expect(body.photos!.map((photo) => photo.id)).toEqual(['ast_3', 'ast_1', 'ast_2', 'ast_4'])
    expect(body.photos![0]).toEqual({ id: 'ast_3', url: 'https://files.test/tnt_a/3-three.small.webp?for=300', fullUrl: 'https://files.test/tnt_a/3-three.jpg?for=300' })
    expect(body.photoCount).toBe(4)
  })

  it('a photo with no small copy, or whose small copy cannot be signed, is shown as itself', async () => {
    const missing = await quoteWith({ smallMissing: 'tnt_a/1-one.jpg' })
    const one = missing.body.photos!.find((photo) => photo.id === 'ast_1')!
    expect(one.url).toBe(one.fullUrl)
    const unsigned = await quoteWith({ failSmall: 'tnt_a/2-two.small.webp' })
    const two = unsigned.body.photos!.find((photo) => photo.id === 'ast_2')!
    expect(two).toEqual({ id: 'ast_2', url: 'https://files.test/tnt_a/2-two.jpg?for=300', fullUrl: 'https://files.test/tnt_a/2-two.jpg?for=300' })
    expect(unsigned.body.photos).toHaveLength(4)
  })

  it('a photo that cannot be signed at all is left out, the others keep their places, and the count still says how many there are', async () => {
    const { body } = await quoteWith({ failFull: 'tnt_a/1-one.jpg' })
    expect(body.photos!.map((photo) => photo.id)).toEqual(['ast_3', 'ast_2', 'ast_4'])
    expect(body.photoCount).toBe(4)
  })
})
