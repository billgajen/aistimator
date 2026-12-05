/**
 * T-223 (part D): the public marketing pages, as ONE list.
 *
 * The sitemap (app/sitemap.ts), every page's own title, description, canonical
 * address, Open Graph and Twitter tags (`pageMetadata` below), the page list in
 * /llms.txt and the addresses sent to IndexNow all read this list. A new
 * marketing page is added here and nowhere else; a unit test
 * (marketing-t223.test.ts) fails when a public page is missing from it, when a
 * page in it does not take its tags from `pageMetadata`, or when a title or a
 * description breaks the rules:
 *
 *   - a title is unique and under 60 characters;
 *   - a description is under 155 characters.
 *
 * A page the site does not show is not in the list: the assistant's page is
 * here only once she is open to every business (lib/marketing/launch.ts), so
 * until then it is in no sitemap, no structured data and no llms.txt.
 *
 * The site's address is never typed: it is NEXT_PUBLIC_APP_URL, the setting
 * every link of the web app already comes from.
 */
import type { Metadata } from 'next'
import { AFFILIATE_TERMS_PATH, COOKIES_PATH, PRODUCT_NAME, SUPPORT_PATH, freeOfferLabel } from '@qolumns/shared'
import { FEATURES_META } from './features-copy'
import { PAGE_META } from './home-copy'
import { launched } from './launch'
import { MURPH_PAGE, MURPH_PATH } from './murph-copy'
import { PRICING_DESCRIPTION } from './plan-claims'
import { TRADES, tradeHref } from './trades'
import { WHO_META } from './who-its-for'

type Env = Record<string, string | undefined>

/** The longest a title and a description may be: each must be UNDER its number */
export const TITLE_UNDER = 60
export const DESCRIPTION_UNDER = 155

export interface SitePage {
  /** Its address on the site: "/", "/pricing" */
  path: string
  /** The file that draws it, under src/app (the unit test reads it) */
  file: string
  title: string
  description: string
  /** Listed in the sitemap (and so sent to IndexNow) */
  sitemap: boolean
  /**
   * `redirect`: an address that sends the visitor on and has no page of its own, so it has no tags
   * (/get-app goes to the visitor's app store). Everything else is a `page`.
   * T-224 (F4): a redirect is never in the sitemap (`sitemap: false`): a sitemap lists pages, and a search
   * engine that follows this one lands on a store or on Home, which is listed itself. It stays in THIS list
   * (so it is a known public address, open to crawlers), and because /llms.txt and IndexNow list what the
   * sitemap lists, it is in neither of those from now on.
   */
  kind: 'page' | 'redirect'
}

/** The site's own address, with no slash at its end */
export function siteOrigin(env: Env = process.env): string {
  return (env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '')
}

/** A page's whole address */
export const siteUrl = (path: string, env: Env = process.env): string => `${siteOrigin(env)}${path === '/' ? '' : path}`

const page = (path: string, file: string, title: string, description: string): SitePage => ({ path, file, title, description, sitemap: true, kind: 'page' })

/** The words of the pages whose only copy file is this list */
export const PAGE_WORDS = {
  support: {
    title: `Support — ${PRODUCT_NAME}`,
    description: `How to get help with ${PRODUCT_NAME}: email us, ask in the Help panel, and where to find the Help guide, the Privacy Policy, the Terms and account deletion.`,
  },
  privacy: { title: `Privacy Policy — ${PRODUCT_NAME}`, description: `How ${PRODUCT_NAME} collects, uses and protects personal data.` },
  terms: { title: `Terms of Service — ${PRODUCT_NAME}`, description: `The terms that govern your use of ${PRODUCT_NAME}.` },
  // T-226 (Meta ads addendum): every cookie and browser-storage item the site uses
  cookies: { title: `Cookies — ${PRODUCT_NAME}`, description: `Every cookie and browser-storage item ${PRODUCT_NAME} uses, what each does, how long it lasts, and how to change your choice.` },
  // T-232: the partner programme's terms (Reditus)
  affiliateTerms: { title: `Affiliate Terms — ${PRODUCT_NAME}`, description: `The terms for partners who refer businesses to ${PRODUCT_NAME} through Reditus: commission, payment and the rules.` },
  getApp: { title: `Get the app — ${PRODUCT_NAME}`, description: `Opens the ${PRODUCT_NAME} app in the App Store or on Google Play.` },
  // the free offer in the site's own words, from the plan definitions: no number is typed here
  signup: { title: `Create your account — ${PRODUCT_NAME}`, description: `Create your ${PRODUCT_NAME} account. ${freeOfferLabel()}.` },
} as const

/** The path of sign-up: every `/signup?plan=…` address is one page, this one */
export const SIGNUP_PATH = '/signup'

/**
 * THE list. In the order the sitemap gives them: Home, what it does, what it costs, the assistant
 * (once she is open to every business), who it is for and each trade's page, then support and the three
 * legal pages (T-226 added Cookies). Two entries are not in the sitemap: /get-app, which is a redirect (T-224), and sign-up,
 * which is last and is here so that its canonical address and its tags come from the same helper.
 */
export function sitePages(env: Env = process.env): SitePage[] {
  return [
    page('/', 'page.tsx', PAGE_META.title, PAGE_META.description),
    page('/features', 'features/page.tsx', FEATURES_META.title, FEATURES_META.description),
    page('/pricing', 'pricing/page.tsx', `Pricing — ${PRODUCT_NAME}`, PRICING_DESCRIPTION),
    ...(launched('assistant', env) ? [page(MURPH_PATH, 'murph/page.tsx', MURPH_PAGE.meta.title, MURPH_PAGE.meta.description)] : []),
    page('/trades', 'trades/page.tsx', WHO_META.title, WHO_META.description),
    ...TRADES.map((trade) => page(tradeHref(trade), trade.slug === 'painting' ? 'painting/page.tsx' : 'trades/[trade]/page.tsx', trade.metaTitle, trade.metaDescription)),
    { ...page('/get-app', 'get-app/route.ts', PAGE_WORDS.getApp.title, PAGE_WORDS.getApp.description), kind: 'redirect', sitemap: false },
    page(SUPPORT_PATH, 'support/page.tsx', PAGE_WORDS.support.title, PAGE_WORDS.support.description),
    page('/privacy', 'privacy/page.tsx', PAGE_WORDS.privacy.title, PAGE_WORDS.privacy.description),
    page('/terms', 'terms/page.tsx', PAGE_WORDS.terms.title, PAGE_WORDS.terms.description),
    page(COOKIES_PATH, 'cookies/page.tsx', PAGE_WORDS.cookies.title, PAGE_WORDS.cookies.description),
    page(AFFILIATE_TERMS_PATH, 'affiliate-terms/page.tsx', PAGE_WORDS.affiliateTerms.title, PAGE_WORDS.affiliateTerms.description),
    { ...page(SIGNUP_PATH, '(auth)/signup/layout.tsx', PAGE_WORDS.signup.title, PAGE_WORDS.signup.description), sitemap: false },
  ]
}

/** One page of the list, or undefined when the site does not show it */
export function sitePage(path: string, env: Env = process.env): SitePage | undefined {
  return sitePages(env).find((entry) => entry.path === path)
}

/** The addresses the sitemap lists, whole */
export function sitemapUrls(env: Env = process.env): string[] {
  return sitePages(env)
    .filter((entry) => entry.sitemap)
    .map((entry) => siteUrl(entry.path, env))
}

/** The social preview picture every page shares (app/opengraph-image.png and app/twitter-image.png, 1200 × 630) */
export const SOCIAL_IMAGE = { openGraph: '/opengraph-image.png', twitter: '/twitter-image.png', width: 1200, height: 630, alt: PRODUCT_NAME } as const

/**
 * THE helper: a marketing page's head tags. Its title and description, its canonical address (so
 * an address with something after a "?" is the same page), and its Open Graph and Twitter tags with
 * the shared preview picture. Addresses are written from the path; Next makes them whole from
 * `metadataBase` (app/layout.tsx), which is the site's own address.
 *
 * A path that is not in the list is a mistake in the code, and throws when the page is built.
 */
export function pageMetadata(path: string, env: Env = process.env): Metadata {
  const entry = sitePage(path, env)
  if (!entry) throw new Error(`${path} is not in the list of the site's pages (lib/marketing/site-pages.ts)`)
  const { title, description } = entry
  return {
    title,
    description,
    alternates: { canonical: entry.path },
    openGraph: {
      title,
      description,
      url: entry.path,
      siteName: PRODUCT_NAME,
      type: 'website',
      images: [{ url: SOCIAL_IMAGE.openGraph, width: SOCIAL_IMAGE.width, height: SOCIAL_IMAGE.height, alt: SOCIAL_IMAGE.alt }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [{ url: SOCIAL_IMAGE.twitter, alt: SOCIAL_IMAGE.alt }] },
  }
}

/**
 * Where a search engine or an AI crawler may not go (app/robots.ts). Each is the start of a path:
 * the dashboard, the admin area, the API, the customer's own pages (an estimate, a business's quote
 * link, the one-tap approval, a booking, the 3D model), the form's frame, sign-in's own steps, and
 * the two pages that are for us or for a visitor to try. `$` ends a path, so "/app$" is the
 * dashboard's first page and "/app/" everything under it, while "/apple-icon.png" stays open.
 * The last line is any address that carries a token after its "?".
 */
export const ROBOTS_DISALLOW: readonly string[] = ['/app$', '/app/', '/admin', '/api/', '/q/', '/quote/', '/approve/', '/embed/', '/visit/', '/room-model', '/auth/', '/design', '/demo', '/*?*token=']

/** The crawlers named one by one, so that none of them has to rely on the rule for everyone */
export const ROBOTS_AGENTS: readonly string[] = ['Googlebot', 'Bingbot', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'ClaudeBot', 'Google-Extended']
