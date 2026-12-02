// T-224, the "data" section of verify-t224 (C2, D1, D2). Against the real servers (the built web
// app, the local worker and database). No model is asked.
//
// What it proves
//   C2  the pulse: private; one answer with a stamp and the menu's two counts and nothing else;
//       the same stamp while nothing changes; a new stamp when a request arrives, when the
//       customer opens the quote and when the business edits it; never another business's
//   C2  `updated_at` is the database's own: a signed-in business cannot set it, and still cannot
//       set a quote's status; the counting functions are the server's alone
//   C2  in a browser: the dashboard asks once for each of the menu's numbers when it loads and not
//       again as the business moves between pages; it asks for the pulse every 20 seconds (three
//       times in 45 seconds; it was every 5); a request that arrives meanwhile is on Home with no
//       reload
//   D1  Analytics gives the numbers the old counting gives on the same rows (a setup test is in
//       none of them); the platform owner's list and page give the counts of the rows
import type { Harness, Row } from '../t201/harness.mts'
import { http } from '../lib.mjs'
import { analyticsMetrics } from '../../../apps/web/src/lib/analytics-metrics'
import { statusStatsOfRows } from '../../../apps/web/src/lib/quote-counts'
import { FORM_ANSWERS, browserCookies, createService, formService, request, sleep } from './kit.mts'

const PULSE_SECONDS = 20

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app, cfg } = h
  const biz = await h.business('t224d')
  const key = await h.siteKey(biz)
  const service = await createService(biz, formService())
  const other = await h.business('t224e')
  const otherKey = await h.siteKey(other)
  const otherService = await createService(other, formService())
  // a service the business approves first: its requests are what Home lists as waiting for the business
  const review = await createService(biz, formService('Wall painting, approved first', { autoSend: false }))
  if (!service.live || !otherService.live || !review.live) throw new Error('a fixture service is not live')
  await request(otherKey, otherService.id, 'Olga Otherbusiness', FORM_ANSWERS())

  const pulse = async (who: { cookie: Record<string, string> }) => {
    const res = await fetch(`${app}/api/quotes/pulse`, { headers: who.cookie })
    return { status: res.status, cache: res.headers.get('cache-control') ?? '', json: (await res.json().catch(() => null)) as { stamp?: string; newUnfinished?: number; helpUnread?: number } | null }
  }
  const stamp = async (who: { cookie: Record<string, string> }) => String((await pulse(who)).json?.stamp ?? '')

  // =========================================================================
  section('C2. The pulse: one small answer, a new stamp only when something changed')
  // =========================================================================
  const nobody = await fetch(`${app}/api/quotes/pulse`)
  const quiet = await pulse(biz)
  check('the pulse is the signed-in business\'s alone (401 without a session)', nobody.status === 401, nobody.status)
  check('it answers a stamp and the menu\'s two counts, and nothing else; never kept', quiet.status === 200 && JSON.stringify(Object.keys(quiet.json ?? {}).sort()) === '["helpUnread","newUnfinished","stamp"]' && /^[0-9a-f]{8}$/.test(String(quiet.json?.stamp)) && quiet.json?.newUnfinished === 0 && quiet.json?.helpUnread === 0 && /no-store/.test(quiet.cache), quiet)
  check('asked again with nothing changed: the same stamp', (await stamp(biz)) === quiet.json?.stamp)
  const theirs = await stamp(other)

  const arrived = await request(key, service.id, 'Petra Pulse', FORM_ANSWERS())
  const afterRequest = await stamp(biz)
  check('a request arrives and is priced: the stamp changes', arrived.quote.status === 'sent' && afterRequest !== quiet.json?.stamp, { status: arrived.quote.status, before: quiet.json?.stamp, after: afterRequest })
  const opened = await http('GET', `${app}/api/public/quotes/${arrived.id}?token=${encodeURIComponent(arrived.token)}`)
  await sleep(500)
  const afterOpen = await stamp(biz)
  check('the customer opens the quote: the stamp changes', opened.ok && (await rows('quotes', `id=eq.${arrived.id}&select=status`))[0]?.status === 'viewed' && afterOpen !== afterRequest, { opened: opened.status, afterOpen })
  const before = (await rows('quotes', `id=eq.${arrived.id}&select=version,pricing_json,content_json,updated_at`))[0] ?? {}
  const edit = await http('PATCH', `${app}/api/quotes/${arrived.id}`, { headers: biz.cookie, body: { version: before.version, pricing_json: before.pricing_json, content_json: before.content_json } })
  const afterEdit = await stamp(biz)
  const edited = (await rows('quotes', `id=eq.${arrived.id}&select=version,updated_at`))[0] ?? {}
  check('the business saves an edit: the stamp changes, and the quote\'s own "last changed" time has moved on', edit.ok && afterEdit !== afterOpen && Date.parse(String(edited.updated_at)) > Date.parse(String(before.updated_at)), { edit: edit.status, before: before.updated_at, after: edited.updated_at })
  check('none of it moved another business\'s stamp', (await stamp(other)) === theirs)

  // =========================================================================
  section('C2. "Last changed" is the database\'s own; the counting functions are the server\'s alone')
  // =========================================================================
  const session = await h.sb.signIn(biz.email, biz.password)
  const asBusiness = { apikey: cfg.anonKey, Authorization: `Bearer ${session.access_token}`, Prefer: 'return=representation' }
  const note = await http('PATCH', `${cfg.supabaseUrl}/rest/v1/quotes?id=eq.${arrived.id}`, { headers: asBusiness, body: { business_notes: 'Called the customer.', updated_at: '2000-01-01T00:00:00Z' } })
  const noted = (await rows('quotes', `id=eq.${arrived.id}&select=business_notes,updated_at,status`))[0] ?? {}
  check('a signed-in business may write its own note through the database API, but the time it sends for "last changed" is not taken', note.ok && noted.business_notes === 'Called the customer.' && Math.abs(Date.now() - Date.parse(String(noted.updated_at))) < 60_000, { status: note.status, row: noted })
  const forged = await http('PATCH', `${cfg.supabaseUrl}/rest/v1/quotes?id=eq.${arrived.id}`, { headers: asBusiness, body: { status: 'accepted' } })
  check('…and it still cannot set a quote\'s status that way', !forged.ok && (await rows('quotes', `id=eq.${arrived.id}&select=status`))[0]?.status === noted.status, [forged.status, forged.json])
  const count = (headers: Record<string, string>) => http('POST', `${cfg.supabaseUrl}/rest/v1/rpc/quote_analytics_counts`, { headers, body: { p_tenant_id: biz.tenantId } })
  const asVisitor = await count({ apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}` })
  const asUser = await count({ apikey: cfg.anonKey, Authorization: `Bearer ${session.access_token}` })
  const asServer = await count({ apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` })
  check('the counting function refuses a visitor and a signed-in business, and answers the server with one row', !asVisitor.ok && !asUser.ok && asServer.ok && Array.isArray(asServer.json) && asServer.json.length === 1, [asVisitor.status, asUser.status, asServer.status])

  // =========================================================================
  section('D1. Analytics and the platform owner\'s pages: the database\'s counts are the rows\' counts')
  // =========================================================================
  // five quotes in five states: opened (above), sent, accepted, declined, and a setup test
  const plain = await request(key, service.id, 'Sam Sent', FORM_ANSWERS())
  const won = await request(key, service.id, 'Ada Accepted', FORM_ANSWERS())
  const lost = await request(key, service.id, 'Dee Declined', FORM_ANSWERS())
  const test = await request(key, service.id, 'Tia Test', FORM_ANSWERS())
  h.expectOk('accepted', await h.patch('quotes', `id=eq.${won.id}`, { status: 'accepted', accepted_at: new Date().toISOString() }))
  h.expectOk('declined', await h.patch('quotes', `id=eq.${lost.id}`, { status: 'declined', declined_at: new Date().toISOString() }))
  h.expectOk('a test', await h.patch('quotes', `id=eq.${test.id}`, { is_test: true }))
  const all = (await rows('quotes', `tenant_id=eq.${biz.tenantId}&select=status,is_test,sent_at,viewed_at,accepted_at`)) as Array<{ status: string; is_test?: boolean | null; sent_at?: string | null; viewed_at?: string | null; accepted_at?: string | null }>
  const analytics = await http('GET', `${app}/api/analytics`, { headers: biz.cookie })
  const metrics = (analytics.json as { metrics?: Row } | null)?.metrics ?? {}
  const byHand = analyticsMetrics(all)
  check('(five quotes: one sent, one opened, one accepted, one declined, one setup test)', all.length === 5 && plain.quote.status === 'sent', all.map((q) => q.status))
  check('Analytics answers what the old counting gives on the same rows', analytics.ok && JSON.stringify(Object.entries(metrics).sort()) === JSON.stringify(Object.entries(byHand).sort()), { metrics, byHand })
  check('…4 quotes (the test is in no figure), 4 sent, 2 opened, 1 accepted: 25%', metrics.totalQuotes === 4 && metrics.quotesSent === 4 && metrics.quotesViewed === 2 && metrics.quotesAccepted === 1 && metrics.conversionRate === 25, metrics)

  const asOwner = await http('GET', `${app}/api/admin/tenants?search=${biz.tenantId}`, { headers: biz.cookie })
  check('the platform owner\'s list refuses an ordinary business', [401, 403].includes(asOwner.status), asOwner.status)
  await h.patch('user_profiles', `id=eq.${biz.userId}`, { role: 'admin' })
  try {
    const list = await http('GET', `${app}/api/admin/tenants?search=${biz.tenantId}`, { headers: biz.cookie })
    const item = ((list.json as { items?: Array<{ tenantId: string; quoteCount?: number }> } | null)?.items ?? []).find((t) => t.tenantId === biz.tenantId)
    check('for the platform owner, the list gives this business 5 quotes: the count of its rows', list.ok && item?.quoteCount === all.length, list.json)
    const one = await http('GET', `${app}/api/admin/tenants/${biz.tenantId}`, { headers: biz.cookie })
    const stats = (one.json as { stats?: Row } | null)?.stats ?? {}
    const counted = statusStatsOfRows(all)
    check('…and the business\'s own page gives each status the count of its rows (5 in all, 1 accepted)', one.ok && JSON.stringify(Object.entries(stats).sort()) === JSON.stringify(Object.entries(counted).sort()) && stats.total === 5 && stats.accepted === 1, { stats, counted })
  } finally {
    await h.patch('user_profiles', `id=eq.${biz.userId}`, { role: 'owner' })
  }

  // =========================================================================
  section('C2 in a browser: the menu\'s numbers come with the pulse; a new request shows with no reload')
  // =========================================================================
  {
    const { browserDeps } = await import('../browser.mjs')
    const browser = await browserDeps().chromium.launch()
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
      await ctx.addCookies(browserCookies(biz))
      const page = await ctx.newPage()
      const asked: Array<{ url: string; at: number }> = []
      page.on('request', (req: { url(): string }) => asked.push({ url: new URL(req.url()).pathname, at: Date.now() }))
      const count = (pathname: string) => asked.filter((r) => r.url === pathname).length
      const started = Date.now()
      await page.goto(`${app}/app`, { waitUntil: 'networkidle' })
      check('the dashboard asks once for unfinished requests, once for unread help replies and once for the pulse as it loads', count('/api/leads/new-count') === 1 && count('/api/support/unread') === 1 && count('/api/quotes/pulse') === 1, { newCount: count('/api/leads/new-count'), unread: count('/api/support/unread'), pulse: count('/api/quotes/pulse') })

      // moving between pages: the menu's two numbers are not asked for again
      for (const item of ['quotes', 'analytics', 'settings', 'home']) {
        await page.locator(`[data-testid=nav-item][data-key=${item}]`).first().click()
        await page.waitForURL((url: URL) => (item === 'home' ? url.pathname === '/app' : url.pathname.startsWith(`/app/${item}`)), { timeout: 20_000 }).catch(() => undefined)
        await page.waitForLoadState('networkidle').catch(() => undefined)
      }
      check('moving between Quotes, Analytics, Settings and Home asks for neither of the menu\'s numbers again (they come with the pulse)', count('/api/leads/new-count') === 1 && count('/api/support/unread') === 1 && new URL(page.url()).pathname === '/app', { newCount: count('/api/leads/new-count'), unread: count('/api/support/unread'), at: page.url() })

      // a customer sends a request while the business's Home is open, untouched
      await page.evaluate(() => {
        ;(window as unknown as { t224Kept?: boolean }).t224Kept = true
      })
      const late = await request(key, review.id, 'Wren Watcher', FORM_ANSWERS())
      const onHome = await page.waitForFunction((name: string) => document.body.innerText.includes(name), 'Wren Watcher', { timeout: (PULSE_SECONDS * 2 + 10) * 1000 }).then(() => true, () => false)
      const noticedAfter = Math.round((Date.now() - started) / 1000)
      const kept = await page.evaluate(() => (window as unknown as { t224Kept?: boolean }).t224Kept === true)
      check('a request that arrives meanwhile is on Home with no reload, by the next pulse or the one after', late.sent.ok && onHome && kept, { onHome, kept, noticedAfter, status: late.quote.status })
      console.log(`   the new request was on Home ${noticedAfter} s after the page loaded`)

      // the pulse, counted over 45 seconds from the load: at 0, 20 and 40 seconds
      const wait = 45_000 - (Date.now() - started)
      if (wait > 0) await page.waitForTimeout(wait)
      const pulses = asked.filter((r) => r.url === '/api/quotes/pulse').map((r) => Math.round((r.at - started) / 1000))
      console.log(`   pulse requests, seconds after the load: ${pulses.join(', ')}`)
      check(`in 45 seconds the tab asked for the pulse 3 times, ${PULSE_SECONDS} seconds apart (every 5 seconds, it was 9 or 10)`, pulses.length >= 3 && pulses.length <= 4, pulses)
      await ctx.close()
    } finally {
      await browser.close()
    }
  }
}
