'use client'

/**
 * T-226 (H2): the framework hands this file to EVERY page (its chunk was in every page's first load, about
 * 3.6 KB). So it is only a door: the screen itself (components/errors/GlobalErrorScreen.tsx: the sentence,
 * "Try again", and the fault report) is fetched when an error is actually shown, never before.
 *
 * If that fetch itself fails (the network is what broke), a bare screen with the same sentence and
 * "Try again" stands in, so there is always something to press.
 */
import { lazy, Suspense } from 'react'

type Props = { error: Error & { digest?: string }; reset: () => void }

function Bare({ reset }: Props) {
  return (
    <html lang="en">
      <body>
        <main role="alert">
          <h1>Something went wrong.</h1>
          <button type="button" onClick={() => reset()}>Try again</button>
        </main>
      </body>
    </html>
  )
}

const Screen = lazy(() => import('@/components/errors/GlobalErrorScreen').catch(() => ({ default: Bare })))

export default function GlobalError(props: Props) {
  return (
    <Suspense fallback={<html lang="en"><body /></html>}>
      <Screen {...props} />
    </Suspense>
  )
}
