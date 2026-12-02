// T-225, the "site" section of verify-t225 (Part C): the moving and roofing templates priced by the
// real worker, "Who it's for" and the footer's template links, and sign-up with a template picked.
// No model is asked: a template's price comes from its own lines and the customer's answers.
//
// What it proves
//   - Roof Replacement made from the template: the garage adds its own roof, and a roof size the
//     customer knows (in square feet or in squares) takes the place of the worked-out size; none is
//     held, none asks a follow-up question or a photo; its form asks seven questions
//   - the moving template's new starting prices: Labor-Only 240, a studio Local Move 550
//   - /trades shows the seven new trades' cards, each starting sign-up with its template; the footer of
//     every marketing page links them; its layout at a phone's, a tablet's and a desktop's width
//   - the sitemap and /llms.txt list the same pages as before (the links are not pages)
//   - in a browser: sign-up from /signup?template=… sends the template; a business whose details hold
//     one starts setup with it ticked (US); in a UK time zone nothing is ticked; a business that has
//     already answered sees its own answer; "Add from a template" shows the new starting prices
//   - pictures of /trades and the footer for the owner (results/t225-look/site/)
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import type { Harness, Row } from '../t201/harness.mts'
import { http, ROOT, shortId, sessionCookieHeader } from '../lib.mjs'
import { getPack } from '../../../apps/web/src/lib/vertical-packs'
import { packServices, servicePayload } from '../../../apps/web/src/lib/onboarding-service'
import { sitePages } from '../../../apps/web/src/lib/marketing/site-pages'
import { browserCookies, reasonOf, request, totalOf } from '../t224/kit.mts'

const NEW_CARDS = ['Cleaning', 'Moving', 'Pest control', 'Roofing', 'Handyman', 'Landscaping and lawn care', 'Tree care']
const NEW_IDS = ['cleaning-us', 'moving-us', 'pest-control-us', 'roofing-us', 'handyman-us', 'landscaping-us', 'tree-care-us']
/** The three older templates without a page of their own: their cards start sign-up the same way */
const OLDER_IDS = ['fencing-us', 'junk-removal-us', 'pressure-washing-us']
const MARKETING_PAGES = ['/', '/features', '/pricing', '/trades', '/painting', '/murph']
const LOOK = path.join(ROOT, 'scripts/hardcore-test/results/t225-look/site')

type Line = { label?: string; amount?: number }
const linesOf = (row: Row) => (((row.pricing_json as { breakdown?: Line[] } | null)?.breakdown ?? []) as Line[]).filter((line) => Number(line.amount) !== 0)

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app, cfg } = h
  const biz = await h.business('t225s')
  const key = await h.siteKey(biz)

  /** One service of a template, created with the very request setup sends for it */
  const fromTemplate = async (packId: string, name: string) => {
    const pack = getPack(packId)
    const draft = pack ? packServices([pack]).find((svc) => svc.name === name) : undefined
    if (!draft) return { id: '', live: false, problem: `no "${name}" in ${packId}` as unknown }
    const made = await http('POST', `${app}/api/services`, { headers: biz.cookie, body: servicePayload(draft) })
    const id = String((made.json as { service?: { id?: string } } | null)?.service?.id ?? '')
    const row: Row = id ? ((await rows('services', `id=eq.${id}&select=active`))[0] ?? {}) : {}
    return { id, live: made.ok && row.active === true, problem: made.json as unknown }
  }
  const ask = (serviceId: string, customer: string, note: string, answers: Record<string, unknown>) =>
    request(key, serviceId, customer, [{ fieldId: '_project_description', value: note }, ...Object.entries(answers).map(([fieldId, value]) => ({ fieldId, value }))])
  /**
   * Priced and not held: sent, or waiting for the business's usual look while the customer already sees it
   * (review_hold "shown", a service that is not set to send by itself); never "held" or "check", never asked back
   */
  const clean = (row: Row) => (row.status === 'sent' || (row.status === 'pending_review' && (row.review_hold === 'shown' || !row.review_hold))) && !reasonOf(row)
  const about = (q: Awaited<ReturnType<typeof ask>>) => ({ sent: q.sent.ok ? undefined : q.sent.json, status: q.quote.status, hold: q.quote.review_hold, total: totalOf(q.quote), lines: linesOf(q.quote), reason: reasonOf(q.quote) })

  // =========================================================================
  section('Site. Roof Replacement and the moving prices, priced by the worker from the answers')
  // =========================================================================
  const roof = await fromTemplate('roofing-us', 'Roof Replacement')
  const labor = await fromTemplate('moving-us', 'Labor-Only Moving Help')
  const move = await fromTemplate('moving-us', 'Local Move')
  check('Roof Replacement, Labor-Only Moving Help and Local Move are created live from their templates', [roof, labor, move].every((svc) => svc.live), [roof, labor, move].filter((svc) => !svc.live).map((svc) => svc.problem))

  const ROOF = { rp_home_sqft: 2000, rp_stories: 'One story', rp_garage: 'No garage', rp_steep: 'No, you could walk on it', rp_layers: 'One', rp_roof_unit: 'Square feet' }
  const plain = await ask(roof.id, 'Rory Plain', 'A new shingle roof on a one-story house.', ROOF)
  check('Roof Replacement, 2,000 sq ft, one story, no garage: 14,000, on one line', totalOf(plain.quote) === 14000 && linesOf(plain.quote).length === 1, about(plain))
  const garage = await ask(roof.id, 'Gail Garage', 'A new roof, with the garage.', { ...ROOF, rp_garage: '2-car garage' })
  const garageLine = linesOf(garage.quote).find((line) => String(line.label).startsWith('Attached garage roof, 2-car'))
  check('…the same with a 2-car garage: 16,800, with a line "Attached garage roof, 2-car" of 2,800', totalOf(garage.quote) === 16800 && garageLine?.amount === 2800, about(garage))
  const sized = await ask(roof.id, 'Sid Sized', 'A new roof; the report says 2,600 sq ft of roof.', { ...ROOF, rp_roof_size: 2600 })
  check('…the same with a known roof size of 2,600 sq ft: 14,300, on one line "New shingle roof, on the roof size you gave"', totalOf(sized.quote) === 14300 && linesOf(sized.quote).length === 1 && String(linesOf(sized.quote)[0]?.label).startsWith('New shingle roof, on the roof size you gave'), about(sized))
  const squares = await ask(roof.id, 'Squire Squares', 'A new roof of 26 squares.', { ...ROOF, rp_roof_size: 26, rp_roof_unit: 'Squares' })
  check('…the same roof given as 26 squares: 14,300, on one line "New shingle roof, on the squares you gave"', totalOf(squares.quote) === 14300 && linesOf(squares.quote).length === 1 && String(linesOf(squares.quote)[0]?.label).startsWith('New shingle roof, on the squares you gave'), about(squares))
  const roofQuotes = [plain, garage, sized, squares]
  check('none of the four is held, asks the customer a follow-up question or asks for a photo', roofQuotes.every((q) => clean(q.quote)), roofQuotes.map(about))

  const crew = await ask(labor.id, 'Lars Labor', 'Help loading a truck for an hour.', { lb_crew: '2 movers', lb_hours: 1 })
  check('Labor-Only Moving Help, 2 movers for 1 hour: 240 (two movers at 120 an hour, two hours at least)', totalOf(crew.quote) === 240 && clean(crew.quote), about(crew))
  const studio = await ask(move.id, 'Stu Studio', 'Moving out of a studio, ground floor, across town.', { mv_size: 'Studio or 1 bedroom', mv_stairs: 'No stairs, or an elevator', mv_distance: 'Under 10 miles' })
  check('Local Move, a studio with no stairs, under 10 miles: 550', totalOf(studio.quote) === 550 && clean(studio.quote), about(studio))

  // the request form's questions for Roof Replacement
  const config = await http('GET', `${app}/api/public/widget/config?tenantKey=${key}`)
  const fields = (((config.json as { serviceFields?: Record<string, Array<{ fieldId: string; required?: boolean }>> } | null)?.serviceFields ?? {})[roof.id] ?? []) as Array<{ fieldId: string; required?: boolean }>
  const field = (id: string) => fields.find((f) => f.fieldId === id)
  check('Roof Replacement\'s form asks seven questions: the roof size is optional, the garage and the roof size\'s unit are required', fields.length === 7 && field('rp_roof_size')?.required === false && field('rp_garage')?.required === true && field('rp_roof_unit')?.required === true, fields.map((f) => `${f.fieldId}${f.required ? '*' : ''}`))

  // =========================================================================
  section('Site. "Who it\'s for", the footer, the sitemap and /llms.txt')
  // =========================================================================
  const { browserDeps } = await import('../browser.mjs')
  const browser = await browserDeps().chromium.launch()
  mkdirSync(LOOK, { recursive: true })
  const errors: string[] = []
  try {
    // ---- /trades ----
    const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
    const tp = await tctx.newPage()
    tp.on('pageerror', (error: Error) => errors.push(error.message))
    await tp.goto(`${app}/trades`, { waitUntil: 'networkidle' })
    const cards = (await tp.locator('[data-testid=template-card]').evaluateAll((items: Element[]) => items.map((li) => ({
      title: li.querySelector('h3')?.textContent?.trim() ?? '',
      services: Boolean(li.querySelector('[data-testid=template-services]')),
      start: li.querySelector('[data-testid=template-start]')?.getAttribute('href') ?? null,
    })))) as Array<{ title: string; services: boolean; start: string | null }>
    check('"Who it\'s for" shows 16 template cards, the seven new trades last and in order', cards.length === 16 && JSON.stringify(cards.slice(-7).map((c) => c.title)) === JSON.stringify(NEW_CARDS), cards.map((c) => c.title))
    check('…each of the seven lists its services and starts sign-up with its own template ("/signup?template=…")', cards.slice(-7).every((c, i) => c.services && c.start === `/signup?template=${NEW_IDS[i]}`), cards.slice(-7))
    const starts = cards.map((c) => c.start).filter(Boolean)
    check('…and so do the three older cards without a page of their own: ten sign-up links in all', starts.length === 10 && OLDER_IDS.every((id) => starts.includes(`/signup?template=${id}`)), starts)
    const pills = (await tp.locator('[data-testid=business-pills] li').allInnerTexts()).map((t: string) => t.trim())
    check('"Not on the list?" still names ten businesses, none of them one that now has a card', pills.length === 10 && !pills.some((t: string) => ['Tree work', 'Lawn care', 'Handyman jobs', 'Moving'].includes(t)), pills)
    check('…and the page keeps its two main buttons', (await tp.locator('[data-cta=main]').count()) === 2)
    await tp.screenshot({ path: path.join(LOOK, 'after-trades-1280.png'), fullPage: true })
    await tctx.close()

    // ---- the footer of every marketing page ----
    const shown: string[] = []
    const footerProblems: Array<Record<string, unknown>> = []
    for (const pathname of MARKETING_PAGES) {
      const fctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
      const fp = await fctx.newPage()
      const res = await fp.goto(`${app}${pathname}`, { waitUntil: 'networkidle' })
      if (!res || res.status() !== 200) {
        // the assistant's page is shown only once she is open to every business (the launch switch)
        console.log(`   ${pathname}: ${res?.status() ?? 'no answer'}, not looked at`)
        await fctx.close()
        continue
      }
      shown.push(pathname)
      const links = (await fp.locator('[data-testid=footer-trades] a').evaluateAll((as: Element[]) => as.map((a) => a.getAttribute('href') ?? ''))) as string[]
      const templateLinks = (await fp.locator('[data-testid=footer-template-link]').evaluateAll((as: Element[]) => as.map((a) => a.getAttribute('href') ?? ''))) as string[]
      if (links.length !== 14 || JSON.stringify(templateLinks) !== JSON.stringify(NEW_IDS.map((id) => `/signup?template=${id}`)) || links[links.length - 1] !== '/trades#other') footerProblems.push({ pathname, links, templateLinks })
      await fctx.close()
    }
    check(`the footer of every marketing page shown (${shown.join(', ')}) lists 14 under "Who it's for": the seven new trades each start sign-up with its template, and the last is "/trades#other"`, shown.length >= 5 && footerProblems.length === 0, footerProblems)

    // ---- the footer's layout, at a phone's, a tablet's and a desktop's width (each page LOADED at its width) ----
    const layout: Record<number, { overflow: number; tops: number[]; minHeight: number; colWidth: number; productWidth: number; navWidth: number }> = {}
    for (const width of [390, 768, 1024, 1280]) {
      const lctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
      const lp = await lctx.newPage()
      await lp.goto(`${app}/trades`, { waitUntil: 'networkidle' })
      layout[width] = (await lp.evaluate(() => {
        const column = document.querySelector('[data-testid=footer-trades]') as HTMLElement
        const nav = document.querySelector('[data-testid=footer-columns]') as HTMLElement
        const links = [...column.querySelectorAll('a')].map((a) => a.getBoundingClientRect())
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          tops: links.slice(0, 2).map((r) => Math.round(r.top)),
          minHeight: Math.min(...links.map((r) => r.height)),
          colWidth: Math.round(column.getBoundingClientRect().width),
          productWidth: Math.round((nav.firstElementChild as HTMLElement).getBoundingClientRect().width),
          navWidth: Math.round(nav.getBoundingClientRect().width),
        }
      })) as (typeof layout)[number]
      const footer = lp.locator('[data-testid=site-footer]')
      if (width === 390) await lp.screenshot({ path: path.join(LOOK, 'after-trades-390.png'), fullPage: true })
      // the site's sticky menu bar would be drawn over the footer in a picture of the footer alone: it is hidden for that picture only
      await lp.addStyleTag({ content: 'nav[aria-label="Site"] { visibility: hidden !important; }' })
      if (width !== 1024) await footer.screenshot({ path: path.join(LOOK, `after-footer-${width}.png`) })
      await lctx.close()
    }
    const sameTop = (w: number) => layout[w]!.tops.length === 2 && layout[w]!.tops[0] === layout[w]!.tops[1]
    check('at 390 px nothing on /trades scrolls sideways, and the footer\'s "Who it\'s for" takes the full width with its links two across, each at least 44 px tall', layout[390]!.overflow <= 0 && sameTop(390) && layout[390]!.colWidth >= layout[390]!.navWidth - 2 && layout[390]!.minHeight >= 44, layout[390])
    check('at 768 and 1024 px the list is one column', !sameTop(768) && !sameTop(1024) && layout[768]!.overflow <= 0 && layout[1024]!.overflow <= 0, { 768: layout[768], 1024: layout[1024] })
    check('at 1280 px the list is two across, in a column about twice as wide as "Product"', sameTop(1280) && layout[1280]!.colWidth >= 1.8 * layout[1280]!.productWidth && layout[1280]!.overflow <= 0, layout[1280])

    // ---- the sitemap and /llms.txt: the same pages as before ----
    const pagePaths = sitePages().filter((p) => p.sitemap).map((p) => p.path)
    const sitemap = await http('GET', `${app}/sitemap.xml`)
    const mapped = [...sitemap.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname)
    const withoutMurph = (list: string[]) => list.filter((p) => p !== '/murph')
    check('the sitemap lists exactly the pages of the one page list, none of them a template link', sitemap.ok && JSON.stringify(withoutMurph(mapped)) === JSON.stringify(withoutMurph(pagePaths)) && !sitemap.text.includes('template'), { served: mapped, list: pagePaths })
    const llms = await http('GET', `${app}/llms.txt`)
    const own = new URL(app).host
    const llmsLinks = [...llms.text.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]!).filter((href) => { try { return new URL(href, app).host === own || !/^https?:/.test(href) } catch { return false } })
    const llmsPaths = [...new Set(llmsLinks.map((href) => new URL(href, app).pathname))]
    check('/llms.txt links only the pages of that list, and no template link', llms.ok && llmsPaths.length > 0 && llmsPaths.every((p) => pagePaths.includes(p)) && !llms.text.includes('?template'), { llmsPaths, pagePaths })
    console.log(`   sitemap: ${mapped.length} addresses; /llms.txt: ${llmsPaths.length} of the site's pages linked`)

    // =========================================================================
    section('Site. Sign-up with a template picked, and setup\'s first screen (a browser)')
    // =========================================================================
    {
      const sctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
      const sp = await sctx.newPage()
      sp.on('pageerror', (error: Error) => errors.push(error.message))
      // the sign-up request is answered here, never sent on: on this server it would email the address
      let posted: Record<string, unknown> | null = null
      await sp.route('**/api/auth/signup', async (route) => {
        posted = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
      })
      await sp.route('**/api/marketing/event', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
      await sp.goto(`${app}/signup?template=roofing-us`, { waitUntil: 'networkidle' })
      await sp.locator('#businessName').fill('Ridge Line Roofing')
      await sp.locator('#email').fill(`ridge.${shortId()}@example.com`)
      await sp.locator('#password').fill(`Ridge-${shortId()}-Aa1!`)
      await sp.getByRole('button', { name: /create/i }).first().click()
      await sp.getByTestId('signup-sent').waitFor({ timeout: 20_000 }).catch(() => undefined)
      const sent = posted as Record<string, unknown> | null
      check('sign-up opened from "/signup?template=roofing-us" sends the template with the form', sent?.template === 'roofing-us', sent && { template: sent.template, keys: Object.keys(sent) })
      await sctx.close()
    }

    /** A business whose new user's own details hold a template, as sign-up keeps it (made through the admin API: no email) */
    const withTemplate = async (label: string, template: string) => {
      const id = shortId()
      const email = `owner+t225-${label}-${id}@hardcore.test`
      const password = `Hardcore-${id}-Aa1!`
      const name = `Harlow ${label} ${id}`
      const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
      const user = await http('POST', `${cfg.supabaseUrl}/auth/v1/admin/users`, { headers: admin, body: { email, password, email_confirm: true, user_metadata: { business_name: name, selected_template: template } } })
      const session = await h.sb.signIn(email, password)
      const cookie = { Cookie: sessionCookieHeader(cfg, session) }
      const setup = await http('POST', `${app}/api/auth/setup-tenant`, { headers: cookie, body: { businessName: name } })
      const tenantId = String((setup.json as { tenantId?: string } | null)?.tenantId ?? (await rows('user_profiles', `id=eq.${(user.json as { id?: string } | null)?.id}&select=tenant_id`))[0]?.tenant_id ?? '')
      return { cookie, tenantId }
    }
    const firstScreen = async (owner: { cookie: { Cookie: string } }, timezoneId: string) => {
      const octx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', timezoneId, locale: timezoneId.startsWith('Europe') ? 'en-GB' : 'en-US' })
      await octx.addCookies(browserCookies(owner))
      const op = await octx.newPage()
      op.on('pageerror', (error: Error) => errors.push(error.message))
      await op.goto(`${app}/app/onboarding`, { waitUntil: 'networkidle' })
      await op.getByTestId('trade-option').first().waitFor({ timeout: 30_000 }).catch(() => undefined)
      const ticked = (await op.locator('[data-testid=trade-option][aria-checked=true]').allInnerTexts()).map((t: string) => t.replace(/\s+/g, ' ').trim())
      return { ctx: octx, page: op, ticked }
    }

    const roofer = await withTemplate('t225sr', 'roofing-us')
    {
      const { ctx, page, ticked } = await firstScreen(roofer, 'America/Chicago')
      check('a new US business that signed up with "roofing-us" starts setup with "Roofing (US)" ticked, and only that', ticked.length === 1 && ticked[0]!.includes('Roofing (US)'), ticked)
      const go = page.getByRole('button', { name: 'Continue' })
      const enabled = await go.isEnabled().catch(() => false)
      if (enabled) await go.click()
      const listed = await page.getByText('Looks right — continue').waitFor({ timeout: 30_000 }).then(() => true, () => false)
      const text = listed ? await page.locator('body').innerText() : ''
      check('…Continue is ready to press, and lists Roof Repair, Roof Replacement and Roof Inspection', enabled && listed && ['Roof Repair', 'Roof Replacement', 'Roof Inspection'].every((n) => text.includes(n)), { enabled, text: text.replace(/\s+/g, ' ').slice(0, 300) })
      await ctx.close()
    }
    const london = await withTemplate('t225sl', 'roofing-us')
    {
      const { ctx, ticked } = await firstScreen(london, 'Europe/London')
      check('in a UK time zone the same business is offered the UK trades, with nothing ticked (the US template is not one of them)', ticked.length === 0, ticked)
      await ctx.close()
    }
    const answered = await withTemplate('t225sa', 'roofing-us')
    {
      await http('PUT', `${app}/api/tenant`, { headers: answered.cookie, body: { trades: ['cleaning-us'], tradeOther: null } })
      const saved = (await rows('tenants', `id=eq.${answered.tenantId}&select=trade`))[0]?.trade
      const { ctx, ticked } = await firstScreen(answered, 'America/Chicago')
      check('a business that has already answered is shown its own answer ("Cleaning (US)"), not the template it signed up with', !!saved && ticked.length === 1 && ticked[0]!.includes('Cleaning (US)'), { saved, ticked })
      await ctx.close()
    }

    // ---- "Add from a template": the new starting prices ----
    {
      const actx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
      await actx.addCookies(browserCookies(roofer))
      const ap = await actx.newPage()
      ap.on('pageerror', (error: Error) => errors.push(error.message))
      await ap.goto(`${app}/app/services`, { waitUntil: 'networkidle' })
      await ap.getByTestId('add-from-template').first().click()
      await ap.getByTestId('template-group').first().waitFor({ timeout: 30_000 }).catch(() => undefined)
      const priceOf = async (name: string) => ((await ap.getByTestId('template-service').filter({ hasText: name }).first().getByTestId('template-price').innerText().catch(() => '')) as string).trim()
      const prices = { 'Local Move': await priceOf('Local Move'), 'Packing Service': await priceOf('Packing Service'), 'Labor-Only Moving Help': await priceOf('Labor-Only Moving Help'), 'Roof Replacement': await priceOf('Roof Replacement') }
      // the services page writes an amount without a thousands mark ("$5000"), as it has since T-189
      check('"Add from a template" shows the new starting prices: Local Move "From $550", Packing Service "From $375", Labor-Only Moving Help "From $240", Roof Replacement "From $5000"', same(prices, { 'Local Move': 'From $550', 'Packing Service': 'From $375', 'Labor-Only Moving Help': 'From $240', 'Roof Replacement': 'From $5000' }), prices)
      await actx.close()
    }
    check('no error was thrown in the browser by any of this', errors.length === 0, errors.slice(0, 3))
  } finally {
    await browser.close()
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
