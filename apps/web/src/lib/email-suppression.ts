/**
 * T-226 (H4, review 1.15b): the web app's side of the suppression list (packages/shared/src/email-suppression.ts).
 *
 * `email_suppressions` is server only (migration 65): every read and write here uses the server's own
 * client. Nothing here logs an address.
 */
import { suppressedReason, suppressionKey, suppressionReasonOf, type PostmarkEventAction, type SuppressionReason } from '@qolumns/shared'
import { createAdminClient } from './supabase/server' // relative: postmark.ts (which scripts load) imports this file

const configured = (): boolean => Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY)

/** One row by its key: the reason, or null. Throws on a database error (the caller decides). */
async function readOne(key: string): Promise<SuppressionReason | null> {
  const { data, error } = await createAdminClient().from('email_suppressions').select('reason').eq('email', key).maybeSingle()
  if (error) throw Object.assign(new Error('suppression read failed'), { name: `Db${error.code ?? 'Error'}` })
  return suppressionReasonOf((data as { reason?: unknown } | null)?.reason)
}

/**
 * Beside a send: is this address on the list? Held to the shared limit; a failed or slow read is
 * null (the email goes as before). Without the database's settings (a unit test, a script) it is
 * not asked at all.
 */
export async function isSuppressed(address: string | null | undefined): Promise<SuppressionReason | null> {
  if (!configured()) return null
  return suppressedReason(address, readOne)
}

/** For the quote page: the reason for this address, or null. Not held to the send's limit; null on any failure. */
export async function suppressionFor(address: string | null | undefined): Promise<{ address: string; reason: SuppressionReason } | null> {
  const key = suppressionKey(address)
  if (!key || !configured()) return null
  try {
    const reason = await readOne(key)
    return reason ? { address: key, reason } : null
  } catch (error) {
    console.warn(`[Email] the suppression list could not be read for a quote page (${error instanceof Error ? error.name : 'unknown error'})`)
    return null
  }
}

/** The webhook's write: mark, or clear when the email service reactivated the address. Throws on a database error (Postmark then retries). */
export async function applyPostmarkEvent(action: Exclude<PostmarkEventAction, { kind: 'ignore' }>): Promise<void> {
  const admin = createAdminClient()
  if (action.kind === 'reactivate') {
    const { error } = await admin.from('email_suppressions').delete().eq('email', action.email)
    if (error) throw Object.assign(new Error('suppression clear failed'), { name: `Db${error.code ?? 'Error'}` })
    return
  }
  const { error } = await admin
    .from('email_suppressions')
    .upsert({ email: action.email, reason: action.reason, detail: action.detail, updated_at: new Date().toISOString() }, { onConflict: 'email' })
  if (error) throw Object.assign(new Error('suppression write failed'), { name: `Db${error.code ?? 'Error'}` })
}

/** The header a Postmark webhook can carry the secret in (set as a custom header on the webhook) */
export const POSTMARK_SECRET_HEADER = 'x-postmark-webhook-secret'

/**
 * The secret the request carries: the custom header, or the password of HTTP basic auth (Postmark sends
 * the credentials written in the webhook's address, https://user:secret@…, as an Authorization header).
 * Pure.
 */
export function givenSecret(headers: Headers): string | null {
  const header = headers.get(POSTMARK_SECRET_HEADER)
  if (header) return header
  const auth = headers.get('authorization')
  if (!auth || !/^basic\s+/i.test(auth)) return null
  try {
    const decoded = Buffer.from(auth.replace(/^basic\s+/i, '').trim(), 'base64').toString('utf8')
    const colon = decoded.indexOf(':')
    return colon === -1 ? null : decoded.slice(colon + 1)
  } catch {
    // not base64: no secret was given, which is answered 401 below
    return null
  }
}
