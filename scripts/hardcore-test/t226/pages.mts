// T-226, the "pages" section of verify-t226 (F, G, B4, H2, H3). Against the real servers (the built web
// app, the local worker and database). No model is asked, nothing is sent to Meta, no email.
//
// What it proves
//   F1  a business that chose no colour (none stored, or the old blue every business was given) shows
//       Qolumns' green on its form, its quote link and its estimate page; a colour it chose still wins
//   F2  a percentage line stored before T-183 ("<answer> surcharge (+N%)") reads from its question
//   F3  one money format on a quote page: a line's rate is written like the total (a US business, a UK
//       business in pounds, a UK business in dollars)
//   F4  the logo on the estimate page is larger (56 px tall on a phone, 64 px from 640 px)
//   G   the cookie banner: asked of UK / EU / Swiss visitors only (q_ask), the pixel only after "Accept",
//       never with Global Privacy Control. Only where the build has a pixel id (checked by NAME)
//   B4  Home and Pricing in pounds for a UK visitor in the page the server sends, dollars for the others,
//       no VAT words; /features is never rewritten
//   H2  the error screen is not loaded by a normal page; the door that stands for it is small
//   H3  /trades: no lone card on the last row of the templates grid at 390, 768, 1024 and 1280 px
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import type { Harness, Row } from '../t201/harness.mts'
import { ROOT, http } from '../lib.mjs'
import { FORM_ANSWERS, createService, formService, get, words, type Biz } from '../t224/kit.mts'

const JUNIPER = '#205e56'
const OLD_BLUE = '#2563eb'
const OWN_COLOUR = '#1E3A5F'
/** Words only the error screen's own code holds (components/errors/GlobalErrorScreen.tsx) */
const ERROR_SCREEN_MARK = 'The page could not be shown'
/** A wide picture (400 × 100) the browser is given for the logo's address */
const WIDE_LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100" viewBox="0 0 400 100"><rect width="400" height="100" fill="#205E56"/></svg>'
const MONEY = /(US\$|CA\$|A\$|NZ\$|\$|£|€)\s?\d/g

const STATIC = path.join(ROOT, 'apps/web/.next/static/chunks')
function builtScripts(): string[] {
  const found: string[] = []
  const walk = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const full = path.join(folder, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (name.endsWith('.js')) found.push(full)
    }
  }
  if (existsSync(STATIC)) walk(STATIC)
  return found
}

/** One customer request through the public route, with a postcode of the business's country */
async function ask(h: Harness, tenantKey: string, serviceId: string, customer: string, postcode: string) {
  const sent = await http('POST', `${h.app}/api/public/quotes`, {
    body: {
      tenantKey,
      serviceId,
      customer: { name: customer, email: `${customer.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`, phone: '(555) 226-0107' },
      job: { postcodeOrZip: postcode, answers: FORM_ANSWERS() },
      source: { type: 'widget' },
    },
    timeoutMs: 150_000,
  })
  const json = sent.json as { quoteId?: string; token?: string; quoteViewUrl?: string } | null
  const id = String(json?.quoteId ?? '')
  const token = String(json?.token ?? (json?.quoteViewUrl ? new URL(json.quoteViewUrl, h.app).searchParams.get('token') : '') ?? '')
  const quote = id ? await h.waitForQuote(id, (row) => ['sent', 'viewed', 'pending_review'].includes(String(row.status))) : ({} as Row)
  return { id, token, sent, quote, link: `/q/${id}?token=${encodeURIComponent(token)}` }
}

/** The money symbols written on a page (the symbol before each figure) */
const symbolsIn = (text: string) => [...new Set([...text.matchAll(MONEY)].map((m) => m[1]))]

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app } = h

  // A US business (colours, logo, money in dollars), a UK business in pounds, a UK business in dollars
  const us = await h.business('t226pg')
  const usKey = await h.siteKey(us)
  const usService = await createService(us, formService())
  if (!usService.live) throw new Error(`the fixture service is not live: ${JSON.stringify(usService.made.json).slice(0, 300)}`)
  const usQuote = await ask(h, usKey, usService.id, 'Paula Pagecheck', '63021')
  const slug = String((await rows('tenants', `id=eq.${us.tenantId}&select=slug`))[0]?.slug ?? '')
  const brandingOf = async (biz: Biz) => ((await rows('tenants', `id=eq.${biz.tenantId}&select=branding_json`))[0]?.branding_json as Record<string, unknown> | null) ?? {}
  const setColour = async (colour: string | null) => {
    const { primaryColor: _dropped, ...rest } = await brandingOf(us)
    h.expectOk('set the colour', await h.patch('tenants', `id=eq.${us.tenantId}`, { branding_json: colour ? { ...rest, primaryColor: colour } : rest }))
  }

  // =========================================================================
  section('F1. Brand green by default; a colour the business chose still wins (what the routes hand over)')
  // =========================================================================
  const handed = async () => {
    const config = JSON.parse((await get(`/api/public/widget/config?tenantKey=${usKey}&fresh=1`)).body) as { branding?: { primaryColor?: string | null } }
    const quote = (await http('GET', `${app}/api/public/quotes/${usQuote.id}?token=${encodeURIComponent(usQuote.token)}&poll=1`)).json as { branding?: { primaryColor?: string } } | null
    return { form: config.branding?.primaryColor ?? null, quote: quote?.branding?.primaryColor ?? null, quoteHasKey: !!quote?.branding && 'primaryColor' in quote.branding }
  }
  check('(a request priced 41 × 18 + 20 × 7.35 = 885 and sent)', usQuote.quote.status === 'sent' && Number((usQuote.quote.pricing_json as { total?: number } | null)?.total) === 885, { status: usQuote.quote.status, sent: usQuote.sent.status })
  await setColour(OLD_BLUE)
  const blue = await handed()
  check('a business with the old stored blue (#2563eb, which every business was given) hands NO colour to its form or its quote, so they stay green', blue.form === null && blue.quote === null, blue)
  await setColour(null)
  const none = await handed()
  check('…and so does a business with no colour stored at all', none.form === null && none.quote === null, none)
  await setColour(OWN_COLOUR)
  const own = await handed()
  check(`a business that chose ${OWN_COLOUR} keeps it on its form and its quote`, own.form?.toUpperCase() === OWN_COLOUR && own.quote?.toUpperCase() === OWN_COLOUR, own)
  const brandingRoute = async () => (await http('GET', `${app}/api/tenant/branding`, { headers: us.cookie })).json as { branding?: { primaryColor?: string } } | null
  const ownSetting = await brandingRoute()
  await setColour(OLD_BLUE)
  const blueSetting = await brandingRoute()
  check('the branding settings show the business what its customers see: the green for the old blue, its own colour when chosen', String(blueSetting?.branding?.primaryColor ?? '').toLowerCase() === JUNIPER && String(ownSetting?.branding?.primaryColor ?? '').toUpperCase() === OWN_COLOUR, [blueSetting?.branding?.primaryColor, ownSetting?.branding?.primaryColor])

  // =========================================================================
  section('F2 and F3. A line named from its question; one money format on the quote page')
  // =========================================================================
  // F2: a line as the engine wrote it before T-183, on a quote whose request answered the question
  const breakdown = ((usQuote.quote.pricing_json as { breakdown?: Array<Record<string, unknown>> } | null)?.breakdown ?? [])
  const requestId = String((await rows('quotes', `id=eq.${usQuote.id}&select=quote_request_id`))[0]?.quote_request_id ?? '')
  const answers = ((await rows('quote_requests', `id=eq.${requestId}&select=job_answers`))[0]?.job_answers as unknown[] | null) ?? []
  h.expectOk('add the old answer', await h.patch('quote_requests', `id=eq.${requestId}`, { job_answers: [...answers, { fieldId: 'wallpaper_supplied', value: 'please_supply_it' }] }))
  const pricing = usQuote.quote.pricing_json as Record<string, unknown>
  h.expectOk('add the old line', await h.patch('quotes', `id=eq.${usQuote.id}`, { pricing_json: { ...pricing, breakdown: [...breakdown, { label: 'Please supply it surcharge (+15%)', amount: 0 }] } }))
  const viewed = (await http('GET', `${app}/api/public/quotes/${usQuote.id}?token=${encodeURIComponent(usQuote.token)}&poll=1`)).json as { pricing?: { breakdown?: Array<{ label?: string }> } } | null
  const labels = (viewed?.pricing?.breakdown ?? []).map((line) => String(line.label ?? ''))
  check('a line stored as "Please supply it surcharge (+15%)", for the answer "please_supply_it", reads "Wallpaper supplied: Please supply it (+15%)"', labels.includes('Wallpaper supplied: Please supply it (+15%)') && !labels.some((label) => label.includes('surcharge')), labels)
  const page = words((await get(usQuote.link)).body)
  check('…on the estimate page as the server sends it, too', page.includes('Wallpaper supplied: Please supply it') && !page.includes('Please supply it surcharge'), page.slice(0, 400))
  check('…and the amounts and the total are unchanged (885)', Number((viewed as { pricing?: { total?: number } } | null)?.pricing?.total) === 885, viewed?.pricing)

  // F3: the same quote page for a US business, a UK business in pounds and a UK business in dollars
  const ukGbp = await h.business('t226pk', { region: 'GB', currency: 'GBP' })
  const ukUsd = await h.business('t226pd', { region: 'GB', currency: 'USD' })
  const moneyCases: Array<{ who: string; link: string; total: string; ok: boolean; detail: unknown }> = []
  for (const [who, biz, expected] of [['a UK business in pounds', ukGbp, '£'], ['a UK business that charges in dollars', ukUsd, 'US$']] as const) {
    const key = await h.siteKey(biz)
    const service = await createService(biz, formService())
    const quote = service.live ? await ask(h, key, service.id, `Morgan ${who.split(' ').at(-1)}`, 'SW1A 1AA') : null
    const ready = !!quote && Number((quote.quote.pricing_json as { total?: number } | null)?.total) === 885
    moneyCases.push({ who, link: quote?.link ?? '', total: expected, ok: ready, detail: ready ? null : { made: service.made.status, live: service.live, sent: quote?.sent.status, json: JSON.stringify(quote?.sent.json ?? service.made.json).slice(0, 200), status: quote?.quote.status } })
  }
  moneyCases.unshift({ who: 'a US business', link: usQuote.link, total: '$', ok: true, detail: null })
  for (const one of moneyCases) {
    if (!one.ok) {
      check(`(${one.who}: a request priced 885 and sent)`, false, one.detail)
      continue
    }
    const text = words((await get(one.link)).body)
    const rate = /(\S*?)\s?\d[\d,.]*\s?× 41/.exec(text)?.[1] ?? ''
    const symbols = symbolsIn(text)
    check(`the estimate page of ${one.who} writes every amount one way, "${one.total}", a line's rate (× 41 sq ft) included`, symbols.length === 1 && symbols[0] === one.total && rate.endsWith(one.total), { symbols, rate, sample: [...text.matchAll(MONEY)].slice(0, 8).map((m) => text.slice(m.index ?? 0, (m.index ?? 0) + 14)) })
  }

  // =========================================================================
  section('B4. Home and Pricing: pounds for a UK visitor in the page the server sends, dollars for the others')
  // =========================================================================
  for (const pathname of ['/', '/pricing']) {
    const gb = await get(pathname, { 'x-vercel-ip-country': 'GB' })
    const us2 = await get(pathname, { 'x-vercel-ip-country': 'US' })
    const nobody = await get(pathname)
    const gbText = words(gb.body)
    const usText = words(us2.body)
    check(`${pathname} for a UK visitor shows £49 and £99 and says "Prices for UK businesses", with no $49 and no "plus tax"`, gb.status === 200 && gbText.includes('£49') && gbText.includes('£99') && gbText.includes('Prices for UK businesses') && !gbText.includes('$49') && !/plus tax/i.test(gbText), [gb.status, gbText.match(/.{0,40}(£|\$)\s?49.{0,40}/)?.[0]])
    check(`…for a US visitor (and one whose country is not known) it shows $49 and $99 and says "Prices in US dollars"`, [usText, words(nobody.body)].every((text) => text.includes('$49') && text.includes('$99') && text.includes('Prices in US dollars') && !text.includes('£49')), usText.match(/.{0,40}(£|\$)\s?49.{0,40}/)?.[0])
    check('…and neither says "VAT"', !/\bVAT\b/.test(gbText) && !/\bVAT\b/.test(usText), [gbText.match(/.{0,60}\bVAT\b.{0,60}/)?.[0], usText.match(/.{0,60}\bVAT\b.{0,60}/)?.[0]])
  }
  const cookiesOf = (got: { setCookie: string[] }) => got.setCookie.map((cookie) => cookie.split(';')[0]).join('; ')
  const asGb = await get('/pricing', { 'x-vercel-ip-country': 'GB' })
  const asNl = await get('/pricing', { 'x-vercel-ip-country': 'NL' })
  const asCh = await get('/pricing', { 'x-vercel-ip-country': 'CH' })
  const asUs = await get('/pricing', { 'x-vercel-ip-country': 'US' })
  check('a UK, a Dutch and a Swiss visitor are told to be asked about cookies (q_ask=1, with q_cc of their country)', [['GB', asGb], ['NL', asNl], ['CH', asCh]].every(([cc, got]) => cookiesOf(got as typeof asGb).includes(`q_cc=${cc}`) && cookiesOf(got as typeof asGb).includes('q_ask=1')), [cookiesOf(asGb), cookiesOf(asNl), cookiesOf(asCh)])
  check('…a US visitor is not (q_cc=US, no q_ask)', cookiesOf(asUs).includes('q_cc=US') && !cookiesOf(asUs).includes('q_ask'), cookiesOf(asUs))
  check('…and a Dutch visitor still sees dollars (pounds are for the UK only)', words(asNl.body).includes('$49') && !words(asNl.body).includes('£49'))
  const features = await fetch(`${app}/features`, { headers: { 'x-vercel-ip-country': 'GB' } })
  check('/features for a UK visitor is served as it is (no rewrite)', features.status === 200 && !features.headers.get('x-middleware-rewrite'), [features.status, features.headers.get('x-middleware-rewrite')])

  // =========================================================================
  section('H2. The error screen is not part of a normal page')
  // =========================================================================
  const scripts = builtScripts()
  const screenChunks = scripts.filter((file) => readFileSync(file, 'utf8').includes(ERROR_SCREEN_MARK)).map((file) => path.relative(STATIC, file))
  const door = scripts.filter((file) => /[\\/]app[\\/]global-error-[^\\/]+\.js$/.test(file))
  const doorBytes = door.length ? statSync(door[0]!).size : -1
  check('the build keeps the error screen in a script of its own, apart from the small door every page carries (under 1,500 bytes; it was 3,623)', screenChunks.length >= 1 && !screenChunks.some((file) => file.includes('global-error')) && door.length === 1 && doorBytes > 0 && doorBytes < 1500, { screenChunks, door: door.map((file) => path.relative(STATIC, file)), doorBytes })

  // =========================================================================
  section('F1, F4, G, H2, H3 in a browser')
  // =========================================================================
  // the cookie banner exists only where the build has a pixel id (NEXT_PUBLIC_META_PIXEL_ID, by name)
  const pixelChunk = scripts.find((file) => readFileSync(file, 'utf8').includes('"data-testid":"cookie-banner"'))
  const pixelInBuild = !!pixelChunk && !readFileSync(pixelChunk, 'utf8').includes('.env.NEXT_PUBLIC_META_PIXEL_ID')
  console.log(`   (NEXT_PUBLIC_META_PIXEL_ID is ${pixelInBuild ? '' : 'NOT '}set in this build${pixelInBuild ? '' : ': the banner and the pixel cannot be shown; only what holds without them is checked'})`)

  const { browserDeps } = await import('../browser.mjs')
  const browser = await browserDeps().chromium.launch()
  try {
    type Page = Awaited<ReturnType<Awaited<ReturnType<typeof browser.newContext>>['newPage']>>
    const varOf = (page: Page, selector: string) =>
      page.locator(selector).first().evaluate((el: Element) => getComputedStyle(el).getPropertyValue('--color-primary').trim().toLowerCase()).catch((error: Error) => `(none: ${error.message.slice(0, 80)})`)

    // ---- F1: what the customer sees -------------------------------------------------------------
    const colours = async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
      const page = await ctx.newPage()
      const seen: Record<string, string> = {}
      await page.goto(`${app}/embed/${usKey}`, { waitUntil: 'networkidle' })
      seen.form = await varOf(page, '#contact-name')
      if (slug) {
        await page.goto(`${app}/quote/${slug}`, { waitUntil: 'networkidle' })
        seen.quoteLink = await varOf(page, 'button')
      }
      await page.goto(`${app}${usQuote.link}`, { waitUntil: 'networkidle' })
      seen.estimate = await varOf(page, '[data-testid=business-name]')
      await ctx.close()
      return seen
    }
    await setColour(OLD_BLUE)
    const blueSeen = await colours()
    check('in a browser, the form, the quote link and the estimate page of a business with the old stored blue are green (#205E56)', !!slug && Object.values(blueSeen).length === 3 && Object.values(blueSeen).every((value) => value === JUNIPER), { slug, ...blueSeen })
    await setColour(OWN_COLOUR)
    const ownSeen = await colours()
    check(`…and of a business that chose ${OWN_COLOUR}, that colour`, Object.values(ownSeen).length === 3 && Object.values(ownSeen).every((value) => value === OWN_COLOUR.toLowerCase()), ownSeen)

    // ---- F4: the logo ----------------------------------------------------------------------------
    const asset = await h.sb.insert('assets', { tenant_id: us.tenantId, type: 'image', file_name: 'logo.svg', content_type: 'image/svg+xml', size_bytes: 300, r2_key: `${us.tenantId}/branding/t226-${h.shortId()}-logo.svg` })
    h.expectOk('set the logo', await h.patch('tenants', `id=eq.${us.tenantId}`, { branding_json: { ...(await brandingOf(us)), logoAssetId: String(asset.id) } }))
    const logoAt = async (width: number) => {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
      await ctx.route('**/api/public/logo/**', (route: { fulfill(options: { status: number; contentType: string; body: string }): Promise<void> }) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: WIDE_LOGO }))
      const page = await ctx.newPage()
      await page.goto(`${app}${usQuote.link}`, { waitUntil: 'networkidle' })
      const box = await page.locator('[data-testid=business-logo]').first().boundingBox({ timeout: 15_000 }).catch(() => null)
      await ctx.close()
      return box ? { height: Math.round(box.height), width: Math.round(box.width) } : null
    }
    const phoneLogo = await logoAt(390)
    const wideLogo = await logoAt(1280)
    check('on the estimate page a wide logo is 56 px tall on a phone (it was 44), and no wider than 160 px', !!phoneLogo && phoneLogo.height === 56 && phoneLogo.width <= 160, phoneLogo)
    check('…and 64 px tall from 640 px wide, no wider than 208 px', !!wideLogo && wideLogo.height === 64 && wideLogo.width <= 208, wideLogo)

    // ---- G and H2: the cookie banner, the pixel, and the scripts a normal page loads ------------
    const visit = async (country: string | null, address: string, options: { gpc?: boolean; cookies?: Array<{ name: string; value: string }> } = {}) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', ...(country && { extraHTTPHeaders: { 'x-vercel-ip-country': country } }) })
      // nothing leaves this machine for Meta: the request is seen (asked) and stopped there
      await ctx.route(/facebook\.(net|com)/, (route: { abort(): Promise<void> }) => route.abort())
      // as text: a function would be compiled with a helper (__name) the page does not have, and throw before it ran
      if (options.gpc) await ctx.addInitScript({ content: "Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true, configurable: true })" })
      if (options.cookies?.length) await ctx.addCookies(options.cookies.map((cookie) => ({ ...cookie, url: new URL(app).origin })))
      const page = await ctx.newPage()
      const asked: string[] = []
      page.on('request', (req: { url(): string }) => asked.push(req.url()))
      await page.goto(`${app}${address}`, { waitUntil: 'networkidle' })
      // the pixel is added once the page is idle (lazyOnload)
      await page.waitForTimeout(2500)
      return { ctx, page, asked, pixel: () => asked.some((url) => url.includes('connect.facebook.net')), banner: () => page.locator('[data-testid=cookie-banner]').isVisible() }
    }

    // H2: list the scripts of /, /pricing, a quote page and the form
    const loaded: Record<string, string[]> = {}
    for (const [name, address] of [['home', '/'], ['pricing', '/pricing'], ['estimate page', usQuote.link], ['form', `/embed/${usKey}`]] as const) {
      const one = await visit('US', address)
      loaded[name] = one.asked.filter((url) => url.includes('/_next/static/') && url.split('?')[0]!.endsWith('.js')).map((url) => url.split('/_next/static/chunks/')[1] ?? url)
      await one.ctx.close()
    }
    const withScreen = Object.entries(loaded).filter(([, list]) => list.some((file) => screenChunks.includes(file)))
    check(`a normal visit to the home page, pricing, an estimate page and the form loads none of the error screen's script (${Object.values(loaded).map((list) => list.length).join(', ')} scripts)`, screenChunks.length >= 1 && Object.values(loaded).every((list) => list.length > 0) && withScreen.length === 0, { screenChunks, withScreen })

    if (pixelInBuild) {
      for (const country of ['GB', 'NL', 'CH']) {
        const one = await visit(country, '/pricing')
        const shown = await one.banner()
        const sizes = shown ? await one.page.locator('[data-testid=cookie-accept], [data-testid=cookie-reject]').evaluateAll((els: Element[]) => els.map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), getComputedStyle(el).backgroundColor, getComputedStyle(el).fontSize] })) : []
        check(`a visitor from ${country} sees the cookie banner, with "Accept" and "Reject" of the same size and look, and no pixel before a choice`, shown && sizes.length === 2 && JSON.stringify(sizes[0]) === JSON.stringify(sizes[1]) && !one.pixel(), { shown, sizes, pixel: one.pixel() })
        if (country === 'GB') {
          await one.page.locator('[data-testid=cookie-accept]').click()
          await one.page.waitForTimeout(3000)
          const consent = (await one.ctx.cookies()).find((cookie: { name: string }) => cookie.name === 'q_consent')?.value
          check('…"Accept" loads the pixel (connect.facebook.net) and remembers the choice (q_consent=accepted)', one.pixel() && consent === 'accepted', { pixel: one.pixel(), consent })
          await one.page.reload({ waitUntil: 'networkidle' })
          check('…after a reload the banner is not shown again', !(await one.banner()))
          const link = one.page.locator('[data-testid=cookie-settings]')
          const linkShown = await link.isVisible()
          if (linkShown) await link.click()
          check('…"Cookie settings" in the footer opens it again and shows the current choice', linkShown && (await one.banner()) && (await one.page.locator('[data-testid=cookie-current]').innerText().catch(() => '')).includes('Accept'))
        }
        if (country === 'NL') {
          await one.page.locator('[data-testid=cookie-reject]').click()
          await one.page.waitForTimeout(3000)
          await one.page.reload({ waitUntil: 'networkidle' })
          await one.page.waitForTimeout(2500)
          check('…"Reject" (a Dutch visitor): no pixel, and no banner after a reload', !one.pixel() && !(await one.banner()))
        }
        await one.ctx.close()
      }
      const usVisit = await visit('US', '/pricing')
      check('a US visitor sees no banner and no "Cookie settings", and the pixel loads as before', !(await usVisit.banner()) && !(await usVisit.page.locator('[data-testid=cookie-settings]').isVisible()) && usVisit.pixel())
      await usVisit.ctx.close()
      const gpcVisit = await visit('GB', '/pricing', { gpc: true, cookies: [{ name: 'q_ask', value: '1' }, { name: 'q_consent', value: 'accepted' }] })
      const gpcUs = await visit('US', '/pricing', { gpc: true })
      check('with Global Privacy Control on, no pixel is ever loaded (a UK visitor who accepted, a US visitor)', !gpcVisit.pixel() && !gpcUs.pixel())
      await gpcVisit.ctx.close()
      await gpcUs.ctx.close()
    } else {
      // what can be proved with no pixel id: nothing is asked and nothing goes to Meta, for anyone
      const gbVisit = await visit('GB', '/pricing')
      const askCookie = (await gbVisit.ctx.cookies()).find((cookie: { name: string }) => cookie.name === 'q_ask')?.value
      check('with no pixel id in the build, a UK visitor (q_ask=1 in the browser) sees no cookie banner and no "Cookie settings", and nothing is fetched from Meta', askCookie === '1' && !(await gbVisit.banner()) && !(await gbVisit.page.locator('[data-testid=cookie-settings]').isVisible()) && !gbVisit.pixel(), { askCookie, pixel: gbVisit.pixel() })
      await gbVisit.ctx.close()
      const usVisit = await visit('US', '/pricing')
      const gpcVisit = await visit('US', '/pricing', { gpc: true })
      check('…nor a US visitor, nor one with Global Privacy Control', !(await usVisit.banner()) && !usVisit.pixel() && !gpcVisit.pixel())
      await usVisit.ctx.close()
      await gpcVisit.ctx.close()
    }

    // ---- H3: the /trades grid --------------------------------------------------------------------
    const grids: Array<{ width: number; columns: number; rows: number[]; cards: number }> = []
    for (const width of [390, 768, 1024, 1280]) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
      const page = await ctx.newPage()
      await page.goto(`${app}/trades`, { waitUntil: 'networkidle' })
      const tops = await page.locator('[data-testid=template-grid] > li').evaluateAll((els: Element[]) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
      const perRow = [...tops.reduce((map: Map<number, number>, top: number) => map.set(top, (map.get(top) ?? 0) + 1), new Map<number, number>()).values()]
      grids.push({ width, columns: perRow[0] ?? 0, rows: perRow, cards: tops.length })
      await ctx.close()
    }
    check('/trades at 390, 768, 1024 and 1280 px: every row of the templates grid is full, no card alone on the last row', grids.every((grid) => grid.cards > 0 && grid.rows.every((count) => count === grid.columns)) && grids.some((grid) => grid.columns > 1), grids.map((grid) => `${grid.width}px: ${grid.cards} cards, rows ${grid.rows.join('/')}`))
  } finally {
    await browser.close()
  }
}
