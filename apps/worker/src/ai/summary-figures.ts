/**
 * T-226 (review 2.11f): the words of a quote never state a figure that a customer's later answer changed.
 *
 * When a quote stops to ask the customer to confirm a size or a count, its wording (the summary, the
 * notes, the assumptions) is written once, from the first figures. After the answer the quote is priced
 * again WITHOUT a model (the reprice is deterministic, AD-001), so the wording is not written again: a
 * summary that said "about 48 sqm of walls" kept saying 48 after the customer said 60.
 *
 * Here, without a model: every price line whose quantity changed between the first pricing and the
 * reprice is a change (old -> new, in the line's own unit). In the words, a figure is that line's figure
 * only when the line's own unit follows it ("48 sqm", "48m²", "48 square metres", "8 windows"), and it is
 * near the old quantity (the model rounds: "about 50" for 47.6). Such a figure is written with the new
 * quantity, at the precision the words used. A number with any other word after it ("2 coats", "30 days")
 * is never touched. Units come from the business's own price lines, never from a list here.
 */
import { normalizeUnit, type TakeoffEntry } from '@qolumns/shared'

export interface FigureChange {
  item: string
  unit: string
  from: number
  to: number
}

/** The lines whose quantity a later answer changed (matched by the line's name and unit) */
export function changedFigures(before: TakeoffEntry[] | undefined, after: TakeoffEntry[] | undefined): FigureChange[] {
  const changes: FigureChange[] = []
  for (const line of after ?? []) {
    if (typeof line.quantity !== 'number' || !line.unit?.trim()) continue
    const first = (before ?? []).find((b) => b.item === line.item && sameUnit(b.unit, line.unit))
    if (!first || typeof first.quantity !== 'number' || first.quantity === line.quantity) continue
    changes.push({ item: line.item, unit: line.unit, from: first.quantity, to: line.quantity })
  }
  return changes
}

const lower = (s: string) => s.trim().toLowerCase()
/** "window" and "windows", "box" and "boxes": one word */
const sameWord = (a: string, b: string) => {
  const x = lower(a)
  const y = lower(b)
  return x === y || `${x}s` === y || `${y}s` === x || `${x}es` === y || `${y}es` === x
}

function sameUnit(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false
  const ua = normalizeUnit(a)
  const ub = normalizeUnit(b)
  if (ua || ub) return ua === ub
  return sameWord(a, b)
}

/** Does the text right after a number name this unit? ("sqm", " m²", " square metres", " windows") */
function unitFollows(rest: string, unit: string): boolean {
  const words = rest.match(/^\s?([A-Za-z²³0-9]+)(?:[\s-]([A-Za-z²³0-9]+))?(?:\s([A-Za-z²³0-9]+))?/)
  if (!words) return false
  const parts = words.slice(1).filter((w): w is string => Boolean(w))
  // the first word, the first two, the first three: "sq ft", "square metres", "linear metres"
  for (let n = 1; n <= parts.length; n++) {
    if (sameUnit(parts.slice(0, n).join(' '), unit)) return true
  }
  return false
}

const NUMBER = /(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?![\d])/g

function write(value: number, decimals: number, grouped: boolean): string {
  const fixed = value.toFixed(decimals)
  if (!grouped) return fixed
  const [whole, part] = fixed.split('.')
  return `${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${part ? `.${part}` : ''}`
}

/** One text with the changed figures written new. Pure; text with no such figure comes back as it was. */
export function withFinalFiguresIn(text: string, changes: FigureChange[]): string {
  if (!text || changes.length === 0) return text
  return text.replace(NUMBER, (match: string, whole: string, part: string | undefined, offset: number) => {
    const found = Number(`${whole.replace(/,/g, '')}${part ? `.${part}` : ''}`)
    const rest = text.slice(offset + match.length, offset + match.length + 40)
    // the closest change in this unit whose first figure the words state (the model rounds a little)
    let best: FigureChange | null = null
    for (const change of changes) {
      if (!unitFollows(rest, change.unit)) continue
      const off = Math.abs(found - change.from)
      if (off > Math.max(0.5, Math.abs(change.from) * 0.1)) continue
      if (!best || off < Math.abs(found - best.from)) best = change
    }
    if (!best) return match
    return write(best.to, part ? part.length : 0, whole.includes(','))
  })
}

/** The quote's words with every figure a later answer changed written new: summary, notes, assumptions */
export function withFinalFigures<T extends { scopeSummary?: string; notes?: string; assumptions?: string[] }>(content: T, changes: FigureChange[]): T {
  if (changes.length === 0) return content
  return {
    ...content,
    ...(typeof content.scopeSummary === 'string' && { scopeSummary: withFinalFiguresIn(content.scopeSummary, changes) }),
    ...(typeof content.notes === 'string' && { notes: withFinalFiguresIn(content.notes, changes) }),
    ...(Array.isArray(content.assumptions) && { assumptions: content.assumptions.map((a) => withFinalFiguresIn(a, changes)) }),
  }
}
