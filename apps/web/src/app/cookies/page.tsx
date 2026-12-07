import type { Metadata } from 'next'
import Link from 'next/link'
import { SiteNav } from '@/components/marketing/SiteNav'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { CookieSettingsLink } from '@/components/marketing/CookieBanner'
import { COOKIES_PATH, PRODUCT_NAME, SUPPORT_EMAIL } from '@qolumns/shared'
import { AD_OPT_OUTS, COOKIE_ITEMS } from '@/lib/legal/cookies'
import { pageMetadata } from '@/lib/marketing/site-pages'

/**
 * T-226 (the owner's Meta ads addendum): every cookie and browser-storage item the site uses, what it does,
 * how long it lasts and whether we ask first, then how to change your choice. A static page like the Privacy
 * Policy; the list is lib/legal/cookies.ts. On a phone each item is a small block of labelled lines, not a
 * wide table, so nothing scrolls sideways.
 */
// T-223: the title, description, canonical address and social tags come from the one list of pages
export const metadata: Metadata = pageMetadata(COOKIES_PATH)

const LINK = 'font-semibold text-primary underline underline-offset-2 hover:text-primary-hover'

export default function CookiesPage() {
  return (
    <main className="min-h-screen bg-background">
      <SiteNav />
      <section className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="font-display text-4xl font-extrabold tracking-tight text-text-primary">Cookies</h1>
        <p className="mt-3 text-sm text-text-muted">Last updated: 7 December 2026</p>
        <p className="mt-3 leading-relaxed text-text-secondary">
          These are the cookies and the browser storage {PRODUCT_NAME} uses, on our own site and in the dashboard. Most are needed for
          the site to work. Meta’s advertising cookies, and our partner programme’s cookies for visitors from a partner’s link, are the only ones we use for marketing. The{' '}
          <Link href="/privacy#advertising" className={LINK}>
            Privacy Policy
          </Link>{' '}
          says what Meta receives.
        </p>
        <div className="tape-rule mt-8" />

        <section className="mt-10" data-testid="cookie-list">
          <h2 className="font-display text-lg font-bold text-text-primary">What we use</h2>
          <ul className="mt-4 space-y-4">
            {COOKIE_ITEMS.map((item) => (
              <li key={item.name} className="rounded-xl border border-border bg-white p-5" data-testid="cookie-item">
                <p className="break-words font-semibold text-text-primary">{item.name}</p>
                <dl className="mt-3 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[9rem_1fr]">
                  <dt className="text-text-muted">Kind</dt>
                  <dd className="text-text-secondary">{item.kind}</dd>
                  <dt className="text-text-muted">Set by</dt>
                  <dd className="text-text-secondary">{item.setBy}</dd>
                  <dt className="text-text-muted">Where</dt>
                  <dd className="text-text-secondary">{item.where}</dd>
                  <dt className="text-text-muted">What it does</dt>
                  <dd className="text-text-secondary">{item.purpose}</dd>
                  <dt className="text-text-muted">How long</dt>
                  <dd className="text-text-secondary">{item.lasts}</dd>
                  <dt className="text-text-muted">Do we ask first</dt>
                  <dd className="text-text-secondary">{item.consent}</dd>
                </dl>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-10" data-testid="cookie-choice">
          <h2 className="font-display text-lg font-bold text-text-primary">How to change your choice</h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed text-text-secondary">
            {AD_OPT_OUTS.map((way) => (
              <li key={way.key} data-testid={`opt-out-${way.key}`}>
                <span className="font-semibold text-text-primary">{way.label}.</span> {way.text}
                {way.links
                  ? way.links.map((link) => (
                      <span key={link.href}>
                        {' '}
                        <a href={link.href} className={LINK} target="_blank" rel="noopener noreferrer">
                          {link.label}
                        </a>
                      </span>
                    ))
                  : null}
              </li>
            ))}
          </ul>
          {/* T-226: the same "Cookie settings" as the footer's: shown only to a visitor who was asked */}
          <p className="mt-4">
            <CookieSettingsLink className={`${LINK} inline-flex min-h-[44px] items-center`} />
          </p>
          <p className="mt-4 leading-relaxed text-text-secondary">
            Questions about cookies: email{' '}
            <a href={`mailto:${SUPPORT_EMAIL}`} className={LINK}>
              {SUPPORT_EMAIL}
            </a>
            .
          </p>
        </section>
      </section>
      <SiteFooter />
    </main>
  )
}
