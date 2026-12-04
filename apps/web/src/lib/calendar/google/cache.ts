/**
 * T-228: what the booking engine (store.ts) asks of Google. Server only.
 *
 * - `cachedGoogleBusy`: the business's Google busy times FROM THE CACHE (one row read, beside the
 *   bookings read). Murph, the estimate-page picker and the dashboard read only this, so none of them
 *   waits on Google.
 * - `liveGoogleClash`: the one live question, asked only when a booking is confirmed or moved: is
 *   anything in Google in the way right now? It FAILS OPEN: Google slow (over 1.5 s), down, or the
 *   token dead, and the answer is "no clash" (the booking runs on Qolumns' own times, as without
 *   Google). A dead token marks the connection "reconnect".
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { GoogleError, listEvents, refreshAccess } from './api'
import { openToken, sealToken } from './crypto'
import { busyFromEvents, cacheToBusy, clashes } from './pure'
import type { Busy } from '../free-times'
import { zonedToUtc } from '../zone'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export const LIVE_CHECK_MS = 1_500

export interface GoogleRow {
  tenant_id: string
  account: string | null
  refresh_token_enc: string
  access_token_enc: string | null
  access_expires_at: string | null
  status: 'ok' | 'reconnect'
  busy_calendar_ids: string[]
  write_calendar_id: string
  calendars_json: unknown
  show_titles: boolean
  busy_json: unknown
  busy_from: string | null
  busy_to: string | null
  refreshed_at: string | null
  connected_at: string
}

export async function loadGoogle(db: Db, tenantId: string): Promise<GoogleRow | null> {
  const { data } = await db.from('calendar_google').select('*').eq('tenant_id', tenantId).maybeSingle()
  return (data as GoogleRow | null) ?? null
}

/** Google refused the token: Google is set aside until the business connects again */
export async function markReconnect(db: Db, tenantId: string): Promise<void> {
  await db.from('calendar_google').update({ status: 'reconnect', access_token_enc: null, access_expires_at: null, busy_json: [] }).eq('tenant_id', tenantId)
  console.warn('[Calendar] Google token refused: the business is asked to reconnect')
}

/** A working access token: the stored one while it lasts, else a new one. Null when the connection is dead (marked). */
export async function accessToken(db: Db, row: GoogleRow, timeoutMs = 5_000): Promise<string | null> {
  if (row.status !== 'ok') return null
  const stored = openToken(row.access_token_enc)
  if (stored && row.access_expires_at && Date.parse(row.access_expires_at) - Date.now() > 60_000) return stored
  const refresh = openToken(row.refresh_token_enc)
  if (!refresh) {
    await markReconnect(db, row.tenant_id)
    return null
  }
  try {
    const answer = await refreshAccess(refresh, timeoutMs)
    const expires = new Date(Date.now() + (answer.expires_in ?? 3600) * 1000).toISOString()
    await db.from('calendar_google').update({ access_token_enc: sealToken(answer.access_token), access_expires_at: expires }).eq('tenant_id', row.tenant_id)
    row.access_token_enc = sealToken(answer.access_token)
    row.access_expires_at = expires
    return answer.access_token
  } catch (error) {
    if (error instanceof GoogleError && error.dead) await markReconnect(db, row.tenant_id)
    throw error
  }
}

/** The business's Google busy times, from the cache. Nothing (and no error) when not connected or not working. */
export async function cachedGoogleBusy(db: Db, tenantId: string): Promise<Busy[]> {
  try {
    const { data } = await db.from('calendar_google').select('status, busy_json').eq('tenant_id', tenantId).maybeSingle()
    const row = data as { status?: string; busy_json?: unknown } | null
    return row?.status === 'ok' ? cacheToBusy(row.busy_json) : []
  } catch {
    return []
  }
}

/**
 * Is anything in the business's Google calendars in the way of this time, right now? Fails open.
 * The question covers a span (from, to) so it can be asked before the exact time is known; `check` answers for the exact time.
 */
export async function liveGoogleClash(db: Db, tenantId: string, timeZone: string, fromMs: number, toMs: number): Promise<{ check: (start: number, end: number) => boolean }> {
  const none = { check: () => false }
  const started = Date.now()
  try {
    const row = await loadGoogle(db, tenantId)
    if (!row || row.status !== 'ok') return none
    const left = () => Math.max(200, LIVE_CHECK_MS - (Date.now() - started))
    const token = await accessToken(db, row, left())
    if (!token) return none
    const lists = await Promise.all(row.busy_calendar_ids.map((id) => listEvents(token, id, fromMs, toMs, left())))
    const spans = busyFromEvents(lists.flat(), (date) => zonedToUtc(date, 0, timeZone), false)
    return { check: (start, end) => clashes(spans, start, end) }
  } catch (error) {
    console.warn('[Calendar] live Google check skipped:', error instanceof GoogleError ? error.message : 'unknown error')
    return none
  }
}
