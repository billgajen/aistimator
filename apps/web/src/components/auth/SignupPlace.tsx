'use client'

/**
 * T-242: what the sign-up page knows about where the visitor is, handed from its server layout to the form.
 *
 * The country is decided as the sign-up route decides it (T-237, lib/signup-country.ts `signupPlace`): the request's
 * country (Vercel's header), else the `q_cc` cookie, which the layout reads on the server; else the browser's time
 * zone, which only the browser knows, read here once the page is up; else the United States. The layout sends the
 * finished offer line for each market, so this file brings in no plan data.
 */
import { createContext, useContext, useEffect, useState } from 'react'
import { regionForTimeZone } from '@qolumns/shared/src/regions'

export interface SignupPlaceValue {
  /** The country the server saw (header, then cookie), or null when it saw none */
  country: string | null
  /** The offer line for a business made now in each market (lib/signup-offer.ts) */
  lines: Record<'GB' | 'US', string>
}

const SignupPlaceContext = createContext<SignupPlaceValue | null>(null)

export function SignupPlaceProvider({ value, children }: { value: SignupPlaceValue; children: React.ReactNode }) {
  return <SignupPlaceContext.Provider value={value}>{children}</SignupPlaceContext.Provider>
}

/** The market from the browser's time zone (GB or US), or null when the zone says neither */
function zoneMarket(): 'GB' | 'US' | null {
  try {
    return regionForTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
  } catch {
    return null
  }
}

/** The offer line for this visitor, or null outside the sign-up layout (nothing is drawn then) */
export function useSignupOfferLine(): string | null {
  const place = useContext(SignupPlaceContext)
  const fromServer = place?.country ? (place.country.toUpperCase() === 'GB' ? 'GB' : 'US') : null
  // the first render is the server's (no country seen: the United States), then the time zone once in the browser
  const [market, setMarket] = useState<'GB' | 'US'>(fromServer ?? 'US')
  useEffect(() => {
    if (!fromServer) setMarket(zoneMarket() ?? 'US')
  }, [fromServer])
  return place ? place.lines[fromServer ?? market] : null
}
