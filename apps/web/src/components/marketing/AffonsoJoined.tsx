'use client'

/**
 * T-233: in the dashboard, the one Affonso sign-up after a sign-up from a partner's link (lib/affonso.ts). Renders
 * nothing. For everyone else it reads one cookie and stops: no request, no script.
 */
import { useEffect } from 'react'
import { AFFONSO_ID, JOINED_COOKIE, affonsoAllowed, affonsoSignup, joinedPending, loadAffonso } from '@/lib/affonso'

export function AffonsoJoined() {
  useEffect(() => {
    if (!AFFONSO_ID || !joinedPending(document.cookie)) return
    document.cookie = `${JOINED_COOKIE}=; Path=/; Max-Age=0`
    if (!affonsoAllowed()) return
    const id = AFFONSO_ID
    fetch('/api/tenant/joined')
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { uid?: string; email?: string | null; name?: string | null } | null) => {
        if (!json?.uid) return
        const who = { uid: json.uid, email: json.email ?? null, name: json.name ?? null }
        loadAffonso(id, () => affonsoSignup(who))
      })
      .catch(() => undefined)
  }, [])
  return null
}
