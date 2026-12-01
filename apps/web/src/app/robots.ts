import type { MetadataRoute } from 'next'
import { ROBOTS_AGENTS, ROBOTS_DISALLOW, siteOrigin } from '@/lib/marketing/site-pages'

/**
 * T-223 (D2): /robots.txt. The marketing pages are open to every crawler; the
 * dashboard, the admin area, the API, a customer's own pages and any address
 * that carries a token are not (the list and its reasons:
 * lib/marketing/site-pages.ts). The search engines and AI crawlers the owner
 * named are each allowed by name, with the same closed paths, because a crawler
 * that finds its own name reads only its own rules. It ends with the sitemap.
 *
 * This keeps a crawler from fetching a page. Keeping a page out of results is
 * the page's own "noindex" (the dashboard and a customer's estimate send it).
 */
export default function robots(): MetadataRoute.Robots {
  const disallow = [...ROBOTS_DISALLOW]
  return {
    rules: [
      { userAgent: [...ROBOTS_AGENTS], allow: '/', disallow },
      { userAgent: '*', allow: '/', disallow },
    ],
    sitemap: `${siteOrigin()}/sitemap.xml`,
  }
}
