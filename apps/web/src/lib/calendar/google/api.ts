/**
 * T-228: the calls to Google, and nothing else. Server only. Never logs a token or an event's text.
 *
 * Always Google in production. Outside a production build a local stand-in can be named
 * (GOOGLE_STAND_IN_URL), so verify-t228 can run the whole flow without Google.
 */
import { GOOGLE_SCOPES, type GoogleEvent } from './pure'

export class GoogleError extends Error {
  constructor(
    /** HTTP status; 0 when Google could not be reached in time */
    readonly status: number,
    /** Google's error code (invalid_grant: the token is dead) */
    readonly code: string | null
  ) {
    super(`google ${status}${code ? ` ${code}` : ''}`)
    this.name = 'GoogleError'
  }
  /** The token is no longer any good: the business has to connect again */
  get dead(): boolean {
    return this.code === 'invalid_grant' || this.status === 401
  }
}

function standIn(): string | null {
  const url = process.env.NODE_ENV !== 'production' ? process.env.GOOGLE_STAND_IN_URL : undefined
  return url ? url.replace(/\/+$/, '') : null
}

const hosts = () => {
  const local = standIn()
  return {
    auth: local ? `${local}/oauth/auth` : 'https://accounts.google.com/o/oauth2/v2/auth',
    token: local ? `${local}/oauth/token` : 'https://oauth2.googleapis.com/token',
    revoke: local ? `${local}/oauth/revoke` : 'https://oauth2.googleapis.com/revoke',
    api: local ? `${local}/calendar/v3` : 'https://www.googleapis.com/calendar/v3',
  }
}

export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET)
}

export function redirectUri(): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '')}/api/calendar/google/callback`
}

export function consentUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_OAUTH_CLIENT_ID ?? '',
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    // a refresh token every time, even for an account that connected before
    prompt: 'consent',
    state,
  })
  return `${hosts().auth}?${params.toString()}`
}

async function call(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  try {
    return await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) })
  } catch {
    throw new GoogleError(0, null)
  }
}

async function fail(res: Response): Promise<never> {
  const body = (await res.json().catch(() => null)) as { error?: string | { status?: string } } | null
  const code = typeof body?.error === 'string' ? body.error : (body?.error?.status ?? null)
  throw new GoogleError(res.status, code)
}

interface TokenAnswer {
  access_token: string
  expires_in?: number
  refresh_token?: string
}

async function token(form: Record<string, string>, timeoutMs: number): Promise<TokenAnswer> {
  const res = await call(
    hosts().token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: process.env.GOOGLE_OAUTH_CLIENT_ID ?? '', client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? '', ...form }).toString(),
    },
    timeoutMs
  )
  if (!res.ok) return fail(res)
  const json = (await res.json().catch(() => null)) as TokenAnswer | null
  if (!json?.access_token) throw new GoogleError(502, null)
  return json
}

export const exchangeCode = (code: string) => token({ code, grant_type: 'authorization_code', redirect_uri: redirectUri() }, 10_000)
export const refreshAccess = (refreshToken: string, timeoutMs = 5_000) => token({ refresh_token: refreshToken, grant_type: 'refresh_token' }, timeoutMs)

/** Revoke a token at Google. Never throws: disconnecting goes on whatever Google says. */
export async function revoke(tokenValue: string): Promise<boolean> {
  try {
    const res = await call(hosts().revoke, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: tokenValue }).toString() }, 5_000)
    return res.ok
  } catch {
    return false
  }
}

async function api<T>(accessToken: string, path: string, init: RequestInit = {}, timeoutMs = 8_000): Promise<T | null> {
  const res = await call(`${hosts().api}${path}`, { ...init, headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } }, timeoutMs)
  if (res.status === 404 || res.status === 410) return null
  if (!res.ok) return fail(res)
  if (res.status === 204) return {} as T
  return (await res.json().catch(() => ({}))) as T
}

const cal = (id: string) => `/calendars/${encodeURIComponent(id)}`

export async function listCalendars(accessToken: string): Promise<unknown[]> {
  const json = await api<{ items?: unknown[] }>(accessToken, '/users/me/calendarList?maxResults=250&minAccessRole=freeBusyReader')
  return json?.items ?? []
}

/** Events between two instants, recurring ones expanded. A missing calendar is no events. */
export async function listEvents(accessToken: string, calendarId: string, fromMs: number, toMs: number, timeoutMs = 8_000): Promise<GoogleEvent[]> {
  const out: GoogleEvent[] = []
  let page: string | undefined
  for (let i = 0; i < 5; i++) {
    const params = new URLSearchParams({
      timeMin: new Date(fromMs).toISOString(),
      timeMax: new Date(toMs).toISOString(),
      singleEvents: 'true',
      maxResults: '2500',
      fields: 'nextPageToken,items(id,status,summary,transparency,start,end,extendedProperties)',
      ...(page && { pageToken: page }),
    })
    const json = await api<{ items?: GoogleEvent[]; nextPageToken?: string }>(accessToken, `${cal(calendarId)}/events?${params.toString()}`, {}, timeoutMs)
    if (!json) return out
    out.push(...(json.items ?? []))
    page = json.nextPageToken
    if (!page) break
  }
  return out
}

export const getEvent = (accessToken: string, calendarId: string, eventId: string) => api<GoogleEvent>(accessToken, `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`)
export const insertEvent = (accessToken: string, calendarId: string, event: object) => api<GoogleEvent>(accessToken, `${cal(calendarId)}/events`, { method: 'POST', body: JSON.stringify(event) })
/** null: the event is gone in Google */
export const patchEvent = (accessToken: string, calendarId: string, eventId: string, event: object) => api<GoogleEvent>(accessToken, `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`, { method: 'PATCH', body: JSON.stringify(event) })
export const deleteEvent = (accessToken: string, calendarId: string, eventId: string) => api<object>(accessToken, `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' })
