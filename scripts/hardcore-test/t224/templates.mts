// T-224, the "templates" section of verify-t224 (Part G: seven more template trades). Through the
// real web app and the real local worker. No model is asked: a template's price comes from its
// own lines and the customer's answers.
//
// What it proves
//   - a service made from a new template, exactly as setup makes it, is created live and asks for
//     no photo; a request with no photo is priced from its answers to the cent the template gives:
//     Roof Replacement 14,000, Tree Trimming 1,562.50, Labor-Only Moving Help 240 (T-225: the new hourly rate)
//   - a "menu" template (Small Jobs) with no count answered is held, never sent at its minimum
//   - in a browser: setup's first screen offers a new US business 16 trades, the seven new ones
//     last and in order, then "Something else"; picking one lists its services and the next
//     screen says the prices are typical starting prices; "Add from a template" lists the same 16
//     with each service's starting price, and a service added there starts switched off, opened
//     at its prices
import type { Harness, Row } from '../t201/harness.mts'
import { http } from '../lib.mjs'
import { MENU_UNANSWERED_HOLD_REASON } from '../../../packages/shared/src/pricing-match'
import { getPack } from '../../../apps/web/src/lib/vertical-packs'
import { packServices, servicePayload } from '../../../apps/web/src/lib/onboarding-service'
import { browserCookies, reasonOf, request, totalOf } from './kit.mts'

const NEW_TRADES = ['Cleaning (US)', 'Moving (US)', 'Pest control (US)', 'Roofing (US)', 'Handyman (US)', 'Landscaping and lawn care (US)', 'Tree care (US)']
const PRICE_NOTE = 'These are typical starting prices. Change them to yours.'

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app } = h
  const biz = await h.business('t224t')
  const key = await h.siteKey(biz)

  /** One service of a template, created with the very request setup sends for it */
  const fromTemplate = async (packId: string, name: string) => {
    const pack = getPack(packId)
    const draft = pack ? packServices([pack]).find((svc) => svc.name === name) : undefined
    if (!draft) return { id: '', live: false, minPhotos: undefined as number | undefined, problem: `no "${name}" in ${packId}` as unknown }
    const made = await http('POST', `${app}/api/services`, { headers: biz.cookie, body: servicePayload(draft) })
    const id = String((made.json as { service?: { id?: string } } | null)?.service?.id ?? '')
    const row: Row = id ? ((await rows('services', `id=eq.${id}&select=active,media_config`))[0] ?? {}) : {}
    return { id, live: made.ok && row.active === true, minPhotos: (row.media_config as { minPhotos?: number } | null)?.minPhotos, problem: made.json as unknown }
  }
  const ask = (serviceId: string, customer: string, note: string, answers: Record<string, unknown>) =>
    request(key, serviceId, customer, [{ fieldId: '_project_description', value: note }, ...Object.entries(answers).map(([fieldId, value]) => ({ fieldId, value }))])
  const pricedNoPhoto = (row: Row) => ['sent', 'pending_review'].includes(String(row.status))

  // =========================================================================
  section('Templates. A service from a new template, and a request priced from its answers with no photo')
  // =========================================================================
  const roof = await fromTemplate('roofing-us', 'Roof Replacement')
  const trees = await fromTemplate('tree-care-us', 'Tree Trimming')
  const movers = await fromTemplate('moving-us', 'Labor-Only Moving Help')
  const small = await fromTemplate('handyman-us', 'Small Jobs')
  check('Roof Replacement, Tree Trimming, Labor-Only Moving Help and Small Jobs are created live from their templates, and none asks for a photo', [roof, trees, movers, small].every((svc) => svc.live && svc.minPhotos === 0), [roof, trees, movers, small].filter((svc) => !svc.live || svc.minPhotos !== 0).map((svc) => svc.problem))

  const roofQuote = await ask(roof.id, 'Rhea Roof', 'A new shingle roof on a one-story house.', { rp_home_sqft: 2000, rp_stories: 'One story', rp_garage: 'No garage', rp_steep: 'No, you could walk on it', rp_layers: 'One', rp_roof_unit: 'Square feet' })
  check('Roof Replacement, 2,000 sq ft, one story, not steep, one layer: 14,000', roofQuote.sent.ok && pricedNoPhoto(roofQuote.quote) && totalOf(roofQuote.quote) === 14000, { sent: roofQuote.sent.json, status: roofQuote.quote.status, total: totalOf(roofQuote.quote), reason: reasonOf(roofQuote.quote) })
  const treeQuote = await ask(trees.id, 'Tad Trees', 'Two small trees and a large one need trimming, close to the house.', { tt_small_count: 2, tt_large_count: 1, tt_hazard_near: 'Yes' })
  check('Tree Trimming, two small trees and a large one, close to a building: 1,562.50', treeQuote.sent.ok && pricedNoPhoto(treeQuote.quote) && totalOf(treeQuote.quote) === 1562.5, { sent: treeQuote.sent.json, status: treeQuote.quote.status, total: totalOf(treeQuote.quote), reason: reasonOf(treeQuote.quote) })
  const moveQuote = await ask(movers.id, 'Mo Movers', 'Help loading a truck for an hour.', { lb_crew: '2 movers', lb_hours: 1 })
  check('Labor-Only Moving Help, 2 movers for 1 hour: 240 (the two-hour minimum)', moveQuote.sent.ok && pricedNoPhoto(moveQuote.quote) && totalOf(moveQuote.quote) === 240, { sent: moveQuote.sent.json, status: moveQuote.quote.status, total: totalOf(moveQuote.quote), reason: reasonOf(moveQuote.quote) })
  const none = await ask(small.id, 'Nell Nothing', 'A few small jobs around the house.', {})
  check('Small Jobs with no count answered is held for the business, never sent at its minimum charge', none.sent.ok ? none.quote.status === 'pending_review' && none.quote.review_hold !== 'shown' && reasonOf(none.quote).includes(MENU_UNANSWERED_HOLD_REASON) : none.sent.status === 400, { sent: none.sent.status, status: none.quote.status, hold: none.quote.review_hold, reason: reasonOf(none.quote), answer: none.sent.json })
  console.log(`   Small Jobs with no count: ${none.sent.ok ? `accepted, then ${String(none.quote.status)}` : `refused by the API (${none.sent.status})`}`)

  // =========================================================================
  section('Templates in a browser: setup\'s first screen, and "Add from a template"')
  // =========================================================================
  {
    const fresh = await h.business('t224n')
    const { browserDeps } = await import('../browser.mjs')
    const browser = await browserDeps().chromium.launch()
    try {
      // setup offers the trades of where the browser is: a US business's browser is in a US time zone
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', timezoneId: 'America/Chicago', locale: 'en-US' })
      await ctx.addCookies(browserCookies(fresh))
      const page = await ctx.newPage()
      await page.goto(`${app}/app/onboarding`, { waitUntil: 'networkidle' })
      await page.getByTestId('trade-option').first().waitFor({ timeout: 30_000 }).catch(() => undefined)
      const trades = (await page.getByTestId('trade-option').evaluateAll((buttons: Element[]) => buttons.map((button) => button.querySelector('span span')?.textContent ?? ''))) as string[]
      check('setup offers a new US business 16 trades, then "Something else"', trades.length === 16 && (await page.getByTestId('trade-option-other').count()) === 1, trades)
      check('…the seven new ones are the last seven, in order', JSON.stringify(trades.slice(-7)) === JSON.stringify(NEW_TRADES), trades.slice(-7))
      await page.getByTestId('trade-option').filter({ hasText: 'Roofing (US)' }).click()
      await page.getByRole('button', { name: 'Continue' }).click()
      const found = await page.getByText('Looks right — continue').waitFor({ timeout: 30_000 }).then(() => true, () => false)
      const list = found ? await page.locator('body').innerText() : ''
      check('picking "Roofing (US)" lists its three services', found && ['Roof Repair', 'Roof Replacement', 'Roof Inspection'].every((name) => list.includes(name)), list.replace(/\s+/g, ' ').slice(0, 300))
      if (found) await page.getByText('Looks right — continue').click()
      const prices = await page.getByText(PRICE_NOTE).first().waitFor({ timeout: 30_000 }).then(() => true, () => false)
      check(`…and "Check your prices" says "${PRICE_NOTE}"`, prices && (await page.locator('h1').first().innerText()).includes('Check your prices'), (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 300))

      // "Add from a template", for the same business (it has made no service yet)
      await page.goto(`${app}/app/services`, { waitUntil: 'networkidle' })
      await page.getByTestId('add-from-template').first().click()
      await page.getByTestId('template-group').first().waitFor({ timeout: 30_000 }).catch(() => undefined)
      const groups = (await page.getByTestId('template-group').evaluateAll((sections: Element[]) => sections.map((s) => s.querySelector('h3')?.textContent ?? ''))) as string[]
      check('"Add from a template" lists the same 16 trades, the seven new ones among them', groups.length === 16 && NEW_TRADES.every((name) => groups.some((group) => group.trim().toLowerCase() === name.toLowerCase())), groups)
      const treeGroup = page.getByTestId('template-group').filter({ hasText: /tree care \(US\)/i })
      const treePrices = (await treeGroup.getByTestId('template-price').allInnerTexts()).map((text: string) => text.trim())
      check('…under "Tree care (US)" three services, each with its starting price: $200 per tree, $400 per tree, $100 per stump', (await treeGroup.getByTestId('template-service').count()) === 3 && JSON.stringify(treePrices) === JSON.stringify(['$200 per tree', '$400 per tree', '$100 per stump']), treePrices)
      await page.getByTestId('template-service').filter({ hasText: 'Roof Replacement' }).getByRole('button').click()
      const opened = await page.getByTestId('template-prices-note').first().waitFor({ timeout: 30_000 }).then(() => true, () => false)
      const added = (await rows('services', `tenant_id=eq.${fresh.tenantId}&name=eq.Roof%20Replacement&select=active`)) as Array<{ active?: boolean }>
      check('adding "Roof Replacement" there creates it switched off, and opens it at its prices with the note to check them', opened && added.length === 1 && added[0]!.active === false, { opened, added, page: opened ? '' : (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 300) })
      await ctx.close()
    } finally {
      await browser.close()
    }
  }
}
