import type { Metadata } from 'next'
import Link from 'next/link'
import { SiteNav } from '@/components/marketing/SiteNav'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { GuideList } from '@/components/guide/GuideList'
import { GUIDE_COPY } from '@/lib/guides'
import { COOKIES_PATH, DATA_DELETION_PATH, OPERATOR, PRODUCT_NAME, SUPPORT_EMAIL, SUPPORT_PATH, US_MAILING_ADDRESS } from '@qolumns/shared'
import { pageMetadata } from '@/lib/marketing/site-pages'

/**
 * T-205: how to get help, on a page of its own.
 *
 * Apple asks every app for a "Support URL": a page a person can open without
 * signing in, that says how to reach us. This is it, and the website's footer
 * and the app's Account screen link to it too. It promises nothing the Help
 * guide, the Privacy Policy and the Terms do not already say: it points to
 * them.
 */
// T-223: the title, description, canonical address and social tags come from the one list of pages
export const metadata: Metadata = pageMetadata(SUPPORT_PATH)

const LINK = 'font-semibold text-primary underline underline-offset-2 hover:text-primary-hover'

export default function SupportPage() {
  return (
    <main className="min-h-screen bg-background">
      <SiteNav />
      <section className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="font-display text-4xl font-extrabold tracking-tight text-text-primary">Support</h1>
        <p className="mt-3 leading-relaxed text-text-secondary">
          Help with {PRODUCT_NAME}, on the web and in the phone app.
        </p>
        <div className="tape-rule mt-8" />

        <div className="mt-10 space-y-8">
          <section data-testid="support-email">
            <h2 className="font-display text-lg font-bold text-text-primary">Email us</h2>
            <p className="mt-2 leading-relaxed text-text-secondary">
              Write to{' '}
              <a href={`mailto:${SUPPORT_EMAIL}`} className={LINK}>
                {SUPPORT_EMAIL}
              </a>
              . Say what you were doing and what you saw. If it is about one estimate, tell us which customer it was for. A person reads
              every message.
            </p>
          </section>

          <section data-testid="support-ask">
            <h2 className="font-display text-lg font-bold text-text-primary">Ask in your dashboard</h2>
            <p className="mt-2 leading-relaxed text-text-secondary">
              Sign in on the web and press &quot;Help&quot; in the menu. &quot;Ask {PRODUCT_NAME}&quot; answers questions about using{' '}
              {PRODUCT_NAME} from the Help guide, and the same panel lets you report a problem or ask for a feature.
            </p>
            <p className="mt-3">
              <Link href="/app" className={LINK} data-testid="support-help-link">
                Open Help in your dashboard
              </Link>
            </p>
          </section>

          {/* T-207: the six guide videos, the same list and the same player as the dashboard's */}
          <section data-testid="support-guides">
            <h2 className="font-display text-lg font-bold text-text-primary">{GUIDE_COPY.videoGuides}</h2>
            <p className="mt-2 leading-relaxed text-text-secondary">{GUIDE_COPY.videoGuidesLine}</p>
            <div className="mt-3 border-b border-border">
              <GuideList />
            </div>
          </section>

          <section data-testid="support-app">
            <h2 className="font-display text-lg font-bold text-text-primary">The phone app</h2>
            <p className="mt-2 leading-relaxed text-text-secondary">
              In the app, open &quot;Account&quot;. &quot;Help&quot; writes to us, and &quot;Support page&quot; opens this page. You sign in to the
              app with the same email and password as on the web.
            </p>
          </section>

          {/* T-226 (Meta ads addendum): the site has no contact page of its own, so the addresses are here */}
          <section data-testid="support-contact" id="contact">
            <h2 className="font-display text-lg font-bold text-text-primary">Contact us</h2>
            <dl className="mt-2 space-y-3 leading-relaxed text-text-secondary">
              <div>
                <dt className="font-semibold text-text-primary">Email</dt>
                <dd>
                  <a href={`mailto:${SUPPORT_EMAIL}`} className={LINK}>
                    {SUPPORT_EMAIL}
                  </a>
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-text-primary">Registered office</dt>
                <dd data-testid="support-registered-office">
                  {OPERATOR.name}, {OPERATOR.registeredOffice}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-text-primary">Mailing address in the United States</dt>
                <dd data-testid="support-us-address">
                  {OPERATOR.name}, {US_MAILING_ADDRESS}
                </dd>
              </div>
            </dl>
          </section>

          <section data-testid="support-links">
            <h2 className="font-display text-lg font-bold text-text-primary">Policies and your account</h2>
            <ul className="mt-2 space-y-2 leading-relaxed text-text-secondary">
              <li>
                <Link href="/privacy" className={LINK}>
                  Privacy Policy
                </Link>
                : what we collect and why.
              </li>
              <li>
                <Link href="/terms" className={LINK}>
                  Terms of Service
                </Link>
                : the agreement for using {PRODUCT_NAME}.
              </li>
              <li>
                <Link href={COOKIES_PATH} className={LINK}>
                  Cookies
                </Link>
                : the cookies we use, and how to change your choice.
              </li>
              <li>
                <Link href={DATA_DELETION_PATH} className={LINK}>
                  Delete your account
                </Link>
                : how to close an account or have your data deleted.
              </li>
            </ul>
          </section>
        </div>
      </section>
      <SiteFooter />
    </main>
  )
}
