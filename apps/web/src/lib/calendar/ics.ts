/**
 * T-213: calendar invites and the calendar feed, written by us (RFC 5545). No library.
 *
 * - One event has a STABLE id (the booking's id) and a change counter (SEQUENCE). A moved booking
 *   sent again with a higher counter updates the same entry in the customer's calendar; a
 *   cancelled one (METHOD:CANCEL, STATUS:CANCELLED) removes it.
 * - Every time is UTC ("Z"), so no time-zone table is needed and a calendar app shows it in the
 *   reader's own zone.
 * - Text is escaped and lines are folded at 75 bytes, as the format asks.
 *
 * Pure: the same booking always makes the same file (the stamp is given in).
 */

export interface CalendarEvent {
  /** Stable for the life of the booking */
  uid: string
  /** The booking's change counter */
  sequence: number
  /** ISO instants */
  start: string
  end: string
  summary: string
  description?: string
  location?: string
  cancelled?: boolean
  /** When this version was made (the booking's last change) */
  stamp: string
}

const CRLF = '\r\n'

/** Escape text for a property value */
export function icsText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,')
}

/** `2026-12-03T13:00:00.000Z` to `20261203T130000Z` */
export function icsTime(isoInstant: string): string {
  const d = new Date(isoInstant)
  const pad = (n: number, width = 2) => String(n).padStart(width, '0')
  return `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
}

/** Fold a line at 75 bytes (never inside a character); continuation lines start with a space */
export function foldLine(line: string): string {
  const encoder = new TextEncoder()
  if (encoder.encode(line).length <= 75) return line
  const out: string[] = []
  let current = ''
  let bytes = 0
  for (const ch of line) {
    const size = encoder.encode(ch).length
    const limit = out.length === 0 ? 75 : 74
    if (bytes + size > limit) {
      out.push(current)
      current = ''
      bytes = 0
    }
    current += ch
    bytes += size
  }
  out.push(current)
  return out.join(`${CRLF} `)
}

function eventLines(event: CalendarEvent): string[] {
  return [
    'BEGIN:VEVENT',
    `UID:${icsText(event.uid)}`,
    `SEQUENCE:${Math.max(0, Math.floor(event.sequence))}`,
    `DTSTAMP:${icsTime(event.stamp)}`,
    `DTSTART:${icsTime(event.start)}`,
    `DTEND:${icsTime(event.end)}`,
    `SUMMARY:${icsText(event.summary)}`,
    ...(event.description ? [`DESCRIPTION:${icsText(event.description)}`] : []),
    ...(event.location ? [`LOCATION:${icsText(event.location)}`] : []),
    `STATUS:${event.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    'TRANSP:OPAQUE',
    'END:VEVENT',
  ]
}

function calendar(method: 'PUBLISH' | 'CANCEL', productId: string, events: readonly CalendarEvent[], name?: string): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${icsText(productId)}//Calendar//EN`,
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    ...(name ? [`X-WR-CALNAME:${icsText(name)}`, `NAME:${icsText(name)}`] : []),
    ...events.flatMap(eventLines),
    'END:VCALENDAR',
  ]
  return lines.map(foldLine).join(CRLF) + CRLF
}

/** The invite for one booking: what is attached to an email and downloaded from the estimate page */
export function inviteFile(event: CalendarEvent, productId: string): string {
  return calendar(event.cancelled ? 'CANCEL' : 'PUBLISH', productId, [event])
}

/** A business's feed: every booked and blocked time, for its own calendar app to read */
export function feedFile(events: readonly CalendarEvent[], productId: string, name: string): string {
  return calendar('PUBLISH', productId, events, name)
}

/** The name an invite is attached or downloaded under */
export const INVITE_FILE_NAME = 'booking.ics'
export const INVITE_CONTENT_TYPE = 'text/calendar; charset=utf-8'
