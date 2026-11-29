// T-218b check, the third part: Cloudflare ASKS the visitor to tick a box. The web app is started
// with Cloudflare's published TEST site key that always asks (its documentation's "forces an
// interactive challenge"; it protects nothing), and there is no stand-in for Cloudflare.
// IT NEEDS THE INTERNET. Nothing here ticks the box: what is checked is what the page shows and
// says while it waits for a person. t218b-kit.mts is what the three scripts share.
//
// What it proves, at 390 and 1280 px, on the quote link
//   - the box is drawn in the check's element, under the call's card, on screen
//   - the page says what to do in words: before Start ("…then start the call") and while a press
//     is waiting ("…your call starts as soon as you do"), with the button reading "Starting…"
//   - nothing is asked of the server while it waits, and "Not now" gives the press up
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t218bask --sets t218bask
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { h } from './t201/harness.mts'
import { ROOT } from './lib.mjs'
import { CLOUDFLARE, done, openBusiness, openPage, sleep } from './t218b-kit.mts'
import { CHECK_ASK_MESSAGE } from '../../apps/web/src/lib/assistant/human-check'

const { app, check, section } = h
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t218b')
mkdirSync(outDir, { recursive: true })
const { slug } = await openBusiness()

try {
  section('Cloudflare asks for a tick')
  const reach = await fetch(`https://${CLOUDFLARE}/turnstile/v0/api.js`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.status).catch((e: Error) => e.name)
  check('Cloudflare can be reached from this machine (THIS CHECK NEEDS THE INTERNET: every check below fails without it)', reach === 200, reach)
  const { browserDeps } = await import('./browser.mjs')
  const browser = await browserDeps().chromium.launch()
  const pageErrors: string[] = []
  try {
    for (const width of [390, 1280]) {
      const o = await openPage(browser, pageErrors, width, `${app}/quote/${slug}`)
      await o.p.locator('[data-testid=start-choice][data-choice=talk]').click({ timeout: 40_000 })
      await o.p.locator('[data-testid=assistant][data-stage=details]').waitFor({ timeout: 30_000 })
      const line = o.p.locator('[data-testid=human-check-ask]')
      const shown = await line.waitFor({ timeout: 20_000 }).then(() => true).catch(() => false)
      check(`${width}: as the form opens Cloudflare asks for a tick, and the page says what to do before Start is pressed`, shown && (await line.innerText()) === CHECK_ASK_MESSAGE.before && (await line.getAttribute('role')) === 'status', await line.innerText().catch(() => ''))
      await sleep(600)
      const place = await o.p.evaluate(() => {
        const box = document.querySelector('[data-testid=human-check]')!.getBoundingClientRect()
        const card = document.querySelector('[data-testid=assistant]')!.getBoundingClientRect()
        return { height: Math.round(box.height), under: box.top >= card.bottom - 1, onScreen: box.top >= 0 && box.bottom <= window.innerHeight + 1, sideways: document.documentElement.scrollWidth > window.innerWidth + 1 }
      })
      check(`${width}: Cloudflare's box is drawn under the call's card, on screen, and nothing scrolls sideways`, place.height >= 40 && place.under && place.onScreen && !place.sideways, place)
      await o.p.locator('#call-name').fill('Tomas Reed')
      await o.p.locator('#call-email').fill('tomas.reed@example.com')
      await o.p.locator('#call-phone').fill('(555) 201-3434')
      await o.p.locator('[data-testid=start-call]').click()
      await sleep(1500)
      const button = o.p.locator('[data-testid=start-call]')
      check(`${width}: Start pressed: the button reads "Starting…" and cannot be pressed twice, and the line says the call starts once the box is ticked`, (await button.innerText()).includes('Starting') && (await button.isDisabled()) && (await line.innerText()) === CHECK_ASK_MESSAGE.starting, await line.innerText().catch(() => ''))
      check(`${width}: while it waits for the person the form stays on screen and nothing is asked of the server`, (await o.p.locator('[data-testid=assistant][data-stage=details]').count()) === 1 && o.sent.every((s) => s.path !== '/api/public/assistant/start'))
      await o.p.screenshot({ path: path.join(outDir, `asked-for-a-tick-${width}.png`) })
      await o.p.getByRole('button', { name: 'Not now' }).click()
      await sleep(800)
      check(`${width}: "Not now" gives the press up: back at her button, and still nothing was asked of the server`, (await o.p.locator('[data-testid=assistant][data-stage=idle]').count()) === 1 && o.sent.every((s) => s.path !== '/api/public/assistant/start'))
      await o.ctx.close()
    }
    check('no page raised a script error', pageErrors.length === 0, pageErrors.slice(0, 3))
  } finally {
    await browser.close()
  }
} catch (error) {
  check('the script ran to its end', false, error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 400) : String(error))
}
done()
