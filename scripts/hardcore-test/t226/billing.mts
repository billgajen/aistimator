// T-226, the "billing" section of verify-t226 (Part B: plans in pounds for UK businesses). Through the real
// web app; Stripe is never called (no checkout, no portal): the pounds journey on Stripe's test clocks is
// verify-t180's section K.
//
// What it proves
//   B1 the billing data: a UK sign-up is offered Starter £49 and Pro £99 a month (4900 / 9900 in 'gbp'), its
//      yearly prices in the same ratio as the dollar ones; a US and a Dutch sign-up $49 and $99; the UK
//      business's free start is the one the UK pricing page promises
//   B2 the billing page (a browser): £49 / £99 with no "plus tax" and no VAT words for the UK business,
//      $49 / $99 with "plus tax" for the others
//   B3 what a business pays in cannot be changed by the business: not through the app, not with its own key
import type { Harness, Row } from '../t201/harness.mts'
import { http } from '../lib.mjs'
import { browserCookies, get, words } from '../t224/kit.mts'
import { bodyText, openBrowser, signedUp, tenantRow, type SignedUp } from './country-kit.mts'

interface Plan { id: string; name: string; priceCents: number; annualPriceCents: number | null; currency: string }
interface Billing { availablePlans?: Plan[]; usage?: { planLimit?: number; per?: string }; canCheckout?: boolean }

export async function run(h: Harness): Promise<void> {
  const { check, section, app } = h
  const billing = async (biz: SignedUp) => {
    const answer = await http('GET', `${app}/api/billing`, { headers: biz.cookie })
    return { status: answer.status, data: (answer.json ?? {}) as Billing }
  }
  const offer = (data: Billing) => (data.availablePlans ?? []).map((plan) => `${plan.name} ${plan.priceCents} ${plan.currency}`)

  const gb = await signedUp('t226bgb', { country: 'GB', currency: 'GBP' })
  const us = await signedUp('t226bus', { country: 'US', currency: 'USD' })
  const nl = await signedUp('t226bnl', { country: 'NL', currency: 'EUR' })

  // =========================================================================
  section('B1. The billing data: pounds for a UK sign-up, dollars for everyone else')
  // =========================================================================
  const gbBilling = await billing(gb)
  const usBilling = await billing(us)
  const nlBilling = await billing(nl)
  check('a UK sign-up is offered Starter at £49 and Pro at £99 a month (4900 and 9900 in pounds)', gbBilling.status === 200 && JSON.stringify(offer(gbBilling.data)) === JSON.stringify(['Starter 4900 gbp', 'Pro 9900 gbp']), { status: gbBilling.status, offer: offer(gbBilling.data) })
  check('a US sign-up is offered Starter at $49 and Pro at $99 a month', JSON.stringify(offer(usBilling.data)) === JSON.stringify(['Starter 4900 usd', 'Pro 9900 usd']), offer(usBilling.data))
  check('a Dutch sign-up (quoting in euros) is offered the dollar prices too: no other country has prices of its own', JSON.stringify(offer(nlBilling.data)) === JSON.stringify(['Starter 4900 usd', 'Pro 9900 usd']), offer(nlBilling.data))
  const ratio = (data: Billing) => (data.availablePlans ?? []).map((plan) => (plan.annualPriceCents ?? 0) / plan.priceCents)
  check('the UK yearly prices keep the same ratio to the monthly ones as the dollar prices', ratio(gbBilling.data).length === 2 && JSON.stringify(ratio(gbBilling.data)) === JSON.stringify(ratio(usBilling.data)) && ratio(gbBilling.data).every((r) => r > 0), { gb: gbBilling.data.availablePlans?.map((p) => [p.priceCents, p.annualPriceCents]), us: usBilling.data.availablePlans?.map((p) => [p.priceCents, p.annualPriceCents]) })
  // what the UK pricing page promises a new business, against what the UK sign-up is given
  const ukPricing = words((await get('/pricing', { 'x-vercel-ip-country': 'GB' })).body)
  const promised = ukPricing.match(/(\d+) priced quotes free in total/)
  const gbFree = gbBilling.data.usage ?? {}
  const usFree = usBilling.data.usage ?? {}
  check(`the UK business starts on the free offer the UK pricing page promises ("${promised?.[0] ?? '?'}"), the same as a US business`, Boolean(promised) && gbFree.planLimit === Number(promised?.[1]) && gbFree.per === 'total' && gbFree.planLimit === usFree.planLimit && gbFree.per === usFree.per, { promised: promised?.[0], uk: gbFree, us: { planLimit: usFree.planLimit, per: usFree.per } })

  // =========================================================================
  section('B2. The billing page (a browser): £ with no tax words for the UK, $ with "plus tax" for the rest')
  // =========================================================================
  {
    const browser = await openBrowser()
    try {
      const look = async (biz: SignedUp) => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', timezoneId: 'Europe/London', locale: 'en-GB' })
        await ctx.addCookies(browserCookies(biz))
        const page = await ctx.newPage()
        await page.goto(`${app}/app/settings/billing`, { waitUntil: 'networkidle' })
        await page.getByTestId('plan-cards').locator('h3').first().waitFor({ timeout: 30_000 }).catch(() => undefined)
        const cards = ((await page.getByTestId('plan-cards').innerText().catch(() => '')) as string).replace(/\s+/g, ' ')
        const plusTax = (await page.getByTestId('plus-tax').allInnerTexts()) as string[]
        const text = await bodyText(page)
        await ctx.close()
        return { cards, plusTax, text }
      }
      const ukPage = await look(gb)
      check('the UK business\'s billing page shows Starter at £49 and Pro at £99, and no dollar price', ukPage.cards.includes('£49') && ukPage.cards.includes('£99') && !ukPage.cards.includes('$'), ukPage.cards.slice(0, 300))
      check('…with no "plus tax" beside the prices', ukPage.plusTax.length === 0 && !/plus tax/i.test(ukPage.text), ukPage.plusTax)
      check('…and no VAT wording anywhere on the page ("VAT", "incl. VAT", "plus VAT")', !/\bVAT\b/i.test(ukPage.text), ukPage.text.match(/.{60}\bVAT\b.{60}/i)?.[0])
      const usPage = await look(us)
      check('the US business\'s billing page shows $49 and $99, each with "plus tax"', usPage.cards.includes('$49') && usPage.cards.includes('$99') && !usPage.cards.includes('£') && usPage.plusTax.length === 2 && usPage.plusTax.every((t) => t.trim() === 'plus tax'), { cards: usPage.cards.slice(0, 300), plusTax: usPage.plusTax })
      const nlPage = await look(nl)
      check('the Dutch business\'s billing page shows the dollar prices with "plus tax" too', nlPage.cards.includes('$49') && nlPage.cards.includes('$99') && !nlPage.cards.includes('€') && nlPage.plusTax.length === 2, { cards: nlPage.cards.slice(0, 300), plusTax: nlPage.plusTax })
    } finally {
      await browser.close()
    }
  }

  // =========================================================================
  section('B3. A business cannot change what it pays in')
  // =========================================================================
  {
    const before = (await tenantRow(gb.tenantId)).billing_currency
    // with its own key, straight to the database, as a signed-in business could try
    const own = await http('PATCH', `${h.cfg.supabaseUrl}/rest/v1/tenants?id=eq.${gb.tenantId}`, {
      headers: { apikey: h.cfg.anonKey as string, Authorization: `Bearer ${gb.accessToken}`, Prefer: 'return=representation' },
      body: { billing_currency: 'USD' },
    })
    const afterOwn = (await tenantRow(gb.tenantId)).billing_currency
    check('the UK business, writing to its own row with its own key, cannot change what it pays in from pounds to dollars', before === 'GBP' && afterOwn === 'GBP', { before, after: afterOwn, status: own.status, answer: own.json })
    // through the app's settings route, with every name it might be sent under
    const put = await http('PUT', `${app}/api/tenant`, { headers: gb.cookie, body: { billingCurrency: 'USD', billing_currency: 'USD', currency: 'USD' } })
    const afterPut: Row = await tenantRow(gb.tenantId)
    check('…nor through Settings: changing its quoting currency to dollars leaves its plan in pounds', put.ok && afterPut.currency === 'USD' && afterPut.billing_currency === 'GBP', { status: put.status, row: { currency: afterPut.currency, billing: afterPut.billing_currency } })
    const again = await billing(gb)
    check('…and its billing data still offers the pound prices', JSON.stringify(offer(again.data)) === JSON.stringify(['Starter 4900 gbp', 'Pro 9900 gbp']), offer(again.data))
    const usOwn = await http('PATCH', `${h.cfg.supabaseUrl}/rest/v1/tenants?id=eq.${us.tenantId}`, {
      headers: { apikey: h.cfg.anonKey as string, Authorization: `Bearer ${us.accessToken}`, Prefer: 'return=representation' },
      body: { billing_currency: 'GBP' },
    })
    check('a US business cannot move itself onto the pound prices either', (await tenantRow(us.tenantId)).billing_currency === 'USD', { status: usOwn.status, answer: usOwn.json })
  }
}
