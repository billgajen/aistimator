/**
 * T-228: the calendar view's layout, pure and client-safe. Days are the business's own (its time
 * zone), weeks start on Monday, a month is shown as the six weeks around it.
 */
import { addDays, splitDate, wallClock, weekdayOf, zonedToUtc, type CivilDate } from './zone'

export type ViewMode = 'month' | 'week' | 'day'

/** The first civil day shown and how many days */
export function spanFor(mode: ViewMode, anchor: CivilDate): { first: CivilDate; days: number } {
  if (mode === 'day') return { first: anchor, days: 1 }
  if (mode === 'week') return { first: mondayOf(anchor), days: 7 }
  const [y, m] = splitDate(anchor)
  const firstOfMonth = `${y}-${String(m).padStart(2, '0')}-01`
  return { first: mondayOf(firstOfMonth), days: 42 }
}

export function mondayOf(date: CivilDate): CivilDate {
  return addDays(date, -((weekdayOf(date) + 6) % 7))
}

/** Where "previous" and "next" go */
export function stepAnchor(mode: ViewMode, anchor: CivilDate, direction: 1 | -1): CivilDate {
  if (mode === 'day') return addDays(anchor, direction)
  if (mode === 'week') return addDays(anchor, 7 * direction)
  const [y, m] = splitDate(anchor)
  const month = m - 1 + direction
  const year = y + Math.floor(month / 12)
  const mm = ((month % 12) + 12) % 12
  return `${year}-${String(mm + 1).padStart(2, '0')}-01`
}

export function spanMs(first: CivilDate, days: number, timeZone: string): { from: number; to: number } {
  return { from: zonedToUtc(first, 0, timeZone), to: zonedToUtc(addDays(first, days), 0, timeZone) }
}

export interface Timed {
  start: string
  end: string
}

/** The part of an item on one civil day, in minutes from midnight (0 to 1440); null when it is not on that day */
export function pieceOn<T extends Timed>(item: T, date: CivilDate, timeZone: string): { item: T; from: number; to: number } | null {
  const dayStart = zonedToUtc(date, 0, timeZone)
  const dayEnd = zonedToUtc(addDays(date, 1), 0, timeZone)
  const s = Date.parse(item.start)
  const e = Date.parse(item.end)
  if (!(s < dayEnd && e > dayStart)) return null
  const from = s <= dayStart ? 0 : wallClock(s, timeZone).minutes
  const to = e >= dayEnd ? 1440 : wallClock(e, timeZone).minutes
  return { item, from, to: Math.max(to, from + 15) }
}

/** Side-by-side lanes for overlapping pieces: each gets its lane and the number of lanes of its group */
export function lanes<P extends { from: number; to: number }>(pieces: P[]): Array<P & { lane: number; of: number }> {
  const sorted = [...pieces].sort((a, b) => a.from - b.from || b.to - a.to)
  const out: Array<P & { lane: number; of: number }> = []
  let group: Array<P & { lane: number; of: number }> = []
  let groupEnd = -1
  const close = () => {
    const of = Math.max(1, ...group.map((p) => p.lane + 1))
    for (const p of group) p.of = of
    group = []
  }
  for (const p of sorted) {
    if (p.from >= groupEnd) {
      close()
      groupEnd = -1
    }
    const used = new Set(group.filter((g) => g.to > p.from).map((g) => g.lane))
    let lane = 0
    while (used.has(lane)) lane++
    const placed = { ...p, lane, of: 1 }
    group.push(placed)
    out.push(placed)
    groupEnd = Math.max(groupEnd, p.to)
  }
  close()
  return out
}

/** The hours the time grid shows: the working day, widened to anything booked outside it */
export function gridHours(pieces: Array<{ from: number; to: number }>, fallback: { start: number; end: number } = { start: 7 * 60, end: 19 * 60 }): { start: number; end: number } {
  let start = fallback.start
  let end = fallback.end
  for (const p of pieces) {
    if (p.from === 0 && p.to === 1440) continue
    start = Math.min(start, Math.floor(p.from / 60) * 60)
    end = Math.max(end, Math.ceil(p.to / 60) * 60)
  }
  return { start: Math.max(0, start), end: Math.min(1440, end) }
}
