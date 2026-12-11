'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'
import { MetaPixel } from '@/components/marketing/MetaPixel'
import { Affonso } from '@/components/marketing/Affonso'
import { PageViews, trackSiteEvent } from '@/components/marketing/PageViews'
import { Clarity } from '@/components/marketing/Clarity'
import { SignupSignals } from '@/components/marketing/SignupSignals'
import { PartnerClick } from '@/components/marketing/PartnerClick'
import { useTurnstile } from '@/components/embed/useTurnstile'
import { AUTH_INPUT, AUTH_LABEL, AUTH_LINK, AuthError, Honeypot, postAuth } from '@/components/auth/auth-form'
import { readFirstVisit, rememberFirstVisit } from '@/lib/signup-source'
import { templateInQuery } from '@/lib/signup-template'
import { signupMarketingConsent } from '@/lib/cookie-consent'
import { useSignupOfferLine } from '@/components/auth/SignupPlace'
import { SIGNUP_NEXT_STEP, firstFieldFocus } from '@/lib/signup-focus'

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY

/** T-237: the browser's time zone, the server's last guess at the country (no other place is sent) */
function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

export default function SignupPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [businessName, setBusinessName] = useState('')
  const [honeypot, setHoneypot] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  // T-173: the human check, invisible unless Cloudflare asks for a tap
  const { containerRef: turnstileRef, getToken: getTurnstileToken } = useTurnstile(TURNSTILE_SITE_KEY)
  // T-242: the offer over the fields, for the visitor's country (decided as the sign-up route decides it)
  const offerLine = useSignupOfferLine()
  // T-242: signup_form_focus, the first time one of the three fields gets the focus on this page load
  const onFirstFocus = useRef(firstFieldFocus(() => trackSiteEvent('signup_form_focus', {}))).current

  // T-189: someone who opens this page first (an advert's link) has their first visit noted here
  useEffect(() => {
    rememberFirstVisit()
  }, [])

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)

    try {
      // T-150: the plan picked on the pricing page (/signup?plan=…) rides along
      // in the user's metadata; the tenant (created on verification) keeps it
      // for the billing page to pre-select. Never starts checkout.
      const plan = new URLSearchParams(window.location.search).get('plan')
      // T-225: a template picked on the site (/signup?template=…) rides the same way; setup starts with it ticked
      const template = templateInQuery(window.location.search)

      // T-173: sign-up goes through our server (rate limit, human check, and
      // the confirmation email sent by us). The business is created when the
      // address is confirmed, by the database trigger, as before.
      const turnstileToken = await getTurnstileToken()
      const result = await postAuth('/api/auth/signup', {
        email,
        password,
        businessName,
        // T-237: the form asks no country or currency: the server decides them, with this time zone as its last guess
        timeZone: browserTimeZone(),
        // T-226 (G): the cookie choice of a UK/EU visitor (none for anyone else); kept on the business
        marketingConsent: signupMarketingConsent(),
        ...(plan && { plan }),
        ...(template && { template }),
        // T-189: how they found us, from this tab's first visit (no cookie)
        source: readFirstVisit() ?? undefined,
        turnstileToken: turnstileToken || undefined,
        website: honeypot || undefined,
      })
      if (!result.ok) {
        // what was typed stays in the form
        setError(result.message)
        return
      }

      // T-239: no CompleteRegistration here: the answer is the same for an address that already has an account.
      // It is sent once a NEW account's email is confirmed (lib/meta-registration.ts, lib/meta-registered.ts).

      // Show success message - user needs to verify email
      setSuccess(true)
    } catch {
      setError('Something went wrong. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  // Show success message after signup
  if (success) {
    return (
      <div className="text-center" data-testid="signup-sent" data-clarity-mask="true">
        <div className="mb-4 flex justify-center">
          <svg className="h-16 w-16 text-secondary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
          </svg>
        </div>
        <h1 className="mb-2 font-display text-xl font-bold text-text-primary">Check your email</h1>
        <p className="mb-6 text-text-secondary">
          We sent a link to <span className="font-medium">{email}</span>.
          Open it to confirm your address and finish creating your account.
        </p>
        <Link href="/login" className={`${AUTH_LINK} text-sm`}>
          Back to login
        </Link>
      </div>
    )
  }

  return (
    <>
      <MetaPixel />
      <Affonso />
      {/* T-223: page views, without a cookie. On this page only: log-in and the password pages share the layout, not this. */}
      <PageViews />
      {/* T-236: session recordings, every field masked (the form below); StartSignup as the page opens */}
      <Clarity />
      <SignupSignals onSignupPage />
      {/* T-238: a partner's outreach link (?p=) that opens on this page */}
      <PartnerClick />
      <h1 className="mb-6 text-center font-display text-xl font-bold text-text-primary">Create your account</h1>
      {offerLine && (
        <p className="-mt-3 mb-4 text-center text-sm font-medium text-text-secondary" data-testid="signup-offer">
          {/* one line on a 390 px phone; on a narrower one it breaks between the three parts, never inside one */}
          {offerLine.split(' · ').map((part, i) => (
            <span key={part}>{i > 0 ? ' · ' : ''}<span className="whitespace-nowrap">{part}</span></span>
          ))}
        </p>
      )}

      <form onSubmit={handleSignup} onFocus={(e) => onFirstFocus(e.target)} className="space-y-4" data-clarity-mask="true">
        <AuthError message={error} />

        <div>
          <label htmlFor="businessName" className={AUTH_LABEL}>
            Business name
          </label>
          <input
            id="businessName"
            type="text"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            required
            maxLength={120}
            className={AUTH_INPUT}
            placeholder="Acme Services"
          />
        </div>

        <div>
          <label htmlFor="email" className={AUTH_LABEL}>
            Email
          </label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className={AUTH_INPUT}
            placeholder="you@example.com"
          />
        </div>

        <div>
          <label htmlFor="password" className={AUTH_LABEL}>
            Password
          </label>
          <input
            id="password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
            className={AUTH_INPUT}
            placeholder="••••••••"
          />
          <p className="mt-1 text-xs text-text-muted">Minimum 8 characters</p>
        </div>

        <Honeypot value={honeypot} onChange={setHoneypot} />
        {/* The human check mounts here only if Cloudflare asks for a tap */}
        <div ref={turnstileRef} className="flex justify-center empty:hidden" />

        <Button type="submit" loading={loading} className="w-full">
          {loading ? 'Creating account...' : 'Create account'}
        </Button>
      </form>
      {/* T-242: what comes next; outside the form, which Clarity masks: these words are the same for everyone */}
      <p className="mt-3 text-balance text-center text-sm text-text-secondary" data-testid="signup-next">{SIGNUP_NEXT_STEP}</p>

      <p className="mt-6 text-center text-sm text-text-secondary">
        Already have an account?{' '}
        <Link href="/login" className={AUTH_LINK} data-testid="login-link">
          Log in
        </Link>
      </p>
    </>
  )
}
