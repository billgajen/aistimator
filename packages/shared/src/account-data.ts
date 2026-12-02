/**
 * T-225 (E1): a business's copy of its own data, and closing an account.
 *
 * The numbers and names both the web app and the worker go by, written once. The Privacy Policy
 * and the Terms say the same numbers (`closeUndoDays`), so a change here is a change there.
 *
 * Pure.
 */

export const ACCOUNT_DATA = {
  /** A finished copy can be downloaded for this many days; then the file is deleted from storage */
  exportLinkDays: 7,
  /** Copies one business may ask for in 24 hours */
  exportsPerDay: 3,
  /** A copy still not finished this long after it was asked for is counted as failed (the business can ask again) */
  exportLostAfterMs: 30 * 60_000,
  /** The address the zip is fetched from is good for this many seconds (it is made when Download is pressed) */
  downloadUrlSeconds: 300,
  /** A closed account is deleted this many days after it was closed. Until then it can be kept. */
  closeUndoDays: 14,
} as const

export type DataExportStatus = 'queued' | 'working' | 'ready' | 'failed' | 'expired'

/** Who asked: the business itself, or a platform admin for it */
export type AccountActor = 'owner' | 'admin'

/** What the worker's queue carries for one copy: ids only */
export interface DataExportJob {
  kind: 'data_export'
  exportId: string
  tenantId: string
}

const ID = /^[A-Za-z0-9_-]{6,80}$/

export function isDataExportJob(body: unknown): body is DataExportJob {
  const job = body as Partial<DataExportJob> | null
  return !!job && typeof job === 'object' && job.kind === 'data_export' && typeof job.exportId === 'string' && ID.test(job.exportId) && typeof job.tenantId === 'string' && ID.test(job.tenantId)
}

/** Where a copy is stored: under the business's own folder, so it goes with the business's files */
export const exportObjectKey = (tenantId: string, exportId: string): string => `${tenantId}/exports/${exportId}.zip`

/** The name the downloaded file is saved under */
export const exportFileName = (createdAtIso: string): string => `my-data-${createdAtIso.slice(0, 10)}.zip`

/**
 * Every folder of the storage bucket that holds one business's files: its own (uploads, PDFs, logo,
 * the assistant's documents, room models, copies of its data), and the two messaging channels'
 * (`<channel>/<business>/…`, lib/messaging/intake-engine.ts). Each ends in a slash, so one
 * business's id can never be the start of another's folder. Anything that is not a plain id throws:
 * an empty or odd value here would name a folder that is not one business's.
 */
export function tenantFilePrefixes(tenantId: string): string[] {
  if (typeof tenantId !== 'string' || !ID.test(tenantId)) throw new Error('not a business id')
  return [`${tenantId}/`, `whatsapp/${tenantId}/`, `sms/${tenantId}/`]
}

/** "14 December 2026": the date as it is written in an email and on the page (UTC, so both say the same day) */
export function accountDate(iso: string | null | undefined): string {
  const at = iso ? new Date(iso) : null
  if (!at || Number.isNaN(at.getTime())) return ''
  return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/**
 * Closing asks for the business's name, typed exactly: the same letters, the same capitals, the
 * same spaces between words. Only space at the two ends is forgiven (a phone's keyboard adds one).
 * A business with no name cannot be closed this way.
 */
export function closeNameMatches(typed: unknown, businessName: string | null | undefined): boolean {
  const name = (businessName ?? '').trim()
  return name.length > 0 && typeof typed === 'string' && typed.trim() === name
}
