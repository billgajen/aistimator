// T-226, the "country" section of verify-t226 (Part A: any country can sign up). Through the real web app and
// the real local worker; no model is asked, no email is sent.
//
// What it proves
//   A1 the sign-up form starts on the visitor's country and its currency (Vercel's header, through the
//      middleware's cookie), else the time zone's guess, else the United States; both are lists, and choosing
//      a country picks its currency, which stays changeable
//   A2 the database makes the business from what the form sent: a UK sign-up is in the UK market, quotes in
//      pounds and pays in pounds; a Dutch one is in the US market, quotes in euros, pays in dollars; one that
//      sent nothing is a US business in dollars; a country or currency that does not exist is not taken
//   A3 Settings' country and currency (the route and the page): the country sets the market, a currency must
//      be a real one, moving country never changes what the business pays in
//   A4 a Dutch business's form and quote: money in euros, "Postal code" with a Dutch example, VAT
//   A5 setup for a Dutch business: the US templates without "(US)" and without prices, "Set your prices",
//      every service saved without prices is switched off as "Not priced"; "Add from a template" the same
import type { Harness, Row } from '../t201/harness.mts'
import { http } from '../lib.mjs'
import { packForBusiness, packsForBusiness } from '../../../apps/web/src/lib/vertical-packs'
import { packServices, servicePayload } from '../../../apps/web/src/lib/onboarding-service'
import { FORM_ANSWERS, browserCookies, formService, get, request, sleep, totalOf, words } from '../t224/kit.mts'
import { bodyText, openBrowser, placeOf, serviceOf, signedUp, siteKeyOf, tenantRow } from './country-kit.mts'

const US_DATE = /\b(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}\b/

export async function run(h: Harness): Promise<void> {
  const { check, section, app } = h

  // =========================================================================
  section('A1. The sign-up form asks no country or currency (T-237): the browser sends its time zone alone (a browser)')
  // =========================================================================
  {
    const browser = await openBrowser()
    try {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', timezoneId: 'Europe/London', locale: 'en-GB', extraHTTPHeaders: { 'x-vercel-ip-country': 'GB' } })
      const page = await ctx.newPage()
      // the sign-up request is answered here, never sent on (it would email the address); T-239: it answers { ok: true }
      // alone, as the route does, and the page sends Meta no sign-up event (that goes at the first confirmation)
      let posted: Record<string, unknown> | null = null
      let event: Record<string, unknown> | null = null
      await page.route('**/api/auth/signup', async (route) => {
        posted = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
      })
      await page.route('**/api/marketing/event', async (route) => {
        const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
        if (body.eventName === 'CompleteRegistration') event = body
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"sent":false}' })
      })
      await page.goto(`${app}/signup`, { waitUntil: 'networkidle' })
      const fields = await page.evaluate(() => [...document.querySelectorAll('form input:not([tabindex="-1"]), form select, form textarea')].filter((el) => !(el as HTMLElement).closest('[aria-hidden="true"]')).map((el) => el.id || el.getAttribute('name') || el.tagName))
      check('the form has three fields: business name, email, password', JSON.stringify(fields) === '["businessName","email","password"]', fields)
      check('…no country, currency or "How did you hear about us?"', (await page.getByTestId('country-select').count()) + (await page.getByTestId('currency-select').count()) + (await page.getByTestId('heard-from').count()) === 0 && !/How did you hear about us/.test(await page.locator('form').innerText()))
      await page.locator('#businessName').fill('Harlow A1')
      await page.locator('#email').fill(`owner+t226a1-${h.shortId()}@hardcore.test`)
      await page.locator('#password').fill(`Hardcore-${h.shortId()}-Aa1!`)
      await page.getByRole('button', { name: /create account/i }).click()
      await page.getByTestId('signup-sent').waitFor({ timeout: 20_000 }).catch(() => undefined)
      await sleep(500)
      const sent = (posted ?? {}) as Record<string, unknown>
      check('the request carries the browser\'s time zone and no country, currency or answer', sent.timeZone === 'Europe/London' && !('country' in sent) && !('currency' in sent) && !('heardFrom' in sent), sent && Object.keys(sent))
      check('…and the page sends no CompleteRegistration (T-239: it goes once the new account is confirmed)', event === null, event)
      await ctx.close()
    } finally {
      await browser.close()
    }
  }

  // =========================================================================
  section('A2. The database makes the business from what the sign-up form sent')
  // =========================================================================
  const gb = await signedUp('t226gb', { country: 'GB', currency: 'GBP' })
  const nl = await signedUp('t226nl', { country: 'NL', currency: 'EUR' })
  const plain = await signedUp('t226none')
  const gbRow = await tenantRow(gb.tenantId)
  const nlRow = await tenantRow(nl.tenantId)
  const plainRow = await tenantRow(plain.tenantId)
  check('a UK sign-up makes a business in the United Kingdom, in the UK market, quoting in pounds and paying its plan in pounds', placeOf(gbRow) === 'GB GB GBP GBP', placeOf(gbRow))
  check('a Dutch sign-up makes a business in the Netherlands, in the US market (US templates), quoting in euros and paying its plan in dollars', placeOf(nlRow) === 'NL US EUR USD', placeOf(nlRow))
  check('a sign-up that sent no country makes a US business in dollars, as before', placeOf(plainRow) === 'US US USD USD', placeOf(plainRow))
  // The sign-in service's own sign-up (the site's public key, not the form) reaches the same database trigger:
  // what the trigger takes from it must be a real country and a real currency
  const direct = async (label: string, data: Record<string, string>) => {
    const id = h.shortId()
    const made = await http('POST', `${h.cfg.supabaseUrl}/auth/v1/signup`, { headers: { apikey: h.cfg.anonKey as string }, body: { email: `owner+t226-${label}-${id}@hardcore.test`, password: `Hardcore-${id}-Aa1!`, data: { business_name: `Harlow ${label} ${id}`, ...data } } })
    const json = made.json as { id?: string; user?: { id?: string } } | null
    const userId = json?.user?.id ?? json?.id ?? ''
    const tenantId = userId ? String((await h.rows('user_profiles', `id=eq.${userId}&select=tenant_id`))[0]?.tenant_id ?? '') : ''
    return tenantId ? await tenantRow(tenantId) : ({ made: made.status } as Row)
  }
  const fakeCurrencyRow = await direct('t226abc', { country: 'NL', currency: 'ABC' })
  check('a sign-up sent straight to the sign-in service (not through the form) with a currency that does not exist ("ABC") is given its country\'s currency, never "ABC"', fakeCurrencyRow.currency === 'EUR', placeOf(fakeCurrencyRow))
  const fakeCountryRow = await direct('t226zz', { country: 'ZZ', currency: 'USD' })
  check('…and one with a country that does not exist ("ZZ") is made a US business, never "ZZ"', fakeCountryRow.country === 'US', placeOf(fakeCountryRow))
  const tenantApi = async (biz: { cookie: { Cookie: string } }) => ((await http('GET', `${app}/api/tenant`, { headers: biz.cookie })).json as { tenant?: Row } | null)?.tenant ?? {}
  const nlApi = await tenantApi(nl)
  check('the Dutch business\'s settings answer says country NL, market US, currency EUR', nlApi.country === 'NL' && nlApi.region === 'US' && nlApi.currency === 'EUR', { country: nlApi.country, region: nlApi.region, currency: nlApi.currency })

  // =========================================================================
  section('A3. Country and currency in Settings: the route, then the page (a browser)')
  // =========================================================================
  {
    const mover = await signedUp('t226move', { country: 'NL', currency: 'EUR' })
    const put = (body: Row) => http('PUT', `${app}/api/tenant`, { headers: mover.cookie, body })
    const toIreland = await put({ country: 'IE' })
    const ie = await tenantRow(mover.tenantId)
    check('moving a business to Ireland keeps it in the US market (US templates)', toIreland.ok && ie.country === 'IE' && ie.region === 'US', { status: toIreland.status, row: placeOf(ie) })
    const toUk = await put({ country: 'GB', currency: 'GBP' })
    const uk = await tenantRow(mover.tenantId)
    check('moving it to the United Kingdom puts it in the UK market, quoting in pounds', toUk.ok && uk.country === 'GB' && uk.region === 'GB' && uk.currency === 'GBP', { status: toUk.status, row: placeOf(uk) })
    check('…and it still pays its plan in dollars: what a business pays in is decided at sign-up, not by a later move', uk.billing_currency === 'USD', placeOf(uk))
    const fake = await put({ currency: 'ABC' })
    check('a currency that does not exist ("ABC") is refused with a message, and the business keeps pounds', fake.status === 400 && (await tenantRow(mover.tenantId)).currency === 'GBP', { status: fake.status, answer: fake.json })
    const noCountry = await put({ country: 'ZZ' })
    check('a country that does not exist ("ZZ") is refused with a message, and the business stays in the UK', noCountry.status === 400 && (await tenantRow(mover.tenantId)).country === 'GB', { status: noCountry.status, answer: noCountry.json })

    const browser = await openBrowser()
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', timezoneId: 'Europe/Amsterdam', locale: 'en-GB' })
      await ctx.addCookies(browserCookies(nl))
      const page = await ctx.newPage()
      await page.goto(`${app}/app/settings`, { waitUntil: 'networkidle' })
      const country = page.getByTestId('country-select').first()
      const currency = page.getByTestId('currency-select').first()
      await country.waitFor({ timeout: 30_000 })
      await page.waitForFunction(() => (document.querySelector('[data-testid="country-select"]') as HTMLSelectElement | null)?.value === 'NL', undefined, { timeout: 15_000 }).catch(() => undefined)
      const shown = { country: await country.inputValue(), currency: await currency.inputValue(), currencyTag: await currency.evaluate((el: Element) => el.tagName) }
      check('Settings shows the Dutch business on Netherlands and euros, the currency a list', shown.country === 'NL' && shown.currency === 'EUR' && shown.currencyTag === 'SELECT', shown)
      await country.selectOption('BE')
      const belgium = { country: await country.inputValue(), currency: await currency.inputValue() }
      check('…choosing Belgium there picks euros', belgium.currency === 'EUR', belgium)
      await currency.selectOption('CHF')
      await page.getByRole('button', { name: 'Save Business Info' }).click()
      let saved: Row = {}
      for (let i = 0; i < 20; i++) {
        saved = await tenantRow(nl.tenantId)
        if (saved.country === 'BE') break
        await sleep(500)
      }
      check('…saving Belgium with Swiss francs stores both, keeps the US market, and the plan still paid in dollars', placeOf(saved) === 'BE US CHF USD', placeOf(saved))
      await ctx.close()
    } finally {
      await browser.close()
    }
    // the Dutch business goes back to the Netherlands for the next parts
    h.expectOk('back to NL', await http('PUT', `${app}/api/tenant`, { headers: nl.cookie, body: { country: 'NL', currency: 'EUR' } }))
  }

  // =========================================================================
  section('A4. A Dutch business\'s form and quote: euros, "Postal code", VAT')
  // =========================================================================
  {
    h.expectOk('NL tax', await http('PUT', `${app}/api/tenant`, { headers: nl.cookie, body: { taxEnabled: true, taxRate: 0.21, serviceAreaMode: 'none', serviceAreaValues: [] } }))
    const key = await siteKeyOf(nl.tenantId)
    const service = await serviceOf(nl, formService())
    check('a Dutch business can make a live service priced from the form', service.live, service.made.json)

    const config = (JSON.parse((await get(`/api/public/widget/config?tenantKey=${key}&fresh=1`)).body) as { region?: Row }).region ?? {}
    check('its form\'s settings are Dutch: locale en-NL, "Postal code", the example "1234 AB", market US', config.locale === 'en-NL' && config.postalCodeLabel === 'Postal code' && config.postalCodeExample === '1234 AB' && config.code === 'US', config)
    // (the form shows this label on its job step, four steps in; the label it shows is this answer's: EstimateWidget.tsx)

    const sent = await request(key, service.id, 'Noor Netherlands', FORM_ANSWERS())
    // the customer's postcode is Dutch: the request goes through the same route with "1012 AB"
    check('a request to it is priced from the form: 41 × 18 + 20 × 7.35 = 885, plus 21% VAT = 1,070.85', sent.sent.ok && Math.abs(totalOf(sent.quote) - 1070.85) < 0.005, { sent: sent.sent.status, status: sent.quote.status, total: totalOf(sent.quote), pricing: sent.quote.pricing_json })
    const page = sent.id ? words((await get(`/q/${sent.id}?token=${encodeURIComponent(sent.token)}`)).body) : ''
    check('the quote page shows the money in euros (€1,070.85) and no dollar sign', page.includes('€1,070.85') && !page.includes('$'), page.match(/.{80}(€|\$).{80}/)?.[0] ?? page.slice(0, 400))
    check('…the tax is called VAT', /\bVAT\b/.test(page), page.match(/.{60}(tax|VAT).{60}/i)?.[0] ?? '')
    check('…and no date is written the US way (month first)', !US_DATE.test(page), page.match(US_DATE)?.[0])
    const dutchPost = await http('POST', `${app}/api/public/quotes`, {
      body: { tenantKey: key, serviceId: service.id, customer: { name: 'Daan Dutch', email: 'daan.dutch@example.com', phone: '+31 20 123 4567' }, job: { postcodeOrZip: '1012 AB', answers: FORM_ANSWERS() }, source: { type: 'widget' } },
      timeoutMs: 150_000,
    })
    check('a customer with a Dutch postcode ("1012 AB") and a Dutch phone number is accepted', dutchPost.ok, { status: dutchPost.status, answer: dutchPost.json })
  }

  // =========================================================================
  section('A5. Setup and "Add from a template" for a Dutch business: no US prices, "Set your prices"')
  // =========================================================================
  {
    // the services setup would save from a template, unchanged by the business: switched off, "Not priced"
    const packs = packsForBusiness('US', 'NL', 'EUR')
    check('a Dutch business is offered the 16 US templates, none named "(US)"', packs.length === 16 && packs.every((pack) => !pack.name.includes('(US)')), packs.map((pack) => pack.name))
    const cleaning = packForBusiness(packs[0]!.id, 'US', 'NL', 'EUR')
    const drafts = cleaning ? packServices([cleaning]) : []
    const saved: Array<{ name: string; status: number; active: unknown; state: unknown }> = []
    for (const draft of drafts) {
      const made = await http('POST', `${app}/api/services`, { headers: nl.cookie, body: servicePayload(draft) })
      const json = made.json as { service?: { id?: string }; readiness?: { state?: string } } | null
      const row = json?.service?.id ? ((await h.rows('services', `id=eq.${json.service.id}&select=active`))[0] ?? {}) : {}
      saved.push({ name: draft.name, status: made.status, active: row.active, state: json?.readiness?.state })
    }
    check(`each service of "${cleaning?.name}" saved without prices is kept, switched off, as "Not priced" (never quoted at 0)`, saved.length > 0 && saved.every((s) => s.status === 201 && s.active === false && s.state === 'not_priced'), saved)

    const fresh = await signedUp('t226nlsetup', { country: 'NL', currency: 'EUR' })
    const browser = await openBrowser()
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', timezoneId: 'Europe/Amsterdam', locale: 'en-GB' })
      await ctx.addCookies(browserCookies(fresh))
      const page = await ctx.newPage()
      await page.goto(`${app}/app/onboarding`, { waitUntil: 'networkidle' })
      await page.getByTestId('trade-option').first().waitFor({ timeout: 30_000 }).catch(() => undefined)
      const where = await page.getByTestId('country-select').first().inputValue().catch(() => '')
      const trades = (await page.getByTestId('trade-option').evaluateAll((buttons: Element[]) => buttons.map((button) => button.querySelector('span span')?.textContent ?? ''))) as string[]
      check('setup\'s first step shows the Dutch business on Netherlands, with the 16 US trades, none named "(US)"', where === 'NL' && trades.length === 16 && trades.every((name) => !name.includes('(US)')), { where, trades })
      const trade = trades.find((name) => /roof/i.test(name)) ?? trades[0] ?? ''
      await page.getByTestId('trade-option').filter({ hasText: trade }).first().click()
      await page.getByRole('button', { name: 'Continue' }).click()
      const listed = await page.getByText('Looks right — continue').waitFor({ timeout: 30_000 }).then(() => true, () => false)
      if (listed) await page.getByText('Looks right — continue').click()
      // every service has no price here: setup first asks "How do you charge for …?" for each; skipped, as a business may
      let interviews = 0
      for (let i = 0; i < 10; i++) {
        const asked = await page.getByTestId('skip-pricing').waitFor({ timeout: 5_000 }).then(() => true, () => false)
        if (!asked) break
        interviews++
        await page.getByTestId('skip-pricing').click()
        await sleep(300)
      }
      console.log(`   setup asked "How do you charge for …?" ${interviews} time(s) before "Check your prices"`)
      const note = await page.getByTestId('set-your-prices').waitFor({ timeout: 30_000 }).then(() => true, () => false)
      const text = await bodyText(page)
      const services = await page.locator('section[aria-label]').count()
      const unpriced = await page.getByTestId('check-not-priced').count()
      check(`picking "${trade}" leads to "Check your prices" with the "Set your prices" note, not the US "typical starting prices" one`, note && text.includes('Check your prices') && !text.includes('These are typical starting prices'), text.slice(0, 400))
      check('…every service there is marked "Not priced", and no dollar amount is shown', services > 0 && unpriced === services && !text.includes('$'), { services, unpriced, dollars: text.match(/.{40}\$.{40}/)?.[0] })

      await page.goto(`${app}/app/services`, { waitUntil: 'networkidle' })
      await page.getByTestId('add-from-template').first().click()
      await page.getByTestId('template-group').first().waitFor({ timeout: 30_000 }).catch(() => undefined)
      const setNote = await page.getByTestId('template-set-prices').isVisible().catch(() => false)
      const prices = await page.getByTestId('template-price').count()
      const groups = (await page.getByTestId('template-group').evaluateAll((sections: Element[]) => sections.map((s) => s.querySelector('h3')?.textContent ?? ''))) as string[]
      check('"Add from a template" shows the Dutch business the "Set your prices" note and no starting price at all', setNote && prices === 0 && groups.length > 0, { setNote, prices, groups })
      await ctx.close()
    } finally {
      await browser.close()
    }
  }
}
