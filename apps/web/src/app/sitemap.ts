import type { MetadataRoute } from 'next'
import { sitemapUrls } from '@/lib/marketing/site-pages'

/**
 * T-223 (D1): /sitemap.xml. Every public marketing page, from the ONE list
 * (lib/marketing/site-pages.ts): a page added there is in the sitemap, and a
 * page the site does not show (the assistant's, until she is open to every
 * business) is not. No date is given for a page: we do not record when its
 * words last changed, and a made-up date is worse than none.
 * T-224 (F4): only pages. /get-app is a redirect to an app store and is not
 * listed (the list itself marks it `sitemap: false`).
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapUrls().map((url) => ({ url }))
}
