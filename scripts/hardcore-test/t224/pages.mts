// T-224, the "pages" section of verify-t224 (C1, C3, C4, D4's logo address, F4). Against the real
// servers (the built web app, the local worker and database). No model is asked.
//
// What it proves
//   C1  the middleware: a signed-out visitor is still sent to log-in from /app and /admin; a
//       signed-in business is still sent to /app from the sign-in pages; a public page answers a
//       signed-in visitor with NO new session cookie, even when the session is due a refresh, and
//       the business is still signed in afterwards (the next dashboard page refreshes it)
//   C3  the customer's quote page: the estimate is in the page the server sends (business name and
//       total, no script run), reading it that way records NO view however often, it is never
//       cached and never indexed; a real browser records the view, with one request; no hydration
//       error with the browser in a far time zone; a bad link says why with no request at all
//   C3  the request form's settings: the cache header on a 200, none with fresh=1 or on a refusal;
//       the form page asks for them zero times (the server hands them over); "Try it yourself"
//       asks once, with fresh=1
//   C3  Murph's call screen is a script of its own, and a business without her never loads it
//   C4  the two embed scripts' cache header; a built script is still "immutable"
//   D4  the logo's own lasting address in the form's settings, the quote and the branding page,
//       its redirect and cache header; another business's picture gets no address
//   F4  /get-app is in neither the sitemap nor /llms.txt, and still redirects
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import type { Harness, Row } from '../t201/harness.mts'
import { ROOT, http, sessionCookieHeader } from '../lib.mjs'
import { FORM_ANSWERS, browserCookies, createService, formService, get, request, sleep, words } from './kit.mts'

/** Words only the call screen's own code holds (AssistantCall.tsx, lib/assistant/call-client.ts) */
const CALL_SCREEN_MARKS = ['/api/public/assistant/call-back', '/api/public/assistant/referee']
const HYDRATION = /hydrat|did not match|Minified React error #(418|423|425)/i

/** Every built script that holds one of the marks */
function chunksWith(marks: string[]): string[] {
  const dir = path.join(ROOT, 'apps/web/.next/static/chunks')
  if (!existsSync(dir)) return []
  const found: string[] = []
  const walk = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const full = path.join(folder, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (name.endsWith('.js') && marks.some((mark) => readFileSync(full, 'utf8').includes(mark))) found.push(path.relative(dir, full))
    }
  }
  walk(dir)
  return found
}

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app, cfg } = h
  const biz = await h.business('t224p')
  const key = await h.siteKey(biz)
  const service = await createService(biz, formService())
  const other = await h.business('t224q')
  if (!service.live) throw new Error(`the fixture service is not live: ${JSON.stringify(service.made.json).slice(0, 300)}`)
  const sent = await request(key, service.id, 'Quinn Quotepage', FORM_ANSWERS())
  const link = `/q/${sent.id}?token=${encodeURIComponent(sent.token)}`
  const row = async (): Promise<Row> => (await rows('quotes', `id=eq.${sent.id}&select=status,viewed_at`))[0] ?? {}

  // =========================================================================
  section('C1. The middleware asks who you are only where it matters')
  // =========================================================================
  const signedOut = { app: await get('/app'), admin: await get('/admin'), reset: await get('/reset-password') }
  check('signed out: /app goes to log-in, with the way back', signedOut.app.status === 307 && signedOut.app.location.endsWith('/login?next=%2Fapp'), [signedOut.app.status, signedOut.app.location])
  check('…/admin goes to log-in, and /reset-password to "the link has expired"', /\/login\?next=/.test(signedOut.admin.location) && signedOut.reset.location.endsWith('/forgot-password?notice=link-expired'), [signedOut.admin.location, signedOut.reset.location])
  const signedIn: Record<string, string> = {}
  for (const page of ['/login', '/signup', '/forgot-password', '/admin']) signedIn[page] = (await get(page, biz.cookie)).location
  check('signed in: the three sign-in pages, and /admin for a business, go to /app', Object.values(signedIn).every((location) => new URL(location || 'http://none', app).pathname === '/app'), signedIn)

  // a session that is DUE a refresh (its time has passed), as a business's browser holds after an hour away
  const session = await h.sb.signIn(biz.email, biz.password)
  const due = { Cookie: sessionCookieHeader(cfg, { ...session, expires_at: Math.floor(Date.now() / 1000) - 120, expires_in: 0 }) }
  const publicPages = ['/', '/pricing', `/embed/${key}`, link, `/api/public/widget/config?tenantKey=${key}`]
  const answered: Array<[string, number, number]> = []
  for (const page of publicPages) {
    const got = await get(page, due)
    answered.push([page.split('?')[0]!, got.status, got.setCookie.length])
  }
  check('a signed-in visitor on a public page (home, pricing, the form, a customer\'s quote, the form\'s settings) is answered with no session cookie, though the session is due a refresh', answered.every(([, status, cookies]) => status === 200 && cookies === 0), answered)
  const dashboard = await get('/app', due)
  check('…and is still signed in: the next dashboard page opens, and refreshes the session there', dashboard.status === 200 && dashboard.setCookie.some((cookie) => /auth-token/.test(cookie)), [dashboard.status, dashboard.location, dashboard.setCookie.length])

  // one of the two public routes that look for a signed-in business: its own test request from "Try it yourself".
  // The middleware no longer refreshes a session on a public path, so the route must do it itself.
  const again = await h.sb.signIn(biz.email, biz.password)
  const dueAgain = { Cookie: sessionCookieHeader(cfg, { ...again, expires_at: Math.floor(Date.now() / 1000) - 120, expires_in: 0 }) }
  const testBody = { tenantKey: key, serviceId: service.id, customer: { name: 'Owen Owntest', email: 'owen.owntest@example.com', phone: '(555) 224-0104' }, job: { postcodeOrZip: '63021', answers: FORM_ANSWERS() }, source: { type: 'widget' }, ownTest: true }
  const ownTest = await http('POST', `${app}/api/public/quotes`, { headers: dueAgain, body: testBody, timeoutMs: 150_000 })
  const ownTestId = String((ownTest.json as { quoteId?: string } | null)?.quoteId ?? '')
  const marked = ownTestId ? (await rows('quotes', `id=eq.${ownTestId}&select=is_test`))[0]?.is_test : undefined
  check('the business\'s own test request, sent with a session that is due a refresh, is still known as its own: it is marked a test', ownTest.ok && marked === true, [ownTest.status, ownTest.json, marked])
  const stranger = await http('POST', `${app}/api/public/quotes`, { body: { ...testBody, customer: { ...testBody.customer, name: 'Sly Stranger', email: 'sly.stranger@example.com' } }, timeoutMs: 150_000 })
  check('…and the same request with no session is refused, never taken as a real one', !stranger.ok, [stranger.status, stranger.json])

  // =========================================================================
  section('C3. The customer\'s quote page: the estimate comes with the page, and reading it is not a view')
  // =========================================================================
  check('(a request priced 41 × 18 + 20 × 7.35 = 885 and sent)', sent.quote.status === 'sent' && Number((sent.quote.pricing_json as { total?: number } | null)?.total) === 885 && !!sent.token, { status: sent.quote.status })
  const first = await get(link)
  const text = words(first.body)
  check('the page as the server sends it, no script run, has the business\'s name and the total', first.status === 200 && text.includes(biz.name) && /885/.test(text), text.slice(0, 300))
  check('…it is never kept by a browser or a proxy (private, no-store)', /no-store/.test(first.cache) && /private/.test(first.cache), first.cache)
  check('…and never indexed', /<meta[^>]+name="robots"[^>]+content="[^"]*noindex/.test(first.body) || /noindex/.test(first.robots))
  await get(link)
  await get(link)
  await sleep(1500)
  const unread = await row()
  check('read that way three times (a mail scanner, a link preview): NO view is recorded and the quote is still "sent"', unread.viewed_at === null && unread.status === 'sent', unread)
  const noToken = await get(`/q/${sent.id}`)
  const wrongToken = await get(`/q/${sent.id}?token=not-the-token`)
  check('a link with no token says "Missing access token"; a wrong one "Quote not found or invalid token"', words(noToken.body).includes('Missing access token') && words(wrongToken.body).includes('Quote not found or invalid token'), [words(noToken.body).slice(0, 160), words(wrongToken.body).slice(0, 160)])
  check('…and neither shows anything of the quote', !words(noToken.body).includes('885') && !words(wrongToken.body).includes('885'))

  // =========================================================================
  section('C3. The form\'s settings: kept for a minute, fresh when asked, handed over by the page')
  // =========================================================================
  const config = await get(`/api/public/widget/config?tenantKey=${key}`)
  const fresh = await get(`/api/public/widget/config?tenantKey=${key}&fresh=1`)
  const unknown = await get('/api/public/widget/config?tenantKey=tkey_not_a_key_t224')
  check('the form\'s settings answer with "public, s-maxage=60, stale-while-revalidate=300"', config.status === 200 && config.cache === 'public, s-maxage=60, stale-while-revalidate=300', [config.status, config.cache])
  check('…with fresh=1 the same settings come with no such header', fresh.status === 200 && !/s-maxage|public/.test(fresh.cache) && JSON.stringify(JSON.parse(fresh.body)) === JSON.stringify(JSON.parse(config.body)), fresh.cache)
  check('…and a refusal (an unknown key, 400) is never kept', unknown.status === 400 && !/s-maxage|public/.test(unknown.cache), [unknown.status, unknown.cache])

  // =========================================================================
  section('C4 and F4. The embed scripts\' cache header; /get-app out of the sitemap')
  // =========================================================================
  // T-227: the script is qolumns-app.js; /widget.js answers with the same file (a rewrite), under the same rule
  const appJs = await get('/qolumns-app.js')
  const widgetJs = await get('/widget.js')
  const loaderJs = await get('/iframe-loader.js')
  check('/qolumns-app.js, /widget.js and /iframe-loader.js answer with "public, max-age=300, stale-while-revalidate=86400"', [appJs, widgetJs, loaderJs].every((file) => file.status === 200 && file.cache === 'public, max-age=300, stale-while-revalidate=86400') && widgetJs.body === appJs.body, [appJs.cache, widgetJs.cache, loaderJs.cache])
  const builtScript = /src="(\/_next\/static\/[^"]+\.js)"/.exec((await get('/')).body)?.[1] ?? ''
  const built = builtScript ? await get(builtScript) : null
  check('…and a built script is still "immutable"', !!built && built.status === 200 && /immutable/.test(built.cache), [builtScript, built?.cache])
  const sitemap = await get('/sitemap.xml')
  const llms = await get('/llms.txt')
  const getApp = await get('/get-app')
  check('/get-app is in neither /sitemap.xml nor /llms.txt (both still answer, with the pricing page in them)', sitemap.status === 200 && llms.status === 200 && !sitemap.body.includes('/get-app') && !llms.body.includes('/get-app') && sitemap.body.includes('/pricing') && llms.body.includes('/pricing'))
  check('…and /get-app still redirects', getApp.status >= 300 && getApp.status < 400 && getApp.location !== '', [getApp.status, getApp.location])

  // =========================================================================
  section('D4. The logo by its own lasting address')
  // =========================================================================
  const picture = async (tenantId: string, name: string) =>
    String((await h.sb.insert('assets', { tenant_id: tenantId, type: 'image', file_name: `${name}.png`, content_type: 'image/png', size_bytes: 2048, r2_key: `${tenantId}/branding/t224-${h.shortId()}-${name}.png` })).id)
  const setLogo = async (logoAssetId: string) => {
    const branding = ((await rows('tenants', `id=eq.${biz.tenantId}&select=branding_json`))[0]?.branding_json as Record<string, unknown> | null) ?? {}
    h.expectOk('set the logo', await h.patch('tenants', `id=eq.${biz.tenantId}`, { branding_json: { ...branding, logoAssetId } }))
  }
  const logoInSettings = async () => (JSON.parse((await get(`/api/public/widget/config?tenantKey=${key}&fresh=1`)).body) as { branding?: { logoUrl?: string | null } }).branding?.logoUrl ?? null
  const ownLogo = await picture(biz.tenantId, 'logo')
  const theirs = await picture(other.tenantId, 'their-photo')
  await setLogo(ownLogo)
  const address = `/api/public/logo/${ownLogo}`
  const onQuote = await http('GET', `${app}/api/public/quotes/${sent.id}?token=${encodeURIComponent(sent.token)}&poll=1`)
  const onBranding = await http('GET', `${app}/api/tenant/branding`, { headers: biz.cookie })
  check('the form\'s settings give the logo as /api/public/logo/<id> (it used to be a storage address signed afresh each time)', (await logoInSettings()) === address, await logoInSettings())
  check('…so do the customer\'s quote and the branding settings', (onQuote.json as { business?: { logoUrl?: string } } | null)?.business?.logoUrl === address && (onBranding.json as { logoUrl?: string } | null)?.logoUrl === address, [(onQuote.json as { business?: unknown } | null)?.business, (onBranding.json as { logoUrl?: unknown } | null)?.logoUrl])
  const logo = await get(address)
  check('…that address sends the browser on to the picture (302) and may be kept for ten minutes', logo.status === 302 && logo.cache === 'public, max-age=600' && logo.location.includes('/branding/t224-'), [logo.status, logo.cache, logo.location.slice(0, 120)])
  await setLogo(theirs)
  check('a logo id that points at ANOTHER business\'s picture gets no address, and the address of that picture answers 404', (await logoInSettings()) === null && (await get(`/api/public/logo/${theirs}`)).status === 404, await logoInSettings())
  await setLogo(ownLogo)

  // =========================================================================
  section('C3 in a browser: the view is recorded by a real visit; the form asks for nothing; no call screen is loaded')
  // =========================================================================
  const callChunks = chunksWith(CALL_SCREEN_MARKS)
  check('the build keeps Murph\'s call screen in a script of its own', callChunks.length >= 1, callChunks)
  {
    const { browserDeps } = await import('../browser.mjs')
    const browser = await browserDeps().chromium.launch()
    try {
      // a visitor far from the server's clock: the date on the page must not differ between server and browser
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', timezoneId: 'Pacific/Auckland', locale: 'en-NZ' })
      const watch = async (address: string, ready: string) => {
        const page = await ctx.newPage()
        const asked: string[] = []
        const errors: string[] = []
        const scripts: Array<Promise<string>> = []
        page.on('request', (req: { url(): string }) => asked.push(req.url()))
        page.on('console', (message: { type(): string; text(): string }) => {
          if (message.type() === 'error') errors.push(message.text())
        })
        page.on('pageerror', (error: Error) => errors.push(error.message))
        page.on('response', (res: { url(): string; text(): Promise<string> }) => {
          if (res.url().includes('/_next/static/') && res.url().split('?')[0]!.endsWith('.js')) scripts.push(res.text().catch(() => ''))
        })
        await page.goto(`${app}${address}`, { waitUntil: 'networkidle' })
        const shown = await page.locator(ready).first().waitFor({ timeout: 30_000 }).then(() => true, () => false)
        // her script, when a page loads it, is fetched when the browser is idle (within two seconds)
        await page.waitForTimeout(3000)
        const bodies = await Promise.all(scripts)
        const said = shown ? '' : (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200)
        return { page, asked, errors, shown, said, scripts: bodies.length, callScreen: bodies.some((body) => CALL_SCREEN_MARKS.some((mark) => body.includes(mark))) }
      }

      const quotePage = await watch(link, '[data-testid=business-name]')
      const reads = quotePage.asked.filter((url) => url.includes(`/api/public/quotes/${sent.id}`) && !url.includes('poll'))
      let seen = await row()
      for (let i = 0; i < 10 && seen.viewed_at === null; i++) {
        await sleep(1000)
        seen = await row()
      }
      check('opened in a real browser, the quote page shows the estimate', quotePage.shown && (await quotePage.page.locator('body').innerText()).includes('885'), quotePage.said)
      check('…the view IS recorded now, by one request of the page\'s own: the quote is "viewed"', typeof seen.viewed_at === 'string' && seen.status === 'viewed' && reads.length === 1, { row: seen, reads: reads.length })
      check('…the browser took the server\'s page over with no error (a visitor in Auckland)', !quotePage.errors.some((line) => HYDRATION.test(line)), quotePage.errors.slice(0, 4))
      check(`…and none of the ${quotePage.scripts} scripts it loaded is Murph's call screen (this business does not have her)`, quotePage.scripts > 0 && !quotePage.callScreen)
      await quotePage.page.close()

      const badLink = await watch(`/q/${sent.id}`, 'text=Missing access token')
      check('a link with no token says so at once, and asks the server for nothing', badLink.shown && !badLink.asked.some((url) => url.includes('/api/public/quotes')), badLink.said || badLink.asked.filter((url) => url.includes('/api/')))
      await badLink.page.close()

      const formPage = await watch(`/embed/${key}`, '#contact-name')
      check('the form page shows the form without asking for its settings (the server handed them over)', formPage.shown && formPage.asked.filter((url) => url.includes('/api/public/widget/config')).length === 0, formPage.said || formPage.asked.filter((url) => url.includes('/api/')))
      check('…with the logo at its lasting address, no error, and no call screen loaded', (await formPage.page.locator(`img[src="${address}"]`).count()) >= 1 && !formPage.errors.some((line) => HYDRATION.test(line)) && !formPage.callScreen, [await formPage.page.locator('img').evaluateAll((imgs: Element[]) => imgs.map((img) => img.getAttribute('src'))), formPage.errors.slice(0, 3)])
      await formPage.page.close()
      await ctx.close()

      const own = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
      await own.addCookies(browserCookies(biz))
      const tryIt = await own.newPage()
      const tryAsked: string[] = []
      tryIt.on('request', (req: { url(): string }) => tryAsked.push(req.url()))
      await tryIt.goto(`${app}/app/try-it`, { waitUntil: 'networkidle' })
      await tryIt.locator('#contact-name').first().waitFor({ timeout: 30_000 }).catch(() => undefined)
      const settingsAsked = tryAsked.filter((url) => url.includes('/api/public/widget/config'))
      check('"Try it yourself" asks for the settings once, fresh (the business sees a change it has just made)', settingsAsked.length === 1 && settingsAsked[0]!.includes('fresh=1'), settingsAsked.length ? settingsAsked : (await tryIt.locator('body').innerText().catch(() => '')).slice(0, 200))
      await own.close()
    } finally {
      await browser.close()
    }
  }
}
