/**
 * T-226 (H4, review 1.15b): the worker's reader of the suppression list (email_suppressions, server
 * only; written by the web app's Postmark webhook). Set once per invocation by guard.ts, beside the
 * email failure watch: one assignment, nothing is asked of the database until an email is about to go.
 * The send holds the read to 400 ms and lets the email go on any failure (packages/shared/src/email-suppression.ts).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { suppressionReasonOf, type SuppressionReason } from '@qolumns/shared'
import { onSuppressionCheck } from './postmark'

/** One row by its key: the reason, or null. Throws on a database error (the send then goes as before). */
export function suppressionReader(supabase: SupabaseClient): (key: string) => Promise<SuppressionReason | null> {
  return async (key) => {
    const { data, error } = await supabase.from('email_suppressions').select('reason').eq('email', key).maybeSingle()
    if (error) throw Object.assign(new Error('suppression read failed'), { name: `Db${error.code ?? 'Error'}` })
    return suppressionReasonOf((data as { reason?: unknown } | null)?.reason)
  }
}

/** Every email this invocation sends looks the address up first. The database client is asked for only then; none: the email goes as before. */
export function watchSuppressions(supabaseOf: () => SupabaseClient | null): void {
  onSuppressionCheck(async (key) => {
    const supabase = supabaseOf()
    return supabase ? suppressionReader(supabase)(key) : null
  })
}
