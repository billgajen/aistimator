/**
 * T-204: Home and Quotes update by themselves.
 *
 * The dashboard asks one small question while its tab is on screen: "has
 * anything changed for this business?" The answer is a short stamp. Only when
 * the stamp differs from the last one does a page read its data again, so a
 * quiet business costs one small request and no redraw.
 *
 * Short polling was chosen over a database subscription: it needs no
 * publication and no second connection from the browser, and it goes through
 * the same signed-in session and row rules as every other read.
 *
 * T-224: it asks every 20 seconds, not every 5, and the question about quotes
 * is one read of an index: `quotes.updated_at` is set by the database on every
 * new quote and every change to one (migration 63), so "the quotes that
 * changed last" says everything the five reads before it said. The same
 * answer now carries the menu's numbers, which the menu no longer fetches on
 * every click.
 *
 * What moves the stamp: a request arriving (a new quote, a new unfinished
 * request), a quote being priced, sent, opened, accepted, declined, edited or
 * deleted, a customer's question, an unfinished request moving on or being
 * cleared, and a finished call with the assistant changing.
 */

/** How often the dashboard asks, while its tab is visible */
export const PULSE_INTERVAL_MS = 20_000
/** After a failed ask (offline, signed out) it asks less often until one works */
export const PULSE_RETRY_MS = 30_000

/** The browser event a page listens for to read its data again */
export const DASHBOARD_CHANGED_EVENT = 'dashboard-data-changed'

/**
 * How many of the last-changed quotes' times are part of the stamp. One would
 * do if changes were always saved in the order they were stamped. They are
 * not quite: a change stamped a moment before another can be saved a moment
 * after it, and would then sit just under the newest time, unseen. With a
 * handful of times in the stamp it is seen wherever it lands among them.
 */
export const PULSE_LATEST_QUOTES = 20

export interface PulseParts {
  /** The business's quotes: how many there are (a deleted one changes it), and when the last-changed ones changed */
  quotes: { count: number; latest: ReadonlyArray<string> }
  /** Unfinished requests as listed: how many, how many are new, and the last time one moved */
  unfinished: { listed: number; fresh: number; lastActiveAt: string | null }
  /** Customer questions waiting for the business */
  questions: number
  /** Finished calls with the assistant: how many, and when one last changed. Absent when the assistant is not open for the business. */
  calls?: { ended: number; latest: string | null } | null
}

/** FNV-1a over a string, as eight hex digits: a short stamp, not a secret */
function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/**
 * The stamp for what a business's dashboard shows. Pure: the same facts give
 * the same stamp, in any order.
 */
export function pulseStamp(parts: PulseParts): string {
  const q = parts.quotes
  const u = parts.unfinished
  const c = parts.calls
  return hash(
    [
      `${q.count}:${[...q.latest].sort().join(',')}`,
      `${u.listed}:${u.fresh}:${u.lastActiveAt ?? ''}`,
      String(parts.questions),
      c ? `${c.ended}:${c.latest ?? ''}` : '',
    ].join('|')
  )
}

export interface PulseAnswer {
  stamp: string
  /** Unfinished requests the business has not seen: the menu's badge */
  newUnfinished: number
  /** T-224: reports with a reply nobody at the business has opened: the dot on the menu's Help item */
  helpUnread: number
}
