import { splitMinimum } from './minimum-charge'

/**
 * T-172: how a row of the quote checker's log (`quote_validation_logs`) is
 * marked, in `input_snapshot.serviceConfigVersion`.
 *
 * Until T-172 the checker was not told the business's minimum charge, base
 * fee, tax or currency, so it could flag a correct quote. Those rows are
 * marked 'v1'. From T-172 the worker tells it, and writes this marker; the
 * dashboard shows a checker finding only from a row that carries it.
 */
export const CHECKER_SETTINGS_VERSION = 'v2'


const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/**
 * A finding the quote itself proves wrong is not shown.
 *
 * On a quote where the pricing engine applied the business's minimum charge,
 * the checker has reported "an unconfigured minimum charge was added" or "an
 * invented fee". The breakdown carries the engine's own marked minimum entry
 * (minimum-charge.ts), which is the business's setting: the code knows the
 * finding is false, and a false warning teaches a business to ignore the
 * rest. Nothing else is filtered, and the checker and its log are untouched.
 */
function contradictedByTheQuote(issue: Record<string, unknown>, minimumApplied: boolean): boolean {
  if (!minimumApplied) return false
  return /\bminimum\b/i.test(text(issue.description)) || /invented fee/i.test(text(issue.check))
}

/**
 * T-169, shared since T-183: the quote checker's findings as the business
 * reads them, on the dashboard, the approval page and the review email. One
 * sentence each, no repeats, and none the quote proves wrong. The checker
 * changes nothing on a quote (AD-049); these are notes.
 *
 * `issues` is the checker's own list (`validation_result.issues`);
 * `breakdown` the quote's price lines. Pure.
 */
export function checkerFindings(issues: unknown, breakdown: unknown): string[] {
  return checkerNotes(issues, breakdown).map((note) => note.text)
}

/** One finding as the business reads it */
export interface CheckerNote {
  /** The finding, one sentence */
  text: string
  /** The checker called it critical: the only kind that holds a quote (T-223) */
  critical: boolean
  /** What the checker expected instead, if it said. A SUGGESTION for the business: it is never applied to a quote. */
  suggestion: string | null
}

const SUGGESTION_MAX = 240

/**
 * T-223 (A2): the same findings, each with whether it is critical and what the checker
 * suggested. The filtering is `checkerFindings`' own, so a finding the quote proves wrong is
 * neither shown nor a reason to hold.
 */
export function checkerNotes(issues: unknown, breakdown: unknown): CheckerNote[] {
  const lines = (Array.isArray(breakdown) ? breakdown.filter(isRecord) : []).map((line) => ({
    ...line,
    label: text(line.label),
    amount: Number(line.amount) || 0,
  }))
  const minimumApplied = splitMinimum(lines).minimum !== null
  const out: CheckerNote[] = []
  const seen = new Set<string>()
  for (const issue of Array.isArray(issues) ? issues.filter(isRecord) : []) {
    const description = text(issue.description)
    if (!description || seen.has(description)) continue
    if (contradictedByTheQuote(issue, minimumApplied)) continue
    seen.add(description)
    const expected = text(issue.expected).slice(0, SUGGESTION_MAX)
    out.push({
      text: description.charAt(0).toUpperCase() + description.slice(1),
      critical: text(issue.severity).toLowerCase() === 'critical',
      suggestion: expected && expected.toLowerCase() !== description.toLowerCase() ? expected : null,
    })
  }
  return out
}

/** The critical findings that stand (none the quote itself proves wrong), as sentences */
export function criticalFindings(issues: unknown, breakdown: unknown): string[] {
  return checkerNotes(issues, breakdown).filter((note) => note.critical).map((note) => note.text)
}

const HOLD_FINDING_MAX = 260

/**
 * T-223 (A2): why a quote with a critical finding was held, in one plain sentence for the
 * business ("Held because: …" on the quote). Null when there is no critical finding.
 * The price on the quote is the pricing engine's: the check changed nothing.
 */
export function criticalHoldReason(findings: readonly string[]): string | null {
  const first = findings[0]?.trim()
  if (!first) return null
  const finding = (first.length > HOLD_FINDING_MAX ? `${first.slice(0, HOLD_FINDING_MAX).trimEnd()}…` : first).replace(/[.\s]+$/, '')
  const more = findings.length > 1 ? ` (and ${findings.length - 1} more under "Worth checking")` : ''
  return `Our check of this estimate found a problem and changed nothing${more}: ${finding}.`
}
