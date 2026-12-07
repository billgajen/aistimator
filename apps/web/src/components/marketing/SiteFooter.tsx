import Link from 'next/link'
import { AFFILIATE_TERMS_PATH, PARTNERS_SITE_URL, COOKIES_PATH, PRODUCT_NAME, SUPPORT_EMAIL, freeOfferLabel, operatorLine } from '@qolumns/shared'
import { Wordmark } from '@/components/brand/Wordmark'
import { DATA_DELETION, FOOTER, SUPPORT_PAGE } from '@/lib/marketing/site-copy'
import { templateTrades, tradeHref } from '@/lib/marketing/trades'
import { footerTemplateLinks } from '@/lib/marketing/template-links'
import { listPacks } from '@/lib/vertical-packs'
import { StoreBadges } from '@/components/stores/StoreBadges'
import { STORE_ATTRIBUTION } from '@/lib/app-stores'
import { isLive } from '@/lib/marketing/plan-claims'
import { CookieSettingsLink } from './CookieBanner'

/**
 * Marketing site footer, shared across all public pages.
 *
 * T-187 (the owner's review): the wordmark and one short line that says what
 * the product is; four columns of links (Product, Trades, Company, Legal);
 * the support address; and who runs it (the company, its number from
 * NEXT_PUBLIC_COMPANY_NUMBER, where it is registered: the sentence the Terms
 * and the Privacy Policy carry). The message line is no longer repeated here.
 *
 * T-165: on a phone each link is 44 px tall (a tap target); from `sm` up the
 * lists keep their tighter rhythm.
 *
 * T-225: "Who it's for" gained the seven templates that have no page yet, so it
 * is twice as long as the other columns. Its list is two links across wherever
 * there is room for that without moving the other three columns: on a phone it
 * takes the full width (two links across, each still 44 px tall), from `sm` it
 * is one column as before, and from `xl` it is a double-width column with two
 * links across, which leaves the other three as wide as they are at `sm`.
 */
const FOOT_LINK = 'inline-flex min-h-[44px] items-center text-text-secondary transition-colors hover:text-text-primary sm:min-h-[24px]'
const COLUMN_TITLE = 'text-xs font-semibold uppercase tracking-widest text-text-muted'

export function SiteFooter() {
  const L = FOOTER.links
  return (
    <footer className="mt-4" data-testid="site-footer">
      <div className="mx-auto max-w-container px-4 sm:px-6">
        <div className="tape-rule" />
        <div className="grid gap-10 py-12 lg:grid-cols-[minmax(0,20rem)_1fr] lg:gap-16">
          <div>
            <p>
              <Wordmark height={28} />
            </p>
            <p className="mt-2 max-w-xs text-sm text-text-secondary" data-testid="footer-line">
              {FOOTER.line}
            </p>
            <p className="mt-4 text-sm text-text-secondary">
              {FOOTER.support}{' '}
              <a href={`mailto:${SUPPORT_EMAIL}`} className="inline-flex min-h-[44px] items-center font-semibold text-primary underline underline-offset-2 sm:min-h-[24px]" data-testid="footer-support">
                {SUPPORT_EMAIL}
              </a>
            </p>
            {/* T-220: the app, on every page of the site: the two stores' badges, small */}
            {isLive('app') ? <StoreBadges size="small" className="-ml-2.5 mt-3" testId="footer-store-badges" /> : null}
          </div>

          <nav className="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-4 xl:grid-cols-[1fr_2fr_1fr_1fr]" aria-label="Footer" data-testid="footer-columns">
            <div>
              <p className={COLUMN_TITLE}>{FOOTER.columns.product}</p>
              <ul className="mt-3 text-sm sm:space-y-2">
                <li><Link href="/features" className={FOOT_LINK}>{L.features}</Link></li>
                <li><Link href="/pricing" className={FOOT_LINK}>{L.pricing}</Link></li>
                <li><Link href="/demo" className={FOOT_LINK}>{L.demo}</Link></li>
                <li><Link href="/signup" className={FOOT_LINK} data-cta="footer">{freeOfferLabel()}</Link></li>
              </ul>
            </div>
            <div className="col-span-2 sm:col-span-1" data-testid="footer-trades">
              <p className={COLUMN_TITLE}>{FOOTER.columns.trades}</p>
              <ul className="mt-3 grid grid-cols-2 gap-x-6 text-sm sm:grid-cols-1 sm:gap-y-2 xl:grid-cols-2">
                {/* T-195: the trades with a page, in the template order (lib/vertical-packs) */}
                {templateTrades(listPacks().map((p) => p.id)).map((trade) => (
                  <li key={trade.slug}><Link href={tradeHref(trade)} className={FOOT_LINK}>{trade.label}</Link></li>
                ))}
                {/* T-225: then the templates with no page of their own yet: sign-up, with that template picked */}
                {footerTemplateLinks().map((link) => (
                  <li key={link.packId}><Link href={link.href} prefetch={false} className={FOOT_LINK} data-testid="footer-template-link">{link.label}</Link></li>
                ))}
                <li><Link href="/trades#other" className={FOOT_LINK}>{L.allTrades}</Link></li>
              </ul>
            </div>
            <div>
              <p className={COLUMN_TITLE}>{FOOTER.columns.company}</p>
              <ul className="mt-3 text-sm sm:space-y-2">
                <li><Link href="/login" className={FOOT_LINK}>{L.logIn}</Link></li>
                <li><Link href={SUPPORT_PAGE.href} className={FOOT_LINK}>{SUPPORT_PAGE.label}</Link></li>
                <li><a href={`mailto:${SUPPORT_EMAIL}`} className={FOOT_LINK}>{L.contact}</a></li>
              </ul>
            </div>
            <div>
              <p className={COLUMN_TITLE}>{FOOTER.columns.legal}</p>
              <ul className="mt-3 text-sm sm:space-y-2">
                <li><Link href="/terms" className={FOOT_LINK}>{L.terms}</Link></li>
                <li><Link href={AFFILIATE_TERMS_PATH} className={FOOT_LINK}>{L.affiliateTerms}</Link></li>
                {/* T-238: the partner programme's own site */}
                <li><a href={PARTNERS_SITE_URL} className={FOOT_LINK} data-testid="footer-partners">{L.partners}</a></li>
                <li><Link href="/privacy" className={FOOT_LINK}>{L.privacy}</Link></li>
                <li><Link href={COOKIES_PATH} className={FOOT_LINK}>{L.cookies}</Link></li>
                <li><Link href={DATA_DELETION.href} className={FOOT_LINK}>{DATA_DELETION.label}</Link></li>
                {/* T-226: only for a visitor who was asked (the UK, the EU/EEA, Switzerland): change the cookie choice */}
                <li><CookieSettingsLink className={FOOT_LINK} /></li>
              </ul>
            </div>
          </nav>
        </div>
        <p className="border-t border-border py-6 text-xs text-text-muted" data-testid="footer-company">
          © {new Date().getFullYear()} {PRODUCT_NAME}. {operatorLine(process.env.NEXT_PUBLIC_COMPANY_NUMBER)}
          {isLive('app') ? (
            // T-220: the lines Apple and Google ask for wherever their badges appear
            <span className="mt-2 block" data-testid="store-attribution">{STORE_ATTRIBUTION.join(' ')}</span>
          ) : null}
        </p>
      </div>
    </footer>
  )
}
