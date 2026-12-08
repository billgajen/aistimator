'use client'

/**
 * T-236: Microsoft Clarity (lib/clarity.ts) on our marketing pages and the sign-up page. Rendered where the
 * Meta Pixel is (SiteNav: every marketing page; the sign-up page), never the dashboard, the admin pages, a
 * business's quote link, its website form or a customer's estimate. Off without NEXT_PUBLIC_CLARITY_PROJECT_ID.
 * Renders nothing. The banner's "Accept" loads it (at the next idle moment); "Reject" stops it.
 */
import { useEffect } from 'react'
import { CONSENT_CHANGED_EVENT } from '@/lib/cookie-consent'
import { CLARITY_ID, clarityAllowed, loadClarity, stopClarity, whenIdle } from '@/lib/clarity'

export function Clarity() {
  useEffect(() => {
    if (!CLARITY_ID) return
    const id = CLARITY_ID
    let cancel: (() => void) | null = null
    const check = () => {
      if (clarityAllowed(id, navigator.globalPrivacyControl)) {
        cancel ??= whenIdle(() => loadClarity(id))
      } else {
        cancel?.()
        cancel = null
        stopClarity()
      }
    }
    check()
    window.addEventListener(CONSENT_CHANGED_EVENT, check)
    return () => {
      window.removeEventListener(CONSENT_CHANGED_EVENT, check)
      cancel?.()
    }
  }, [])
  return null
}
