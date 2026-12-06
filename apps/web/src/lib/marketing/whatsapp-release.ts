/**
 * T-223 (part C): the day quotes inside WhatsApp are released, and what the
 * site says about it until then.
 *
 * ONE value holds the date: `WHATSAPP_RELEASE_DATE` below. No page, email or
 * help entry types a date. Everything that marks WhatsApp as not live yet (the
 * site's mark, Pricing's table, the dashboard's WhatsApp page, the help guide)
 * asks `releaseLabel`, a pure function of "today" and "is WhatsApp open":
 *
 *   before the date          "Releasing 13 December"
 *   on the date and after    the plain mark ("Coming soon"): never a date in the past
 *   open to every business   nothing
 *
 * "Open to every business" is ONE answer, `whatsappOpenToAll`: the switch in
 * the code below, or WHATSAPP_CONNECT_OPEN set to "all" (lib/whatsapp-open.ts
 * reads the same setting for the Connect button). A list of business ids in
 * that setting opens connecting for them and leaves the site as it is.
 *
 * The day turns at midnight UTC. A page built a little earlier can show
 * "Releasing 13 December" into the 13th, which is still not a date in the past.
 *
 * `releaseAlertDue` is the owner's reminder: from two days before the date,
 * while WhatsApp is still not open (lib/marketing/whatsapp-release-alert.ts
 * sends it, once a day, from the daily job).
 */
import { openToAll } from './launch'

/** THE date quotes inside WhatsApp are released: a day, as YYYY-MM-DD. Change it here and nowhere else. */
export const WHATSAPP_RELEASE_DATE = '2026-12-13'

/**
 * The switch in the code: true once every business can connect a number. It is the `live` of the
 * WhatsApp plan line (lib/marketing/plan-claims.ts). Setting WHATSAPP_CONNECT_OPEN=all does the same
 * with no edit.
 * T-235: true. WhatsApp went live on 6 December 2026 (Meta App Review approved, the app Live,
 * WHATSAPP_CONNECT_OPEN=all in production); the site shows no mark and the owner's reminder never fires.
 */
export const WHATSAPP_OPEN_IN_CODE = true

/** The owner is reminded from this many days before the date */
export const RELEASE_ALERT_DAYS_BEFORE = 2

const DAY_MS = 86_400_000
const startOfDay = (iso: string): number => Date.parse(`${iso}T00:00:00Z`)
const utcDay = (at: Date): number => Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())

/** Is WhatsApp open to every business? The one answer every page reads. */
export function whatsappOpenToAll(env: Record<string, string | undefined> = process.env): boolean {
  return WHATSAPP_OPEN_IN_CODE || openToAll(env.WHATSAPP_CONNECT_OPEN)
}

/** Whole days from today to the date: 2 two days before, 0 on the day, negative after it */
export function daysToRelease(today: Date, date: string = WHATSAPP_RELEASE_DATE): number {
  return Math.round((startOfDay(date) - utcDay(today)) / DAY_MS)
}

/** "13 December": the day and the month, never the year */
export function releaseDay(date: string = WHATSAPP_RELEASE_DATE): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(startOfDay(date)))
}

export interface ReleaseInput {
  today: Date
  /** WhatsApp is open to every business */
  open: boolean
  /** The plain mark for anything not live yet ("Coming soon") */
  plain: string
  /** The release date (the one config value, unless a test gives another) */
  date?: string
}

/** The mark beside WhatsApp: "Releasing 13 December", then the plain mark from the date onward, nothing once it is open */
export function releaseLabel({ today, open, plain, date = WHATSAPP_RELEASE_DATE }: ReleaseInput): string | null {
  if (open) return null
  return daysToRelease(today, date) > 0 ? `Releasing ${releaseDay(date)}` : plain
}

/** The same, for the middle of a sentence: "is releasing on 13 December", "is coming soon" */
export function releasePhrase({ today, open, plain, date = WHATSAPP_RELEASE_DATE }: ReleaseInput): string | null {
  if (open) return null
  return daysToRelease(today, date) > 0 ? `releasing on ${releaseDay(date)}` : plain.toLowerCase()
}

/** Is the owner's reminder due today? Two days before the date, on it and after it, while WhatsApp is not open. */
export function releaseAlertDue(today: Date, open: boolean, date: string = WHATSAPP_RELEASE_DATE): boolean {
  return !open && daysToRelease(today, date) <= RELEASE_ALERT_DAYS_BEFORE
}
