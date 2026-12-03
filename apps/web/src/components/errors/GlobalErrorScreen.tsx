'use client'

/**
 * T-226 (H2): the screen itself, fetched only when it is shown (app/global-error.tsx lazy-loads it, so it is
 * no longer in every page's first load).
 *
 * T-225 (E3): the last screen of all. It stands in for the whole page when the root layout itself
 * fails, so it brings its own <html> and <body>, and its own few styles (the site's stylesheet may
 * not have arrived): paper, ink and juniper, by their values.
 *
 * It says one plain sentence and offers "Try again". It never shows the error's own text.
 *
 * It imports nothing of ours. The sender of the fault (packages/shared/src/error-report.ts) is fetched only
 * at the moment a fault is shown, and only when NEXT_PUBLIC_SENTRY_DSN is set. What is sent: the
 * error's name, its scrubbed message and stack, and the page's path with no query.
 */
import { useEffect } from 'react'

export default function GlobalErrorScreen({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN
    if (!dsn) return
    void import('@qolumns/shared/src/error-report')
      .then(({ reportError, scrubPath }) =>
        reportError(dsn, error, {
          where: `page ${scrubPath(window.location.pathname)}`,
          release: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
          environment: process.env.NEXT_PUBLIC_VERCEL_ENV,
          tags: { boundary: 'root', from: error.digest ? 'server' : 'browser' },
        })
      )
      .catch(() => undefined)
  }, [error])

  return (
    <html lang="en">
      <body style={{ margin: 0, background: '#FAF9F6', color: '#1B2823', fontFamily: 'system-ui, sans-serif' }}>
        <main role="alert" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>
          <h1 style={{ margin: 0, fontSize: 24, lineHeight: 1.25, fontWeight: 700 }}>Something went wrong.</h1>
          <p style={{ margin: '8px 0 24px', fontSize: 16, lineHeight: 1.5, color: '#4F5D57' }}>The page could not be shown. Try again.</p>
          <button
            type="button"
            onClick={() => reset()}
            style={{ minHeight: 44, padding: '10px 20px', border: 0, borderRadius: 8, background: '#205E56', color: '#FFFFFF', fontSize: 16, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  )
}
