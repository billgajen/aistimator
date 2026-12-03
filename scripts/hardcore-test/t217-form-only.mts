// T-217: what the quote link shows a business that has ONLY the form, taken as it is drawn in a
// real browser, with everything that differs from one business or one run to the next put aside
// (the business's name, its keys, ids React makes). verify-t217 compares what it sees with the
// copy kept in t217-form-only.json, which was written from the code as it stood BEFORE the start
// screen was built (commit d51172e): "the page is as today".
// Written again in T-226 for one change only, on purpose (F1): a business with no colour of its own no longer
// gets the old blue default as inline colours on the form's outer element (the brand's green comes from the stylesheet).
//
// To write the copy again (only when the form itself is changed on purpose):
//   npx tsx scripts/hardcore-test/t217-form-only.mts --write      (the servers must be up)
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'

export const FORM_ONLY_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 't217-form-only.json')

/** The keys of the widget's config answer for a form-only business, in order */
export const keysOf = (json: Record<string, unknown>): string[] => Object.keys(json)

type PageLike = {
  setViewportSize: (size: { width: number; height: number }) => Promise<void>
  goto: (url: string, options?: { waitUntil?: 'domcontentloaded' }) => Promise<unknown>
  locator: (selector: string) => { first: () => { waitFor: (options?: { timeout?: number }) => Promise<void> } }
  evaluate: <T>(fn: string) => Promise<T>
}

/** The form as drawn, with what differs between businesses and runs replaced by fixed words */
export async function formMarkup(page: PageLike, url: string, business: { name: string }): Promise<string> {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  // the form itself, not its loading mark (the honeypot's own input is there from the first paint)
  await page.locator('[data-testid=form-card] input:not([name=website])').first().waitFor({ timeout: 30_000 })
  const html = await page.evaluate<string>(`document.querySelector('[data-testid=request-form]').outerHTML`)
  return html
    .split(business.name).join('BUSINESS')
    .replace(/tkey_[A-Za-z0-9]+/g, 'KEY')
    .replace(/svc_[A-Za-z0-9]+/g, 'SERVICE')
    .replace(/(id|for|aria-labelledby|aria-describedby|aria-controls)=":r[0-9a-z]+:"/g, '$1="ID"')
}

export const readCopy = (): { configKeys: string[]; markup: Record<string, string> } => JSON.parse(readFileSync(FORM_ONLY_FILE, 'utf8'))

if (process.argv.includes('--write')) {
  const { h } = await import('./t201/harness.mts')
  const { http } = await import('./lib.mjs')
  const { browserDeps } = await import('./browser.mjs')
  const biz = await h.business('form-only')
  await h.paintService(biz as never)
  const key = await h.siteKey(biz as never)
  const slug = String((await h.rows('tenants', `id=eq.${biz.tenantId}&select=slug`))[0]?.slug)
  const config = (await http('GET', `${h.app}/api/public/widget/config?tenantKey=${key}`)).json as Record<string, unknown>
  const browser = await browserDeps().chromium.launch()
  const markup: Record<string, string> = {}
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
    const page = await ctx.newPage()
    markup[`link-${width}`] = await formMarkup(page as unknown as PageLike, `${h.app}/quote/${slug}`, biz)
    markup[`embed-${width}`] = await formMarkup(page as unknown as PageLike, `${h.app}/embed/${key}`, biz)
    await ctx.close()
  }
  await browser.close()
  writeFileSync(FORM_ONLY_FILE, `${JSON.stringify({ configKeys: keysOf(config), markup }, null, 2)}\n`)
  console.log(`written: ${keysOf(config).length} config keys, ${Object.entries(markup).map(([k, v]) => `${k} ${v.length} chars`).join(', ')}`)
  process.exit(0)
}
