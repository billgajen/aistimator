// T-238 — Clicks on partners' outreach links (?p=<code> on a page of the marketing site).
// Runs against the `standard` set (scripts/checks/manifest.mjs: the built web app, PARTNER_CLICKS_TOKEN set to a local
// test value). Needs migration 71 on the local database. No model is asked. Pixel, Vercel and Affonso are refused.
//
//   A  a person on a phone opens /pricing?p=<code>&utm_source=news: the click goes by sendBeacon AFTER the load event,
//      the address bar ends on /pricing?utm_source=news, the canonical address has no p, nothing is kept in a cookie
//      or the browser's storage, and ONE row is written: the code, "/pricing", the time
//   B  the page's own request (what a mail scanner makes) writes nothing; a browser driven by a program, a robot's
//      user agent and a code of the wrong shape: the address is cleaned, nothing written
//   C  the route itself: a robot or another site 204 and nothing written; not a click 400
//   D  GET /api/partner-clicks: 401 / 400 / 405, no-store; `until`; each code with its all-time first and last click
//      and count; a later `since` leaves it out
//   E  only the server reaches the table and the function; the footer's "Partners" link; the Privacy Policy line
import { h, finish } from './t201/harness.mts'
import { http } from './lib.mjs'
import { browserDeps } from './browser.mjs'

const { app, cfg, check, section, rows } = h
const TOKEN = 'local-partner-clicks-t238'
const PHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
const newCode = () => Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('')
const code = newCode()
type Click = { code: string; first_clicked_at: string; last_clicked_at: string; count: number }
type Answer = { until: string; clicks: Click[] }

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** The rows of a code (the beacon is answered a moment after the page loads: wait a little for them) */
async function clicksOf(of: string, atLeast = 1): Promise<Array<Record<string, unknown>>> {
  let found: Array<Record<string, unknown>> = []
  for (let i = 0; i < 24; i++) {
    found = await rows('partner_clicks', `code=eq.${of}&select=*&order=id.asc`)
    if (found.length >= atLeast) break
    await pause(250)
  }
  return found
}
const api = (query: string, token: string | null = TOKEN, method = 'GET') => http(method, `${app}/api/partner-clicks${query}`, token === null ? {} : { headers: { Authorization: `Bearer ${token}` } })

const { chromium } = browserDeps()
const browser = await chromium.launch()

/** A browser: a person's phone (not driven-looking) unless told otherwise */
async function visitor(opts: { driven?: boolean; userAgent?: string } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', userAgent: opts.userAgent ?? PHONE_UA })
  for (const blocked of ['https://connect.facebook.net/**', 'https://*.facebook.com/**', 'https://cdn.affonso.io/**', 'https://api.affonso.io/**', '**/_vercel/insights/**']) await ctx.route(blocked, (route) => route.abort())
  if (!opts.driven) await ctx.addInitScript('Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false })')
  const page = await ctx.newPage()
  const beacons: Array<{ at: number; body: string }> = []
  let loadedAt = 0
  page.on('load', () => (loadedAt = Date.now()))
  page.on('request', (request) => {
    if (request.url().endsWith('/api/marketing/partner-click')) beacons.push({ at: Date.now(), body: request.postData() ?? '' })
  })
  return { ctx, page, beacons, loaded: () => loadedAt }
}

try {
  // =========================================================================
  section('A. A person on a phone opens a partner\'s link')
  // =========================================================================
  {
    const v = await visitor()
    const started = Date.now()
    const answer = await v.page.goto(`${app}/pricing?p=${code}&utm_source=news`, { waitUntil: 'networkidle' })
    await v.page.waitForURL((url) => !url.searchParams.has('p'), { timeout: 10_000 }).catch(() => undefined)
    check('the page is served as it is (200, no redirect)', answer?.status() === 200 && answer.request().redirectedFrom() === null, answer?.status())
    const landed = new URL(v.page.url())
    check('the address bar ends without p, every other part kept (/pricing?utm_source=news)', landed.pathname === '/pricing' && landed.search === '?utm_source=news', v.page.url())
    check('ONE click sent by sendBeacon, after the load event, with the code and the path', v.beacons.length === 1 && v.loaded() > 0 && v.beacons[0]!.at >= v.loaded() && JSON.stringify(JSON.parse(v.beacons[0]!.body)) === JSON.stringify({ code, page: '/pricing' }), { beacons: v.beacons, loadedAt: v.loaded() })
    const canonical = await v.page.locator('link[rel="canonical"]').getAttribute('href')
    check('the canonical address carries no p', canonical !== null && !canonical.includes('p=') && new URL(canonical, app).pathname === '/pricing', canonical)
    const kept = await v.page.evaluate(`JSON.stringify([document.cookie, JSON.stringify(localStorage), JSON.stringify(sessionStorage)])`)
    const cookies = await v.ctx.cookies()
    check('nothing keeps the code: no cookie, nothing in local or session storage', !String(kept).includes(code) && !cookies.some((c) => c.value.includes(code)), { kept, cookies: cookies.map((c) => c.name) })
    const written = await clicksOf(code)
    const row = written[0] ?? {}
    check('ONE row: the code and "/pricing"', written.length === 1 && row.code === code && row.landing_page === '/pricing', written)
    check('…at the time of the click (UTC, within a minute)', Math.abs(Date.parse(String(row.clicked_at)) - started) < 60_000, row.clicked_at)
    check('…and nothing else: id, code, landing_page, clicked_at', JSON.stringify(Object.keys(row).sort()) === JSON.stringify(['clicked_at', 'code', 'id', 'landing_page']), Object.keys(row))
    // a move inside the site and a reload of the clean address send nothing more
    await v.page.reload({ waitUntil: 'networkidle' })
    await v.page.goto(`${app}/features`, { waitUntil: 'networkidle' })
    check('a reload and the next page send nothing more', v.beacons.length === 1 && (await clicksOf(code, 2)).length === 1, v.beacons.length)
    // Home: the canonical address is the site's own, https://qolumns.com/ on production
    const home = await visitor()
    await home.page.goto(`${app}/?p=${code}`, { waitUntil: 'networkidle' })
    await home.page.waitForURL((url) => !url.searchParams.has('p'), { timeout: 10_000 }).catch(() => undefined)
    const homeCanonical = await home.page.locator('link[rel="canonical"]').getAttribute('href')
    check('Home opened with ?p=: canonical is the site\'s address with nothing after it, and the bar ends on /', homeCanonical === `${app.replace(/\/$/, '')}/` || homeCanonical === app.replace(/\/$/, ''), { homeCanonical, url: home.page.url() })
    check('…and its click is the code\'s second, on "/"', (await clicksOf(code, 2)).map((r) => r.landing_page).join() === '/pricing,/')
    await home.ctx.close()
    await v.ctx.close()
  }

  // =========================================================================
  section('B. What is not a person\'s click')
  // =========================================================================
  {
    const scanned = newCode()
    const res = await fetch(`${app}/?p=${scanned}`, { redirect: 'manual', headers: { 'User-Agent': PHONE_UA } })
    await pause(1500)
    check('the page\'s own request (as a mail scanner makes it): served, and nothing written', res.status === 200 && (await clicksOf(scanned, 1)).length === 0, res.status)

    const driven = newCode()
    const d = await visitor({ driven: true })
    await d.page.goto(`${app}/?p=${driven}`, { waitUntil: 'networkidle' })
    await d.page.waitForURL((url) => !url.searchParams.has('p'), { timeout: 10_000 }).catch(() => undefined)
    check('a browser driven by a program (navigator.webdriver): the address cleaned, no click sent', !new URL(d.page.url()).searchParams.has('p') && d.beacons.length === 0, { url: d.page.url(), beacons: d.beacons.length })
    await d.ctx.close()

    const robot = newCode()
    const r = await visitor({ userAgent: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' })
    await r.page.goto(`${app}/?p=${robot}`, { waitUntil: 'networkidle' })
    await r.page.waitForURL((url) => !url.searchParams.has('p'), { timeout: 10_000 }).catch(() => undefined)
    check('a robot\'s user agent: the address cleaned, no click sent', !new URL(r.page.url()).searchParams.has('p') && r.beacons.length === 0, r.beacons.length)
    await r.ctx.close()

    const w = await visitor()
    await w.page.goto(`${app}/features?p=ABC1`, { waitUntil: 'networkidle' })
    await w.page.waitForURL((url) => !url.searchParams.has('p'), { timeout: 10_000 }).catch(() => undefined)
    check('a code of the wrong shape (ABC1): the address cleaned, no click sent', new URL(w.page.url()).search === '' && w.beacons.length === 0, { url: w.page.url(), beacons: w.beacons.length })
    await w.ctx.close()
    check('none of them wrote a row', (await clicksOf(driven, 1)).length + (await clicksOf(robot, 1)).length === 0)
  }

  // =========================================================================
  section('C. POST /api/marketing/partner-click itself')
  // =========================================================================
  {
    const post = (body: string, headers: Record<string, string>) => fetch(`${app}/api/marketing/partner-click`, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8', ...headers }, body })
    const other = newCode()
    const fromRobot = await post(JSON.stringify({ code: other, page: '/' }), { 'User-Agent': 'Googlebot/2.1', Origin: app })
    const fromElsewhere = await post(JSON.stringify({ code: other, page: '/' }), { 'User-Agent': PHONE_UA, Origin: 'https://elsewhere.example' })
    await pause(500)
    check('a robot, or another site: 204 and nothing written', fromRobot.status === 204 && fromElsewhere.status === 204 && (await clicksOf(other, 1)).length === 0, { robot: fromRobot.status, elsewhere: fromElsewhere.status })
    const bad = await post(JSON.stringify({ code: 'ABCD', page: '/' }), { 'User-Agent': PHONE_UA, Origin: app })
    const badPage = await post(JSON.stringify({ code: other, page: 'https://elsewhere.example/' }), { 'User-Agent': PHONE_UA, Origin: app })
    check('not a click (a bad code, a page that is not a path): 400', bad.status === 400 && badPage.status === 400, { bad: bad.status, badPage: badPage.status })
  }

  // =========================================================================
  section('D. GET /api/partner-clicks')
  // =========================================================================
  {
    const since = new Date(Date.now() - 10 * 60_000).toISOString()
    const noToken = await api(`?since=${since}`, null)
    check('no token: 401', noToken.status === 401)
    check('a wrong token: 401', (await api(`?since=${since}`, `${TOKEN}x`)).status === 401)
    check('no since: 400', (await api('')).status === 400)
    check('a since that is not UTC ISO 8601 (yesterday; no zone): 400', (await api('?since=yesterday')).status === 400 && (await api('?since=2026-12-07T10:00:00')).status === 400)
    check('POST: 405', (await api(`?since=${since}`, TOKEN, 'POST')).status === 405)
    const res = await fetch(`${app}/api/partner-clicks?since=${encodeURIComponent(since)}`, { headers: { Authorization: `Bearer ${TOKEN}` } })
    const body = (await res.json()) as Answer
    const mine = body.clicks?.find((c) => c.code === code)
    check('200, never cached', res.status === 200 && res.headers.get('cache-control') === 'no-store', { status: res.status, cacheControl: res.headers.get('cache-control') })
    check('until: the server\'s time, UTC ISO 8601', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(body.until) && Math.abs(Date.parse(body.until) - Date.now()) < 60_000, body.until)
    check('the code, with its two clicks: count 2, first ≤ last, each a UTC time', mine?.count === 2 && Date.parse(mine.first_clicked_at) <= Date.parse(mine.last_clicked_at) && /Z$/.test(mine.first_clicked_at) && /Z$/.test(mine.last_clicked_at), mine)
    check('…and only codes, times and counts', JSON.stringify(Object.keys(body).sort()) === '["clicks","until"]' && body.clicks.every((c) => JSON.stringify(Object.keys(c).sort()) === '["code","count","first_clicked_at","last_clicked_at"]'), body.clicks.slice(0, 2))
    const later = (await api(`?since=${encodeURIComponent(body.until)}`)).json as Answer
    check('since = the last answer\'s until: the code is not listed again (no click since)', Array.isArray(later?.clicks) && !later.clicks.some((c) => c.code === code), later)
  }

  // =========================================================================
  section('E. The table is the server\'s; the footer; the Privacy Policy')
  // =========================================================================
  {
    const anon = { apikey: cfg.anonKey as string, Authorization: `Bearer ${cfg.anonKey as string}` }
    const read = await http('GET', `${cfg.supabaseUrl}/rest/v1/partner_clicks?select=*`, { headers: anon })
    check('the public key cannot read the table', read.status >= 400 || (Array.isArray(read.json) && read.json.length === 0), read.status)
    const write = await http('POST', `${cfg.supabaseUrl}/rest/v1/partner_clicks`, { headers: anon, body: { code: newCode(), landing_page: '/' } })
    check('…nor write to it', write.status >= 400, write.status)
    const call = await http('POST', `${cfg.supabaseUrl}/rest/v1/rpc/partner_clicks_since`, { headers: anon, body: { p_since: '2026-01-01T00:00:00Z' } })
    check('…nor call the function', call.status >= 400, call.status)
    const footer = await http('GET', `${app}/pricing`)
    const html = String(footer.text ?? '')
    const partners = html.indexOf('data-testid="footer-partners"')
    check('the footer has "Partners", to https://qolumnspartners.affonso.io, right after the Affiliate terms', partners > 0 && /href="https:\/\/qolumnspartners\.affonso\.io"[^>]*data-testid="footer-partners"[^>]*>Partners</.test(html) && html.lastIndexOf('Affiliate terms', partners) > partners - 400, html.slice(Math.max(0, partners - 300), partners + 120))
    const privacy = String((await http('GET', `${app}/privacy`)).text ?? '')
    check('the Privacy Policy says what a partner link\'s code is for, and that no cookie or IP address is kept', /partner outreach can carry a short code/.test(privacy) && /no cookie is set for it and your IP address is not kept with it/.test(privacy))
  }
} catch (error) {
  check('the script ran to the end', false, error instanceof Error ? error.message : String(error))
}
await browser.close()
process.exit(finish())
