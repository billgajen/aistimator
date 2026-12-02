'use client'

/**
 * T-225 (E3): a dashboard page that fails while it is drawn. The menu stays where it is (this sits
 * inside the dashboard's shell); in the page's place: one plain sentence and "Try again". The
 * error's own text is never shown.
 *
 * The sender of the fault (packages/shared/src/error-report.ts) is fetched only at the moment a
 * fault is shown, and only when NEXT_PUBLIC_SENTRY_DSN is set, so no dashboard page is any larger
 * for it. What is sent: the error's name, its scrubbed message and stack, and the page's path
 * with no query (one of our own ids in it, such as a quote's, is kept; anything else is not).
 */
import { useEffect } from 'react'
import { Button } from '@/components/ui/Button'

export default function DashboardPageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN
    if (!dsn) return
    void import('@qolumns/shared/src/error-report')
      .then(({ reportError, scrubPath }) =>
        reportError(dsn, error, {
          where: `page ${scrubPath(window.location.pathname)}`,
          release: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
          environment: process.env.NEXT_PUBLIC_VERCEL_ENV,
          tags: { boundary: 'dashboard', from: error.digest ? 'server' : 'browser' },
        })
      )
      .catch(() => undefined)
  }, [error])

  return (
    <div role="alert" className="rounded-2xl border border-border bg-white px-6 py-12 text-center shadow-warm">
      <h1 className="font-display text-2xl font-bold text-text-primary">Something went wrong on this page.</h1>
      <p className="mx-auto mt-2 max-w-md text-base text-text-secondary">Try again. If it keeps happening, tell us through Help in the menu.</p>
      <div className="mt-6">
        <Button type="button" onClick={() => reset()}>
          Try again
        </Button>
      </div>
    </div>
  )
}
