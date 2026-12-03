// T-226, the "uk" section of verify-t226 (Part D: UK versions of every template, behind one switch that is off
// until the owner has reviewed the prices). The built web app on this stack is built with the switch off
// (NEXT_PUBLIC_UK_TEMPLATES is read at build time), so this proves the OFF side: everyone sees today's lists.
//
// What it proves (a browser)
//   D1 setup's first step offers a UK business only "Painting & Decorating (UK)", as before T-226
//   D2 "Add from a template" offers it the same one template, priced in pounds
//   D3 a US business still sees the 16 US templates, as before
import type { Harness } from '../t201/harness.mts'
import { browserCookies } from '../t224/kit.mts'
import { openBrowser, signedUp, type SignedUp } from './country-kit.mts'

const UK_TODAY = ['Painting & Decorating (UK)']

export async function run(h: Harness): Promise<void> {
  const { check, section, app } = h
  const gb = await signedUp('t226ukgb', { country: 'GB', currency: 'GBP' })
  const us = await signedUp('t226ukus', { country: 'US', currency: 'USD' })

  const browser = await openBrowser()
  try {
    const open = async (biz: SignedUp, timezoneId: string) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', timezoneId, locale: timezoneId.startsWith('Europe') ? 'en-GB' : 'en-US' })
      await ctx.addCookies(browserCookies(biz))
      return { ctx, page: await ctx.newPage() }
    }
    const tradesOf = async (biz: SignedUp, timezoneId: string) => {
      const { ctx, page } = await open(biz, timezoneId)
      await page.goto(`${app}/app/onboarding`, { waitUntil: 'networkidle' })
      await page.getByTestId('trade-option').first().waitFor({ timeout: 30_000 }).catch(() => undefined)
      const where = await page.getByTestId('country-select').first().inputValue().catch(() => '')
      const trades = (await page.getByTestId('trade-option').evaluateAll((buttons: Element[]) => buttons.map((button) => button.querySelector('span span')?.textContent ?? ''))) as string[]
      const other = await page.getByTestId('trade-option-other').count()
      await ctx.close()
      return { where, trades, other }
    }

    // =========================================================================
    section('D1. Setup\'s first step for a UK business, the UK templates switched off')
    // =========================================================================
    const ukSetup = await tradesOf(gb, 'Europe/London')
    check('setup shows the UK business on United Kingdom, offering only "Painting & Decorating (UK)" and "Something else", as before', ukSetup.where === 'GB' && JSON.stringify(ukSetup.trades) === JSON.stringify(UK_TODAY) && ukSetup.other === 1, ukSetup)

    // =========================================================================
    section('D2. "Add from a template" for the UK business')
    // =========================================================================
    {
      const { ctx, page } = await open(gb, 'Europe/London')
      await page.goto(`${app}/app/services`, { waitUntil: 'networkidle' })
      await page.getByTestId('add-from-template').first().click()
      await page.getByTestId('template-group').first().waitFor({ timeout: 30_000 }).catch(() => undefined)
      const groups = ((await page.getByTestId('template-group').evaluateAll((sections: Element[]) => sections.map((s) => s.querySelector('h3')?.textContent ?? ''))) as string[]).map((g) => g.trim())
      const prices = ((await page.getByTestId('template-price').allInnerTexts()) as string[]).map((t) => t.trim())
      const setNote = await page.getByTestId('template-set-prices').count()
      check('"Add from a template" offers the UK business the same one template, "Painting & Decorating (UK)"', groups.length === 1 && groups[0]!.toLowerCase() === UK_TODAY[0]!.toLowerCase(), groups)
      check('…each of its services with a starting price in pounds, and no "Set your prices" note', prices.length > 0 && prices.every((p) => p.startsWith('£')) && setNote === 0, { prices, setNote })
      await ctx.close()
    }

    // =========================================================================
    section('D3. A US business, as before')
    // =========================================================================
    const usSetup = await tradesOf(us, 'America/Chicago')
    check('setup offers a US business the 16 US templates, each named "(US)", and "Something else"', usSetup.where === 'US' && usSetup.trades.length === 16 && usSetup.trades.every((name) => name.endsWith('(US)')) && usSetup.other === 1, usSetup)
  } finally {
    await browser.close()
  }
}
