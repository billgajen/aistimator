/**
 * T-214: reading a call's signed session (or its referee ticket) in a public route.
 *
 * A customer's session is the key by itself. The owner's own test session also needs the owner's
 * sign-in: it is read as a customer's first, and only when that fails is the signed-in user asked
 * for. Server only.
 */
import { currentTenant } from '@/lib/current-tenant'
import { readTicket, type RefereeTicket } from './referee-ticket'
import { readSession, type CallSession } from './session'

async function signedInUser(): Promise<string | null> {
  const auth = await currentTenant()
  if (!auth.ok) return null
  const { data } = await auth.supabase.auth.getUser()
  return data.user?.id ?? null
}

export async function sessionOf(signed: unknown, secret: string, nowSeconds: number): Promise<CallSession | null> {
  const customers = readSession(signed, secret, { adminId: '', nowSeconds })
  if (customers) return customers
  const userId = await signedInUser()
  const owners = userId ? readSession(signed, secret, { adminId: userId, nowSeconds }) : null
  // the platform's own test sessions are for its own routes, never these
  return owners && owners.kind === 'owner_test' ? owners : null
}

export async function ticketOf(signed: unknown, secret: string, nowSeconds: number): Promise<RefereeTicket | null> {
  const customers = readTicket(signed, secret, { adminId: '', nowSeconds })
  if (customers) return customers
  const userId = await signedInUser()
  return userId ? readTicket(signed, secret, { adminId: userId, nowSeconds }) : null
}

/** A request body of at most `max` characters, as an object; null for anything else. Read as text, so a page's last message (sendBeacon) is read too. */
export async function readBody(request: Request, max = 400_000): Promise<Record<string, unknown> | null> {
  const raw = await request.text().catch(() => '')
  if (!raw || raw.length > max) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}
