// T-225, the "obs" section of verify-t225 (E2, E3 on the web, E6). Against the real servers (the built
// web app, the local worker and database) and the built app's own files. No model is asked.
//
// What it proves
//   E2  the Terms and the Privacy Policy name every company that handles data for us, the four new ones
//       (Anthropic, Sentry, OpenAI, Expo) included, each with what it does; the Privacy Policy's sentence
//       still ends with Meta
//   E3  the sender of error reports is in ONE built script that no page loads: it is fetched only when a
//       fault is on screen AND the tracker's address is set (here it is not: no such request is made)
//   E3  a dashboard page that cannot draw what it was given shows the dashboard's error screen inside the
//       menu, in plain words with no error's own text, and "Try again" draws the page again
//   E6  three of the fifteen pages moved to the one fetch helper: when the host answers their request with
//       its own page (504, not JSON), each says "This is taking too long. Try again." and never the parser's
//       complaint ("Unexpected token …")
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import type { Harness } from '../t201/harness.mts'
import { ROOT } from '../lib.mjs'
import { SUB_PROCESSORS, subProcessorLine, subProcessorSentence } from '../../../apps/web/src/lib/legal/sub-processors'
import { browserCookies, get, words } from './kit.mts'

const SENDER_MARK = 'qolumns-report/1'
const TOO_LONG = 'This is taking too long. Try again.'
const HOST_PAGE = 'An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT'
const RAW = /Unexpected token|is not valid JSON|SyntaxError|FUNCTION_INVOCATION/i

/** Every built browser script that holds the mark */
function chunksWith(mark: string): string[] {
  const dir = path.join(ROOT, 'apps/web/.next/static/chunks')
  if (!existsSync(dir)) return []
  const found: string[] = []
  const walk = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const full = path.join(folder, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (name.endsWith('.js') && readFileSync(full, 'utf8').includes(mark)) found.push(path.relative(dir, full))
    }
  }
  walk(dir)
  return found
}

export async function run(h: Harness): Promise<void> {
  const { check, section } = h

  // =========================================================================
  section('E2. The legal pages name every company that handles data for us')
  // =========================================================================
  {
    const terms = await get('/terms')
    const privacy = await get('/privacy')
    const termsText = words(terms.body)
    const privacyText = words(privacy.body)
    const names = SUB_PROCESSORS.map((p) => p.name)
    check('the Terms and the Privacy Policy both open (200)', terms.status === 200 && privacy.status === 200, [terms.status, privacy.status])
    check('the four companies added by this ticket are on both: Anthropic, Sentry, OpenAI and Expo', ['Anthropic', 'Sentry', 'OpenAI', 'Expo'].every((name) => names.includes(name) && termsText.includes(name) && privacyText.includes(name)), { listed: names, onTerms: names.filter((n) => termsText.includes(n)), onPrivacy: names.filter((n) => privacyText.includes(n)) })
    const missingLines = SUB_PROCESSORS.map(subProcessorLine).filter((line) => !termsText.includes(line))
    check(`the Terms list each of the ${names.length} with what it does ("Postmark: sending email")`, missingLines.length === 0, missingLines)
    const sentence = subProcessorSentence()
    check('the Privacy Policy has the whole sentence, ending with Meta "for a business that connects its WhatsApp number"', privacyText.includes(sentence) && /for a business that connects its WhatsApp number, Meta \([^)]*\)\.$/.test(sentence), { sentence: sentence.slice(-160), found: privacyText.includes(sentence) })
  }

  // =========================================================================
  section('E3. The sender of error reports is in no page\'s scripts')
  // =========================================================================
  const senderChunks = chunksWith(SENDER_MARK)
  {
    const manifestFile = path.join(ROOT, 'apps/web/.next/app-build-manifest.json')
    const pages = existsSync(manifestFile) ? ((JSON.parse(readFileSync(manifestFile, 'utf8')) as { pages?: Record<string, string[]> }).pages ?? {}) : {}
    const carrying = Object.entries(pages).filter(([, files]) => files.some((file) => senderChunks.some((chunk) => file.endsWith(path.basename(chunk))))).map(([page]) => page)
    check('the built web app holds the sender in exactly ONE script', senderChunks.length === 1, senderChunks)
    check('…which no page loads (it is in no page\'s list of scripts: not the quote page, not the form, not the dashboard)', Object.keys(pages).length > 20 && carrying.length === 0, { pages: Object.keys(pages).length, carrying })
  }

  // =========================================================================
  section('E3 and E6. In a browser: the dashboard\'s error screen, and the host\'s own page answered for our API')
  // =========================================================================
  const biz = await h.business('t225o')
  const { browserDeps } = await import('../browser.mjs')
  const browser = await browserDeps().chromium.launch()
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
    await ctx.addCookies(browserCookies(biz))
    const page = await ctx.newPage()
    const scripts: string[] = []
    page.on('request', (req: { url(): string }) => {
      if (req.url().includes('/_next/static/chunks/')) scripts.push(req.url())
    })
    const bodyText = async () => String(await page.evaluate(() => document.body.innerText))

    // E6: three pages, each with its own request answered by the host's time-out page
    const cases = [
      { page: '/app/quotes', api: '/api/quotes', what: 'the quotes list' },
      { page: '/app/settings', api: '/api/tenant', what: 'Settings' },
      { page: '/app/settings/billing', api: '/api/billing', what: 'Plan and billing' },
    ]
    for (const c of cases) {
      let routed = 0
      const pattern = (url: URL) => url.pathname === c.api
      const handler = async (route: { request(): { method(): string }; fulfill(o: Record<string, unknown>): Promise<void>; continue(): Promise<void> }) => {
        if (route.request().method() !== 'GET') return route.continue()
        routed += 1
        await route.fulfill({ status: 504, contentType: 'text/plain', body: HOST_PAGE })
      }
      await page.route(pattern, handler)
      await page.goto(`${h.app}${c.page}`, { waitUntil: 'domcontentloaded' })
      const said = await page.getByText(TOO_LONG).first().waitFor({ timeout: 20_000 }).then(() => true).catch(() => false)
      const text = await bodyText()
      check(`${c.what} (${c.page}), whose request is answered by the host's own page (504, not JSON): it says "${TOO_LONG}"`, routed > 0 && said, { routed, text: text.slice(0, 400) })
      check(`…and never the parser's complaint or the host's words`, !RAW.test(text), text.match(RAW)?.[0])
      await page.unroute(pattern, handler)
    }

    // E3: a list the page cannot draw (an entry that is nothing) throws while the page is drawn
    {
      let routed = 0
      const pattern = (url: URL) => url.pathname === '/api/quotes'
      const handler = async (route: { request(): { method(): string }; fulfill(o: Record<string, unknown>): Promise<void>; continue(): Promise<void> }) => {
        if (route.request().method() !== 'GET') return route.continue()
        routed += 1
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [null], nextCursor: null }) })
      }
      await page.route(pattern, handler)
      await page.goto(`${h.app}/app/quotes`, { waitUntil: 'domcontentloaded' })
      const heading = page.locator('[role="alert"] h1')
      const shown = await heading.waitFor({ timeout: 20_000 }).then(() => true).catch(() => false)
      const text = await bodyText()
      check('a dashboard page that cannot draw what it was given shows the error screen: "Something went wrong on this page."', routed > 0 && shown && (await heading.innerText().catch(() => '')) === 'Something went wrong on this page.', { routed, text: text.slice(0, 400) })
      check('…inside the dashboard: the menu is still there', shown && (await page.locator('nav').count()) > 0)
      check('…in plain words: no error\'s own text', shown && !/TypeError|Cannot read|undefined|null|at \w+ \(/.test(text), text.slice(0, 400))
      check('…and with no tracker set up, the sender\'s script is never fetched', senderChunks.length === 1 && !scripts.some((url) => url.endsWith(path.basename(senderChunks[0]!))), scripts.filter((url) => /1899|report/.test(url)))
      await page.unroute(pattern, handler)
      if (shown) {
        await page.getByRole('button', { name: 'Try again' }).click()
        const gone = await page.locator('[role="alert"] h1').waitFor({ state: 'detached', timeout: 20_000 }).then(() => true).catch(() => false)
        const after = await bodyText()
        check('"Try again" draws the page again: the error screen goes and the quotes page is back', gone && !after.includes('Something went wrong on this page.'), after.slice(0, 300))
      } else check('"Try again" draws the page again: the error screen goes and the quotes page is back', false, 'the error screen never showed')
    }
    await ctx.close()
  } finally {
    await browser.close()
  }
}
