/**
 * T-228: every five minutes (the worker's timer, wrangler.toml), the web app refreshes each business's
 * Google busy times, writes bookings Google does not have yet, and flags events deleted or moved in
 * Google (apps/web/src/lib/calendar/google/sync.ts). The worker only asks, with the secret the two
 * already share. Never throws; counts only in the log.
 */
export interface CalendarRefreshEnv {
  APP_URL?: string
  CLOUDFLARE_WORKER_TOKEN?: string
}

export async function refreshGoogleCalendars(env: CalendarRefreshEnv, fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; status: number; businesses?: number }> {
  const base = (env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '')
  try {
    const response = await fetchImpl(`${base}/api/internal/calendar/google-refresh`, {
      method: 'POST',
      headers: { ...(env.CLOUDFLARE_WORKER_TOKEN && { Authorization: `Bearer ${env.CLOUDFLARE_WORKER_TOKEN}` }) },
      signal: AbortSignal.timeout(65_000),
    })
    if (!response.ok) return { ok: false, status: response.status }
    const answer = (await response.json().catch(() => ({}))) as { businesses?: number }
    return { ok: true, status: response.status, businesses: answer.businesses ?? 0 }
  } catch {
    return { ok: false, status: 0 }
  }
}
