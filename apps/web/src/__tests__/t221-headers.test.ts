/**
 * T-221: the headers every answer carries, and which pages may be shown inside another site.
 *   - everywhere: no content-type sniffing, a referrer policy, HTTPS only;
 *   - the dashboard and the admin area are never shown in a frame;
 *   - the form (/embed) is: that is the widget's frame on a business's own website;
 *   - the one-tap approval paths keep their own, stricter headers (T-156).
 * The rules are read from next.config.js and matched the way Next matches them (its own
 * path-to-regexp; when two rules set one header, the later rule wins).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addressRoute } from '@qolumns/shared'
import { GUIDES } from '@/lib/guides'
import { HERO_KEYS } from '@/lib/marketing/home-copy'

const WEB = join(__dirname, '../..')
/** Next's own copy of path-to-regexp (it ships no types for it) */
const { pathToRegexp } = createRequire(join(WEB, 'package.json'))('next/dist/compiled/path-to-regexp') as { pathToRegexp: (path: string, keys: unknown[], options: { strict: boolean; sensitive: boolean; delimiter: string }) => RegExp }
type Rule = { source: string; headers: Array<{ key: string; value: string }>; has?: unknown; missing?: unknown }

async function rules(): Promise<Rule[]> {
  const config = (await import(join(WEB, 'next.config.js'))).default as { headers: () => Promise<Rule[]> }
  return config.headers()
}

/** A rule's pattern as Next builds it (lib/build-custom-route.js): its path-to-regexp, then one optional closing slash */
function matcher(source: string): RegExp {
  const compiled = pathToRegexp(source, [], { strict: true, sensitive: false, delimiter: '/' })
  return new RegExp(compiled.source.replace(/\$$/, '(?:/)?$'), compiled.flags)
}

/** The headers a path is answered with: every matching rule in order, a later one replacing an earlier one's header */
function headersFor(all: Rule[], path: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rule of all) {
    if (!matcher(rule.source).test(path)) continue
    for (const header of rule.headers) out[header.key.toLowerCase()] = header.value
  }
  return out
}

const EVERYWHERE = ['/', '/pricing', '/login', '/app', '/app/quotes/qte_1', '/admin', '/admin/tenants', '/embed/tk_1', '/quote/a-business', '/q/qte_1', '/q/qte_1/clarify', '/visit/x', '/approve/tok_1', '/api/public/approval/tok_1', '/api/public/quotes', '/api/app/account', '/widget.js', '/iframe-loader.js', '/get-app']
const NEVER_FRAMED = ['/app', '/app/', '/app/quotes', '/app/quotes/qte_1/trace', '/app/settings/billing', '/app/assistant', '/admin', '/admin/tenants', '/admin/support/problems/1', '/admin/voice-test']
const MAY_BE_FRAMED = ['/embed/tk_1', '/embed/tk_1/anything', '/', '/pricing', '/quote/a-business', '/q/qte_1', '/visit/x', '/approve/tok_1', '/approve', '/apple-icon.png', '/application', '/administrator', '/api/public/quotes', '/widget.js', '/iframe-loader.js', '/login', '/demo']

describe('T-221 headers', () => {
  it('no rule depends on the host or on a header: a path is answered the same at every address', async () => {
    for (const rule of await rules()) {
      expect(rule.has, rule.source).toBeUndefined()
      expect(rule.missing, rule.source).toBeUndefined()
    }
  })

  it('every answer: no sniffing, a referrer policy, HTTPS only', async () => {
    const all = await rules()
    for (const path of EVERYWHERE) {
      const headers = headersFor(all, path)
      expect(headers['x-content-type-options'], path).toBe('nosniff')
      expect(headers['referrer-policy'], path).toBeTruthy()
      const hsts = /^max-age=(\d+)/.exec(headers['strict-transport-security'] ?? '')
      expect(Number(hsts?.[1] ?? 0), path).toBeGreaterThanOrEqual(31_536_000)
    }
  })

  it('the referrer policy is strict-origin-when-cross-origin, except where a secret is in the path, which sends none (T-156, unchanged)', async () => {
    const all = await rules()
    for (const path of EVERYWHERE) {
      const secret = path.startsWith('/approve/') || path.startsWith('/api/public/approval/')
      expect(headersFor(all, path)['referrer-policy'], path).toBe(secret ? 'no-referrer' : 'strict-origin-when-cross-origin')
    }
    for (const path of ['/approve/tok_1', '/api/public/approval/tok_1', '/api/public/approval/tok_1/photos/ast_1']) {
      const headers = headersFor(all, path)
      expect(headers['x-robots-tag'], path).toBe('noindex, nofollow')
      expect(headers['cache-control'], path).toBe('no-store, max-age=0')
    }
    // and only there
    expect(headersFor(all, '/app')['cache-control']).toBeUndefined()
    expect(headersFor(all, '/embed/tk_1')['x-robots-tag']).toBeUndefined()
  })

  it('the dashboard and the admin area are never shown in a frame: both headers, on every path under them', async () => {
    const all = await rules()
    for (const path of NEVER_FRAMED) {
      const headers = headersFor(all, path)
      expect(headers['x-frame-options'], path).toBe('DENY')
      expect(headers['content-security-policy'], path).toBe("frame-ancestors 'none'")
    }
  })

  it('the form stays frameable by any site, and so does every page that is not the dashboard or the admin area', async () => {
    const all = await rules()
    for (const path of MAY_BE_FRAMED) {
      const headers = headersFor(all, path)
      expect(headers['x-frame-options'], path).toBeUndefined()
      expect(headers['content-security-policy'], path).toBeUndefined()
    }
  })

  it('the one policy there is says who may frame a page and nothing else: it names no source of media, scripts or anything a page loads (T-207: the guide videos)', async () => {
    const all = await rules()
    const policies = all.flatMap((rule) => rule.headers.filter((header) => header.key.toLowerCase() === 'content-security-policy').map((header) => header.value))
    expect(policies.length).toBeGreaterThan(0)
    for (const policy of policies) expect(policy).toBe("frame-ancestors 'none'")
    const config = readFileSync(join(WEB, 'next.config.js'), 'utf8')
    expect(config).not.toMatch(/media-src|default-src|script-src|img-src|connect-src/i)
    // a video's own address, and the pages that play one, are answered with no policy at all
    for (const path of [...Object.values(GUIDES).map((guide) => guide.src), '/support', '/']) expect(headersFor(all, path)['content-security-policy'], path).toBeUndefined()
  })

  it('nothing rewrites a path on the way in, so the rule for the path asked is the rule that applies', async () => {
    const middleware = readFileSync(join(WEB, 'src/middleware.ts'), 'utf8')
    // T-226 (B4): one rewrite only, a UK visitor's Home and Pricing to their pounds twins, and each twin
    // carries exactly the headers of the page that was asked for
    // 3 Dec: and the second, /?h=<key> to Home's prebuilt twin for that Meta ad (app/h/[h], app/gb/h/[h])
    expect(middleware.match(/NextResponse\.rewrite/g)).toHaveLength(2)
    expect(middleware).toContain("PLAN_PRICE_PAGES: Readonly<Record<string, string>> = { '/': '/gb', '/pricing': '/pricing/gb' }")
    const all = await rules()
    const applied = (path: string) => JSON.stringify(all.filter((rule) => matcher(rule.source).test(path)).map((rule) => rule.headers))
    for (const [from, to] of [['/', '/gb'], ['/pricing', '/pricing/gb'], ...HERO_KEYS.flatMap((key) => [['/', `/h/${key}`], ['/', `/gb/h/${key}`]])] as const) expect(applied(to), to).toBe(applied(from))
    expect(middleware).not.toContain('x-middleware-rewrite')
    // T-227: one rewrite in the config, /widget.js to the file it was renamed to; Next matches headers on the path
    // asked, so /widget.js is given its own rule, and it is exactly the rule of the file it serves
    const nextConfig = (await import(join(WEB, 'next.config.js'))).default as { rewrites?: () => Promise<Array<{ source: string; destination: string }>> }
    expect(await nextConfig.rewrites?.()).toEqual([{ source: '/widget.js', destination: '/qolumns-app.js' }])
    expect(applied('/widget.js')).toBe(applied('/qolumns-app.js'))
    // a business's own address is served by its own Worker, which never serves the dashboard or the admin area
    for (const path of NEVER_FRAMED) expect(addressRoute(path).kind, path).toBe('main')
  })
})
