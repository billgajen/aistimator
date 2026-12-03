/**
 * T-226 (E3): what an estimate-page call knows of the estimate's own findings, as text.
 *
 * On the 1 Dec test call she could not say what the customer's photos had shown, though the page
 * showed it. Everything here comes from the quote row that is ALREADY read as the call opens
 * (context.ts `callQuote`): no new read, nothing awaited.
 *
 *   findings  what was read or measured, in the customer's own terms: the SAME lines the estimate
 *             page shows (lib/customer-read.ts), and the photo reading's notes on the job's
 *             condition and what makes it harder. Never an amount, never how a reading was made,
 *             never a word a customer must not hear.
 *   answers   what the estimate was priced from: the request's answers and the sizes the photos
 *             gave, by their ids, so that a re-priced figure is the PRICING ENGINE'S (get_estimate
 *             with one answer changed). She never works a figure out herself.
 *
 * Pure. Nothing here is logged. Both lists are short and capped.
 */
import { findConfidenceLanguage } from '@qolumns/shared'
import { customerReadLines } from '@/lib/customer-read'

export interface QuoteAnswer {
  id: string
  value: string
  /** The size was measured from the photos, not given by the customer */
  measured?: boolean
}

export interface QuoteFindings {
  findings: string[]
  answers: QuoteAnswer[]
}

const MOST_FINDINGS = 10
const MOST_ANSWERS = 30
const FINDING_CHARS = 200

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const oneLine = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
/** Fit to be said to the customer: no word a customer must not see, no amount of money, nothing like an instruction's fence */
const sayable = (line: string): boolean => line.length > 0 && findConfidenceLanguage(line).length === 0 && !/[$£€¥]\s?\d|\d\s?(USD|GBP|EUR)\b/.test(line) && !/<<<|>>>/.test(line)

function valueOf(value: unknown): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (typeof value === 'string') return oneLine(value, 120) || null
  if (Array.isArray(value)) {
    const parts = value.map(valueOf).filter((v): v is string => !!v)
    return parts.length > 0 ? parts.join(', ').slice(0, 160) : null
  }
  return null
}

export interface QuoteFindingsInput {
  signals: unknown
  takeoff: unknown
  questions: unknown
  answers: unknown
  /** The request's own answers, as the form stored them: [{ fieldId, value }] */
  jobAnswers: unknown
  locale: string
}

export function quoteFindingsOf(input: QuoteFindingsInput): QuoteFindings {
  const signals = isRecord(input.signals) ? input.signals : {}
  const findings = customerReadLines({ signals: input.signals, questions: input.questions, answers: input.answers, takeoff: input.takeoff, locale: input.locale })
  // the photo reading's own notes on the job (its condition, what makes it harder)
  const condition = isRecord(signals.condition) ? oneLine(signals.condition.notes, FINDING_CHARS) : ''
  if (condition) findings.push(`The photos show: ${condition}`)
  const factors = isRecord(signals.complexity) && Array.isArray(signals.complexity.factors) ? signals.complexity.factors.map((f) => oneLine(f, 80)).filter(Boolean) : []
  if (factors.length > 0) findings.push(`What makes it harder: ${factors.slice(0, 6).join('; ')}`)

  const answers = new Map<string, QuoteAnswer>()
  for (const item of Array.isArray(input.jobAnswers) ? input.jobAnswers : []) {
    if (!isRecord(item)) continue
    const id = oneLine(item.fieldId, 120)
    const value = valueOf(item.value)
    // the form's own hidden fields ("_project_description") are not answers she can price from
    if (!id || id.startsWith('_') || !value || answers.has(id)) continue
    answers.set(id, { id, value })
  }
  // the sizes the photos (or a scan) gave: a re-price changes one of these, or an answer, and keeps the rest
  for (const s of Array.isArray(signals.signals) ? signals.signals : []) {
    if (!isRecord(s) || s.source === 'form') continue
    const id = oneLine(s.key, 120)
    if (!id || answers.has(id) || typeof s.value !== 'number' || !Number.isFinite(s.value)) continue
    answers.set(id, { id, value: String(Math.round(s.value * 100) / 100), measured: true })
  }
  return {
    findings: findings.map((line) => oneLine(line, FINDING_CHARS)).filter(sayable).slice(0, MOST_FINDINGS),
    answers: [...answers.values()].filter((a) => !/<<<|>>>/.test(a.value)).slice(0, MOST_ANSWERS),
  }
}
