'use client'

/**
 * T-233: Affonso's pixel (lib/affonso.ts) on our marketing pages and the sign-up page. Rendered where the Meta Pixel
 * is (SiteNav: every marketing page; the sign-up page), never the dashboard, a business's quote link, its website
 * form or a customer's estimate. Off without NEXT_PUBLIC_AFFONSO_ID. Renders nothing; the banner's "Accept" loads it
 * at once.
 */
import { useEffect } from 'react'
import { CONSENT_CHANGED_EVENT } from '@/lib/cookie-consent'
import { AFFONSO_ID, affonsoAllowed, loadAffonso } from '@/lib/affonso'

export function Affonso() {
  useEffect(() => {
    if (!AFFONSO_ID) return
    const id = AFFONSO_ID
    const check = () => {
      if (affonsoAllowed(id)) loadAffonso(id)
    }
    check()
    window.addEventListener(CONSENT_CHANGED_EVENT, check)
    return () => window.removeEventListener(CONSENT_CHANGED_EVENT, check)
  }, [])
  return null
}
