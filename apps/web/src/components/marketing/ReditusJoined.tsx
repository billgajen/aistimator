'use client'

/**
 * T-232: in the dashboard, the one Reditus conversion after a sign-up from a partner's link
 * (lib/reditus-joined.ts). Renders nothing. For everyone else it reads one cookie and stops: no request, no script.
 */
import { useEffect } from 'react'
import { AFFILIATE_PROGRAM } from '@qolumns/shared'
import { JOINED_COOKIE, joinedPending } from '@/lib/reditus-joined'
import { REDITUS_ID, REDITUS_SCRIPT, reditusAllowed } from './Reditus'

export function ReditusJoined() {
  useEffect(() => {
    if (!REDITUS_ID || !joinedPending(document.cookie)) return
    document.cookie = `${JOINED_COOKIE}=; Path=/; Max-Age=0`
    if (!reditusAllowed()) return
    const id = REDITUS_ID
    fetch('/api/tenant/joined')
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { uid?: string; email?: string | null } | null) => {
        if (!json?.uid) return
        const w = window as Window & { gr?: Window['gr'] }
        if (!w.gr) {
          const gr = ((...args: unknown[]) => {
            ;(gr.q = gr.q ?? []).push(args)
          }) as NonNullable<Window['gr']>
          gr.ce = AFFILIATE_PROGRAM.cookieDays
          w.gr = gr
        }
        w.gr('initCustomer', id)
        w.gr('track', 'conversion', { ...(json.email && { email: json.email }), uid: json.uid })
        const tag = document.createElement('script')
        tag.async = true
        tag.src = REDITUS_SCRIPT
        document.head.appendChild(tag)
      })
      .catch(() => undefined)
  }, [])
  return null
}
