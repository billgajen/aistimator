// T-219: the website's pages AS THEY WERE before Murph's section, tag, menu item and page were
// built, each as the server draws it, with what differs from one build or run to the next put
// aside (scripts, styles, ids React makes). verify-t219 compares what the site draws WITH THE
// LAUNCH FLAG OFF with the copy kept in t219-site-before.json: "otherwise the page stays exactly
// as now". The copy was written from the code as it stood before any site file was changed.
//
// To write the copy again (only when a site page is changed on purpose, with the flag off):
//   npx tsx scripts/hardcore-test/t219-site-before.mts --write      (the web app's development server must be up, flags not "all")
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'

export const SITE_BEFORE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 't219-site-before.json')
export const SITE_PAGES = ['/', '/features', '/pricing', '/painting', '/trades'] as const

/** A page as the server drew it: its body, without what a build or a run changes */
export function siteMarkup(html: string): string {
  const body = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)?.[1] ?? html
  return body
    .replace(/<script\b[\s\S]*?<\/script>/g, '')
    .replace(/<style\b[\s\S]*?<\/style>/g, '')
    .replace(/<link\b[^>]*>/g, '')
    .replace(/<template\b[\s\S]*?<\/template>/g, '')
    .replace(/<next-route-announcer[\s\S]*?<\/next-route-announcer>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(id|for|aria-labelledby|aria-describedby|aria-controls)=":[Rr][0-9a-zA-Z]*:"/g, '$1="ID"')
    .replace(/\s+/g, ' ')
    .trim()
}

export const readSiteBefore = (): Record<string, string> => JSON.parse(readFileSync(SITE_BEFORE_FILE, 'utf8'))

export async function drawSite(app: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const page of SITE_PAGES) {
    const response = await fetch(`${app}${page}`, { signal: AbortSignal.timeout(120_000) })
    if (!response.ok) throw new Error(`${page}: ${response.status}`)
    out[page] = siteMarkup(await response.text())
  }
  return out
}

if (process.argv.includes('--write')) {
  const app = process.env.APP_URL || 'http://localhost:3000'
  const first = await drawSite(app)
  // drawn twice: a page that is not the same twice running cannot be compared at all
  const second = await drawSite(app)
  for (const page of SITE_PAGES) if (first[page] !== second[page]) throw new Error(`${page} is not drawn the same twice`)
  writeFileSync(SITE_BEFORE_FILE, `${JSON.stringify(first, null, 2)}\n`)
  console.log(`written: ${SITE_PAGES.map((page) => `${page} ${first[page]!.length} chars`).join(', ')}`)
  process.exit(0)
}
