/**
 * T-174: the product's addresses (one file, shared with packages/shared/src/brand.ts).
 * Each name in `redirects` answers with a permanent redirect to the main
 * address, path and query string kept. The names in `previous` are not here:
 * they keep serving (see brand.ts).
 */
const domains = require('../../packages/shared/src/domains.json')
const domainRedirects = domains.redirects.map((host) => ({
  source: '/:path*',
  has: [{ type: 'host', value: host }],
  destination: `https://${domains.main}/:path*`,
  permanent: true,
}))

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@qolumns/shared'],
  /**
   * T-152: the dashboard menu is Home, Quotes, Prices, Share, Settings.
   * Renamed pages redirect (query string kept, e.g. Stripe's ?success=true).
   * Temporary (307) so a later rename never fights a cached permanent one.
   */
  async redirects() {
    return [
      // T-174: first, so an old dashboard path on a redirected name goes straight to the main address
      ...domainRedirects,
      // T-160: "Prices" is "Services" again and "Share" is "Quote link"; old
      // bookmarks and links keep working (the query string is carried over)
      { source: '/app/prices', destination: '/app/services', permanent: false },
      { source: '/app/share', destination: '/app/get-it-live', permanent: false },
      { source: '/app/widget', destination: '/app/get-it-live', permanent: false },
      // T-227: "Quote link" is "Get it live"
      { source: '/app/quote-link', destination: '/app/get-it-live', permanent: false },
      { source: '/app/branding', destination: '/app/settings/branding', permanent: false },
      { source: '/app/billing', destination: '/app/settings/billing', permanent: false },
      // T-232: the Affiliate Terms' address as first written (with a typo), in case it was given out
      { source: '/affiliatterms', destination: '/affiliate-terms', permanent: true },
    ]
  },
  /**
   * T-156: the one-tap approval page and its endpoint carry a secret in the
   * path. Never send it on as a referrer, never index it, never cache it.
   *
   * T-221: what every answer carries, and which pages may be shown inside
   * another site.
   *   - Everywhere: the browser never guesses a content type, a link to
   *     another site is told our origin and no more, and the site is HTTPS
   *     only (for this name; `includeSubDomains` and `preload` are not set:
   *     they would bind every name under the domain, which is the owner's
   *     decision).
   *   - The dashboard and the admin area are never shown in a frame (both
   *     headers: the old one for old browsers, the CSP one for the rest).
   *   - /embed is NOT in that list, and must never be: it is the form's
   *     frame on a business's own website. No other page is restricted.
   * ORDER MATTERS: when two rules set one header, the later rule wins. The
   * rule for every path is first, so the approval paths keep "no-referrer".
   * No rule looks at the host: a path is answered the same at every address
   * (a business's own address is served by its own Worker, which hands on
   * the headers of the path it fetched and never serves /app or /admin).
   *
   * T-224 (C4): the two scripts a business pastes into its own website
   * (public/widget.js and public/iframe-loader.js) are asked for on every
   * page view of every such website. A browser may now keep one for five
   * minutes, and for a day after that may use its copy once more while it
   * fetches a fresh one. So a new version reaches a visitor who has none
   * at once, and a visitor who has one within five minutes or on their
   * next page. (Both scripts only open the form's frame; the form itself
   * always comes fresh from /embed.) The framework's own files under
   * /_next/static keep their own, longer rule.
   */
  /**
   * T-227: the website script is public/qolumns-app.js. /widget.js answers with the same file, so a snippet
   * copied before T-227 keeps working with nothing to maintain.
   */
  async rewrites() {
    return [{ source: '/widget.js', destination: '/qolumns-app.js' }]
  },
  async headers() {
    const everywhere = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
    ]
    const neverFramed = [
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
    ]
    const secretPath = [
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      { key: 'Cache-Control', value: 'no-store, max-age=0' },
    ]
    const embedScript = [{ key: 'Cache-Control', value: 'public, max-age=300, stale-while-revalidate=86400' }]
    return [
      { source: '/:path*', headers: everywhere },
      { source: '/qolumns-app.js', headers: embedScript },
      { source: '/widget.js', headers: embedScript },
      { source: '/iframe-loader.js', headers: embedScript },
      { source: '/app/:path*', headers: neverFramed },
      { source: '/admin/:path*', headers: neverFramed },
      { source: '/approve/:token*', headers: secretPath },
      { source: '/api/public/approval/:token*', headers: secretPath },
    ]
  },
}

module.exports = nextConfig
