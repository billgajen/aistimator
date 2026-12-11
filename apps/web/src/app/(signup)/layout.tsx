import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { PRODUCT_NAME, planCurrencyForCountry } from '@qolumns/shared'
import { HERO, PHONE_HERO } from '@/lib/marketing/home-copy'
import { Wordmark } from '@/components/brand/Wordmark'
import { PhoneHeroVisual } from '@/components/marketing/home/PhoneHeroVisual'
import { SignupPlaceProvider } from '@/components/auth/SignupPlace'
import { phoneHeroContent } from '@/lib/marketing/phone-hero-content'
import { requestCountry } from '@/lib/signup-country'
import { signupOfferLines } from '@/lib/signup-offer'
import { VISITOR_COUNTRY_HEADER } from '@/lib/visitor-country'

// The request's country is read for every visit, as the account pages' layout does (force-dynamic)
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: `${PRODUCT_NAME} - Auth`,
}

/**
 * T-242: the sign-up page's own frame. The other account pages (log-in, forgot and new password) keep theirs,
 * app/(auth)/layout.tsx, untouched: the same mark, the same Home headline, the same card. Sign-up adds, outside
 * the card, Home's phone picture (PhoneHeroVisual, the same example as Home's first phone screen) under Home's
 * phone line: under the form on a phone and a tablet, so the Business name field and the "Create account" button
 * stay on a 390 × 664 screen (verify-t242), and beside it from 1024 px. The picture's currency follows Home's
 * rule (pounds for a UK visitor, dollars for everyone else). Nothing moves on this page: the card has no fade-in (the
 * account pages' card has one; here it held the largest paint back by about 0.3 s, T-242) and the picture has no
 * entrance (globals.css); its photo loads lazily, being under the fold on a phone.
 *
 * Above the card on a phone the gaps are tighter than the other account pages' (system.md, "The sign-up page").
 */
export default function SignupFrame({ children }: { children: React.ReactNode }) {
  const country = requestCountry({ countryHeader: headers().get(VISITOR_COUNTRY_HEADER), cookieText: headers().get('cookie') })
  const picture = phoneHeroContent(planCurrencyForCountry(country))
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-md lg:max-w-[60rem]">
        <div className="mb-4 text-center sm:mb-8">
          <p>
            <Wordmark height={44} className="mx-auto" />
          </p>
          {/* T-160: the home page's own headline, so signing up always matches it */}
          <p className="mt-2 text-sm font-medium text-text-secondary" data-testid="auth-line">{HERO.headline}</p>
        </div>
        <div className="lg:flex lg:items-center lg:justify-center lg:gap-14">
          <div className="rounded-2xl border border-border bg-background p-6 shadow-warm-md sm:p-8 lg:w-[28rem] lg:shrink-0">
            <SignupPlaceProvider value={{ country, lines: signupOfferLines() }}>{children}</SignupPlaceProvider>
          </div>
          <aside className="signup-picture mx-auto mt-10 w-full max-w-[358px] lg:mx-0 lg:mt-0 lg:shrink-0" data-testid="signup-picture">
            <p className="mb-3 text-center text-sm text-text-secondary">{PHONE_HERO.subline}</p>
            <PhoneHeroVisual content={picture} photoLoading="lazy" />
          </aside>
        </div>
      </div>
    </div>
  )
}
