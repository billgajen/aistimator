/**
 * Measurement Engine M2+M3 (T-117 ensemble + T-118 anchored takeoff).
 *
 * Replaces single-shot quantity guessing for ai_signal quantities with:
 *  - M2: reference-anchored takeoff — the model measures targets AGAINST
 *    known-size objects visible in the photos ("4.2 door-widths wide"); CODE
 *    converts reference units to metres and computes areas (AD-024 for vision)
 *  - M3: an ensemble of N independent passes — agreement across passes is the
 *    confidence, MEASURED (coefficient of variation), never self-reported
 *
 * Runs ONLY for services with ai_signal quantity sources, so most quotes pay
 * nothing extra. Reference dimensions are REGION DATA (T-133, AD-025): the
 * tenant's region supplies the table (a US door is 80 in, a UK door 1.98 m)
 * and packs can override entries. Geometry is computed in metres and only
 * converted into the target's unit at the end.
 */

import type { AiClient } from './client'
import { normalizeUnit, unitKind, fromCanonical, getRegion, fenceCustomerText, type ReferenceObject, type ChargedOn } from '@qolumns/shared'

export interface MeasurementTarget {
  signalKey: string
  description: string
  /** e.g. 'sqm', 'sqft', 'item', 'linear_m', 'wall' */
  unit: string
  /**
   * T-225 (B1): what the price line this quantity feeds is charged on, from the line's own
   * configuration: the whole of what is measured, or less what the business takes off. The passes
   * (and the senior review) are told it and measure exactly that. Absent: measured as it always was.
   */
  chargedOn?: ChargedOn
}

/** One pass's raw output for one target */
export interface PassMeasurement {
  targetKey: string
  feasible: boolean
  /** Reference object id used for anchoring, when one was visible */
  referenceObject?: string | null
  /** Assumed size of the reference in metres (from the table) */
  referenceDimensionM?: number | null
  /** Target width expressed in reference units */
  widthInRefUnits?: number | null
  /** Target height expressed in reference units */
  heightInRefUnits?: number | null
  /** The model's own final value in the target unit (fallback / non-area units) */
  directValue?: number | null
  /**
   * T-225 (B1): for a target charged on what is measured LESS what the business takes off: the
   * share (0 to 1) of the outline (width × height) that those things take up. Code takes it off.
   */
  deductedShare?: number | null
  reasoning?: string
}

export interface MeasuredQuantity {
  signalKey: string
  value: number
  /** Measured confidence from ensemble agreement, NOT model self-report */
  confidence: number
  /** Coefficient of variation across passes (0 = perfect agreement) */
  cov: number
  passesUsed: number
  evidence: string
  /** Raw pass entries retained for adjudication (T-119) */
  rawPasses: Array<{ value: number; entry: PassMeasurement }>
  /** T-120: plausible band for interval pricing */
  band: { low: number; high: number }
  /** T-120: how this quantity was established */
  basis: 'measured' | 'adjudicated'
}

/**
 * M2 geometry: prefer the anchored computation (reference units × reference
 * size) over the model's direct guess. Pure function — testable.
 *
 * The anchored area is computed in square metres (canonical) and converted
 * into the target unit, so a 'sqft' target receives square feet.
 */
export function computeAnchoredValue(unit: string, pass: PassMeasurement, chargedOn?: ChargedOn): number | null {
  const isArea = unitKind(unit) === 'area'
  // T-225 (B1): a line charged on the outline LESS what the business takes off: the model gives the
  // outline and the share of it those things take up, and code takes the share off (AD-024).
  const kept = chargedOn?.basis === 'less' ? 1 - deductedShareOf(pass) : 1

  if (
    isArea &&
    pass.widthInRefUnits != null &&
    pass.heightInRefUnits != null &&
    pass.referenceDimensionM != null &&
    pass.widthInRefUnits > 0 &&
    pass.heightInRefUnits > 0 &&
    pass.referenceDimensionM > 0
  ) {
    const widthM = pass.widthInRefUnits * pass.referenceDimensionM
    const heightM = pass.heightInRefUnits * pass.referenceDimensionM
    const areaSqm = widthM * heightM * kept
    const inTarget = fromCanonical(areaSqm, 'area', normalizeUnit(unit) ?? 'sqm') ?? areaSqm
    return Math.round(inTarget * 10) / 10
  }

  if (pass.directValue != null && pass.directValue > 0) {
    return pass.directValue
  }
  return null
}

/** The share a pass says is taken off, kept inside 0 to MAX_DEDUCTED_SHARE (anything else counts as nothing taken off) */
export const MAX_DEDUCTED_SHARE = 0.9
export function deductedShareOf(pass: Pick<PassMeasurement, 'deductedShare'>): number {
  const share = pass.deductedShare
  return typeof share === 'number' && Number.isFinite(share) && share > 0 ? Math.min(share, MAX_DEDUCTED_SHARE) : 0
}

/**
 * T-225 (B1): the lines a pass is given under a target that has a "charged on" setting. A target
 * without one gets nothing added, so its request is word for word what it always was.
 */
export function chargedOnInstruction(chargedOn: ChargedOn | undefined): string {
  if (!chargedOn) return ''
  // Both settings ask for the outline in the SAME words. On fronts drawn to scale (T-225's truth set) the
  // outline came out right when asked for like this, and wrong by a third on a wide front when the
  // "less" setting described it in other words.
  const outline = 'measure the full outline (overall width × overall height)'
  if (chargedOn.basis === 'whole') {
    return `\n  CHARGED ON THE WHOLE OF IT: ${outline}. Take NOTHING off for anything set into it or standing in front of it. deductedShare, if asked for, is 0.`
  }
  return `\n  CHARGED ON IT LESS: ${chargedOn.less}. FIRST ${outline}, taking NOTHING off: that is the width and height you report. THEN give in "deductedShare" the share of that outline (a number from 0 to 1) taken up by: ${chargedOn.less}. Work the share out by comparing each of them with the reference object, not by eye. The system takes the share off; never take it off yourself in the width or height. A directValue, if you must give one, is the amount AFTER taking them off.`
}

/**
 * T-225 (B1): what a measurement's evidence says at its end when the price line has a "charged on"
 * setting, and how the same words are read back from an evidence line (for the question that asks
 * the customer to confirm the size: they must know which size they are confirming).
 */
const WHOLE_NOTE = 'the whole of it, nothing taken off'
export function chargedOnNote(chargedOn: ChargedOn | undefined): string {
  if (!chargedOn) return ''
  return chargedOn.basis === 'whole' ? `; ${WHOLE_NOTE}` : `; less ${chargedOn.less}`
}
export function chargedWordsInEvidence(evidence: string | null | undefined): string | null {
  const found = /; (the whole of it, nothing taken off|less [^;]{1,80})$/.exec(evidence ?? '')
  return found ? found[1]! : null
}

/**
 * M3 statistics: median + coefficient of variation → measured confidence.
 * Pure function — testable.
 */
export function computeEnsembleStats(values: number[]): {
  median: number
  cov: number
  confidence: number
  spreadPct: number
} {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median =
    sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!

  const mean = values.reduce((s, v) => s + v, 0) / values.length
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length
  const cov = mean > 0 ? Math.sqrt(variance) / mean : 1

  // Agreement bands → measured confidence
  let confidence: number
  if (values.length < 2) confidence = 0.5 // single usable pass — weak evidence
  else if (cov <= 0.08) confidence = 0.9
  else if (cov <= 0.15) confidence = 0.8
  else if (cov <= 0.3) confidence = 0.6
  else confidence = 0.35

  return {
    median: Math.round(median * 10) / 10,
    cov: Math.round(cov * 1000) / 1000,
    confidence,
    spreadPct: Math.round(cov * 100),
  }
}

/** System prompt for one measurement pass; the reference table comes from region data. */
export function buildMeasurementSystemPrompt(referenceObjects: ReferenceObject[]): string {
  return `You are a professional quantity surveyor performing a photo-based takeoff.

Your discipline: NEVER eyeball absolute sizes. Instead:
1. Find a REFERENCE OBJECT with a known size in the photos (table provided).
2. Express the target's dimensions in MULTIPLES of that reference ("the wall is
   4.2 door-heights wide") — comparisons are reliable; absolute guesses are not.
3. Report the reference used, its assumed size in metres, and the multiples.
   The system computes the final measurement — you only compare.
4. Only include surfaces/items that are part of the requested target. State in
   your reasoning what you included and excluded (e.g. "excluded garage, included
   both visible elevations").
5. If no reference object is visible, you may give a directValue estimate, but
   say so in the reasoning.
6. If the target genuinely cannot be assessed from these photos, set feasible=false.
7. Keep "reasoning" to AT MOST two short sentences — numbers matter, prose does not.

Reference object table (assumed sizes):
${referenceObjects.map((r) => `- ${r.id}: ${r.label} ≈ ${r.metres} m (${r.dimension})`).join('\n')}`
}

const MEASUREMENT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    measurements: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          targetKey: { type: 'string' },
          feasible: { type: 'boolean' },
          referenceObject: { type: 'string' },
          referenceDimensionM: { type: 'number' },
          widthInRefUnits: { type: 'number' },
          heightInRefUnits: { type: 'number' },
          directValue: { type: 'number' },
          reasoning: { type: 'string' },
        },
        required: ['targetKey', 'feasible'],
      },
    },
  },
  required: ['measurements'],
}

/**
 * T-225 (B1): the answer's shape when a target is charged on the outline LESS what the business
 * takes off: the same shape with one more number, `deductedShare`. Requests with no such target
 * keep the shape above, unchanged.
 */
const MEASUREMENT_SCHEMA_WITH_SHARE: Record<string, unknown> = {
  type: 'object',
  properties: {
    measurements: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          targetKey: { type: 'string' },
          feasible: { type: 'boolean' },
          referenceObject: { type: 'string' },
          referenceDimensionM: { type: 'number' },
          widthInRefUnits: { type: 'number' },
          heightInRefUnits: { type: 'number' },
          deductedShare: { type: 'number' },
          directValue: { type: 'number' },
          reasoning: { type: 'string' },
        },
        required: ['targetKey', 'feasible'],
      },
    },
  },
  required: ['measurements'],
}

export const measurementSchemaFor = (targets: MeasurementTarget[]): Record<string, unknown> =>
  targets.some((t) => t.chargedOn?.basis === 'less') ? MEASUREMENT_SCHEMA_WITH_SHARE : MEASUREMENT_SCHEMA

/** The request one pass is sent (exported so a test can hold a target with no setting to its old words) */
export function buildPassPrompt(targets: MeasurementTarget[], calibrationBlock = ''): string {
  return `Measure these targets from the photos, using the reference-anchored protocol:
${targets
  .map((t) => `- targetKey "${t.signalKey}" (unit: ${t.unit}): ${t.description}${chargedOnInstruction(t.chargedOn)}`)
  .join('\n')}${calibrationBlock}

Return one measurement entry per targetKey.`
}

// ─────────────────────────────────────────────────────────────────────────────
// Measurement memory (T-123) — learn from confirmed jobs
// ─────────────────────────────────────────────────────────────────────────────

export interface CalibrationExample {
  measured: number
  confirmed: number
}

/**
 * T-223 (A3): the kinds of confirmed value calibration may learn from. ONLY
 * what the business itself confirmed: 'business' (its own answer on site, in
 * the app) and 'amendment' (its own change to a measured quantity). A
 * customer's answer on the public estimate page ('clarification') is used
 * for that customer's own estimate and nothing else: until T-223 it was
 * learned from, so three public answers could halve or double every later
 * measurement of that service (the 30 Nov 2026 review, finding 3).
 */
export const CONFIRMED_EXAMPLE_SOURCES = ['business', 'amendment'] as const

/** T-223 (A3): what a quote records about one measured quantity (`pricing_trace_json.measurementCalibration`) */
export interface CalibrationUsed {
  signalKey: string
  /** What the photos' measurement was multiplied by. 1 = no correction. */
  factor: number
  /** How many business-confirmed examples there were for it */
  confirmedExamples: number
}

/** The fewest business-confirmed examples before any factor other than 1 applies */
export const MIN_CONFIRMED_EXAMPLES = 3

/**
 * Deterministic calibration from the business's confirmed jobs: the median
 * ratio of confirmed/measured across at least MIN_CONFIRMED_EXAMPLES
 * examples, clamped to [0.5, 2] for safety. Null means "factor 1": too few
 * examples, or a median within 3% of 1. Code applies the learned correction
 * (AD-024). The caller hands in business-confirmed examples only
 * (CONFIRMED_EXAMPLE_SOURCES).
 */
export function computeCalibrationFactor(
  examples: CalibrationExample[]
): { factor: number; sample: number } | null {
  const ratios = examples
    .filter((e) => e.measured > 0 && e.confirmed > 0)
    .map((e) => e.confirmed / e.measured)
  if (ratios.length < MIN_CONFIRMED_EXAMPLES) return null

  const sorted = [...ratios].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median =
    sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!
  const factor = Math.min(2, Math.max(0.5, median))

  // A factor within 3% of 1.0 is noise — no correction
  if (Math.abs(factor - 1) < 0.03) return null
  return { factor: Math.round(factor * 100) / 100, sample: ratios.length }
}

export type RunPass = (passIndex: number, signal?: AbortSignal) => Promise<PassMeasurement[]>

/**
 * Run the anchored-takeoff ensemble for the given targets.
 * `runPass` is injectable for tests; default performs a real Gemini call.
 */
export async function measureQuantities(opts: {
  gemini: AiClient | null
  images: Array<{ mimeType: string; base64: string }>
  targets: MeasurementTarget[]
  passes?: number
  runPass?: RunPass
  /** T-123: calibration lines from this business's confirmed jobs */
  calibrationHints?: string[]
  /**
   * T-133: reference objects from the tenant's region (+ pack overrides).
   * Defaults to the legacy region's table so callers that predate regions
   * keep their exact behaviour.
   */
  referenceObjects?: ReferenceObject[]
  /** Receives each completed pass's wall time, ms (diagnostics) */
  passTimingsMs?: number[]
  /**
   * Early stop: once two passes agree on every target within this CoV, the
   * remaining passes are cancelled (same threshold that routes adjudication).
   */
  earlyStopCov?: number
  /**
   * T-204: told when every pass failed (an error, a timeout, an unusable answer), so nothing was
   * measured. The caller holds such a quote for the business. A pass that answered "not visible"
   * is not a failure.
   */
  onAllPassesFailed?: (lastError: unknown) => void
}): Promise<MeasuredQuantity[]> {
  const { gemini, images, targets } = opts
  const referenceTable =
    opts.referenceObjects && opts.referenceObjects.length > 0
      ? opts.referenceObjects
      : getRegion(null).referenceObjects
  const systemPrompt = buildMeasurementSystemPrompt(referenceTable)
  const passes = opts.passes ?? 3
  if (targets.length === 0 || images.length === 0) return []

  const defaultRunPass: RunPass = async (_passIndex, signal) => {
    if (!gemini) return []
    const calibrationBlock =
      opts.calibrationHints && opts.calibrationHints.length > 0
        ? `\n\nCalibration from this business's previously CONFIRMED jobs:\n${opts.calibrationHints.join('\n')}\nAccount for any systematic bias these reveal.`
        : ''
    const prompt = buildPassPrompt(targets, calibrationBlock)
    const result = await gemini.generateWithImagesAndSchema<{ measurements: PassMeasurement[] }>(
      prompt,
      images,
      measurementSchemaFor(targets),
      systemPrompt,
      // Higher temperature: pass-to-pass variation is what makes ensemble
      // agreement meaningful. Generous token budget: Gemini 2.5 thinking
      // tokens count against maxOutputTokens (truncation = invalid JSON,
      // found live)
      { temperature: 0.7, maxOutputTokens: 16384, signal }
    )
    return result.measurements || []
  }

  const runPass = opts.runPass ?? defaultRunPass

  // T-225 (A1): every pass starts at the same moment again, as before T-224.
  //
  // T-224 started two passes and a third only when those two disagreed, to save the request of a
  // third pass that would be thrown away. It cost time: on a quote whose first two passes disagreed
  // (3 to 5 of 14 measured quotes) the third started after them instead of beside them, one pass
  // longer for the customer. The owner's rule for T-225 is no delay, so all passes run side by side
  // and, when the first two to finish agree on every target within `earlyStopCov`, the rest are
  // stopped. T-224's abort is kept: stopping a pass cancels its request at the model (the signal
  // goes down to the client), so a pass that is no longer needed stops being billed from then on.
  // What is measured does not change: two agreeing takeoffs give the answer, three when two disagree.
  const earlyStopCov = opts.earlyStopCov ?? 0.15
  const allPasses: PassMeasurement[][] = []
  // T-204: how many passes failed outright, and the last failure (to say what kind it was)
  let failedPasses = 0
  let lastPassError: unknown
  await new Promise<void>((resolve) => {
    if (passes <= 0) return resolve()
    const controllers = Array.from({ length: passes }, () => new AbortController())
    let settled = 0
    let stopped = false
    for (let passIndex = 0; passIndex < passes; passIndex++) {
      const t0 = Date.now()
      runPass(passIndex, controllers[passIndex]!.signal)
        .then((pass) => {
          if (stopped) return
          allPasses.push(pass)
          opts.passTimingsMs?.push(Date.now() - t0)
          if (allPasses.length >= 2 && allPasses.length < passes && passesAgree(allPasses, targets, referenceTable, earlyStopCov)) {
            stopped = true
            for (const c of controllers) c.abort()
            console.log(`[Measurement] Early stop: ${allPasses.length} passes agree within CoV ${earlyStopCov}`)
            resolve()
          }
        })
        .catch((error) => {
          if (!stopped) {
            console.error(`[Measurement] Pass ${passIndex + 1} failed:`, error)
            failedPasses += 1
            lastPassError = error
          }
        })
        .finally(() => {
          settled += 1
          if (settled === passes) resolve()
        })
    }
  })

  // T-204: every pass failed, so the photos were not measured at all
  if (allPasses.length === 0 && failedPasses > 0) opts.onAllPassesFailed?.(lastPassError)

  const results: MeasuredQuantity[] = []
  for (const target of targets) {
    const { rawPasses, referencesUsed } = usablePasses(allPasses, target, referenceTable)

    if (rawPasses.length === 0) continue // leave to the envelope fallback

    const values = rawPasses.map((p) => p.value)
    const stats = computeEnsembleStats(values)
    const refNote =
      referencesUsed.length > 0
        ? `, anchored to ${mostCommon(referencesUsed).replace(/_/g, ' ')}`
        : ''
    // T-225 (B1): what was measured, when the price line says what it is charged on
    const chargedNote = chargedOnNote(target.chargedOn)

    results.push({
      signalKey: target.signalKey,
      value: stats.median,
      confidence: stats.confidence,
      cov: stats.cov,
      passesUsed: values.length,
      evidence: `Measured across ${values.length} independent pass${values.length === 1 ? '' : 'es'} (spread ±${stats.spreadPct}%)${refNote}${chargedNote}`,
      rawPasses,
      band: {
        low: Math.round(stats.median * (1 - stats.cov) * 10) / 10,
        high: Math.round(stats.median * (1 + stats.cov) * 10) / 10,
      },
      basis: 'measured',
    })
  }

  return results
}

// ─────────────────────────────────────────────────────────────────────────────
// M4 — Adjudication (T-119)
// ─────────────────────────────────────────────────────────────────────────────

export interface AdjudicationResult {
  finalValue: number
  lowValue: number
  highValue: number
  /** One-sentence resolution of what the passes included/excluded */
  scopeResolution: string
}

/**
 * T-224: the senior review is NOT called unless a deployment switches it on.
 *
 * The owner's decision, 1 Dec 2026, on this ticket's measurements:
 *   - on real photos the review, at the setting it had, took longer than its 30-second cap in 8 of
 *     12 tries: its request was cancelled and its answer discarded, after about 30 seconds of the
 *     customer's wait and about nine cents that no quote's own record showed;
 *   - when it does answer, it measures a different thing from the passes it reviews: the passes
 *     measure the whole wall (width × height), the review takes the windows and doors off (about a
 *     fifth less on house fronts drawn to scale, where the true size is known). So a reviewed quote
 *     and an unreviewed one priced the same wall differently.
 * With it off every quote is measured one way: the passes' median, which is what an unreviewed
 * quote always used, and a quantity whose passes disagree is still put to the customer to confirm
 * (the quality gate), as before.
 *
 * Nothing of the review is removed: `decideAdjudication`, `adjudicateMeasurements` (one request
 * for every quantity that needs one, A5) and the cap stay, and the worker setting
 * `SENIOR_REVIEW=on` brings it back as it was. WHICH wall a business's rate is for (whole, or less
 * openings) is to come from its configuration, in a later ticket (Docs/CHANGELOG.md, T-224,
 * "Follow-ups"); the review should come back with that, not before.
 */
export const SENIOR_REVIEW_DEFAULT: boolean = false

export function seniorReviewOn(env: { SENIOR_REVIEW?: string } = {}): boolean {
  const set = (env.SENIOR_REVIEW ?? '').trim().toLowerCase()
  if (set === 'on') return true
  if (set === 'off') return false
  return SENIOR_REVIEW_DEFAULT
}

/**
 * T-225 (B3): is the senior review asked about THIS quantity?
 *
 * T-224 switched the review off because, told nothing, it measured a different wall from the passes
 * it reviewed. Since T-225 a price line can say what it is charged on, and the review is told the
 * same thing as the passes. So the question was put again, on fronts drawn to scale
 * (scripts/hardcore-test/truth-t225.mts, 13 fronts): does the review, at the lower thinking setting
 * that answers inside its 30 seconds, make the figure closer to the TRUE size of the wall being
 * priced, on the measurements the product would send it (passes that disagree, or one usable pass)?
 * The answer is kept per setting below, with its numbers in Docs/07-measurement-engine.md.
 *
 *   - a line with NO setting: never (T-224's decision stands: the review cannot know which wall);
 *   - charged on the WHOLE of it: never. Of 26 measurements the product would have sent it 4; it
 *     was closer on none and further on one (one answer 63% out). The passes alone are within 4%
 *     (median) of the true whole wall;
 *   - charged on it LESS what the business takes off: YES, as a second opinion when the passes
 *     DISAGREE or only one was usable. Of 50 measurements the product would have sent it 5: it was
 *     closer on all 5 (the passes 17% to 36% out, the review 2% to 12%), answering in 11 to 15
 *     seconds. NOT because a line is worth a lot ("high stakes"): on passes that already agree it
 *     was no closer, and now and then far out (one answer 121% out);
 *   - `SENIOR_REVIEW=on` in the worker's settings asks it for every quantity it was asked for
 *     before T-224, `off` for none.
 * The thinking setting it runs at is the registry's (`adjudication`, "medium" since T-225: at the
 * old setting 8 of 12 reviews of real photos ran past the 30-second cap and were thrown away).
 */
export const SENIOR_REVIEW_BY_SETTING: Record<'none' | 'whole' | 'less', boolean> = {
  none: SENIOR_REVIEW_DEFAULT,
  whole: false,
  less: true,
}

export function seniorReviewFor(env: { SENIOR_REVIEW?: string } = {}, chargedOn?: ChargedOn, reason?: AdjudicationDecision['reason']): boolean {
  const set = (env.SENIOR_REVIEW ?? '').trim().toLowerCase()
  if (set === 'on') return true
  if (set === 'off') return false
  // a second opinion on a measurement in doubt, never a second measurement of one the passes agree on
  if (reason === 'high_stakes') return false
  return SENIOR_REVIEW_BY_SETTING[chargedOn?.basis ?? 'none']
}

/**
 * Provisional line value (currency units) at which agreeing measurements still
 * get a senior review. Was 1000, which sent almost every exterior painting job
 * to the slowest call in the pipeline (40–60 s) even when the passes agreed.
 * Disagreement and single-pass evidence always escalate, whatever the value.
 */
export const DEFAULT_ADJUDICATION_VALUE_THRESHOLD = 2500

export interface AdjudicationDecision {
  shouldAdjudicate: boolean
  reason?: 'high_variance' | 'single_pass' | 'high_stakes'
}

/**
 * Stakes-based routing (pure, testable): escalate to the senior model when
 * the ensemble disagrees, evidence is thin, or real money rides on the number.
 */
export function decideAdjudication(opts: {
  cov: number
  passesUsed: number
  provisionalValue: number
  covThreshold?: number
  valueThreshold?: number
}): AdjudicationDecision {
  const covThreshold = opts.covThreshold ?? 0.15
  const valueThreshold = opts.valueThreshold ?? DEFAULT_ADJUDICATION_VALUE_THRESHOLD

  if (opts.passesUsed < 2) return { shouldAdjudicate: true, reason: 'single_pass' }
  if (opts.cov > covThreshold) return { shouldAdjudicate: true, reason: 'high_variance' }
  if (opts.provisionalValue >= valueThreshold) {
    return { shouldAdjudicate: true, reason: 'high_stakes' }
  }
  return { shouldAdjudicate: false }
}

const ADJUDICATION_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    finalValue: { type: 'number' },
    lowValue: { type: 'number' },
    highValue: { type: 'number' },
    scopeResolution: { type: 'string' },
  },
  required: ['finalValue', 'lowValue', 'highValue', 'scopeResolution'],
}

const ADJUDICATION_SYSTEM_PROMPT = `You are a SENIOR quantity surveyor reviewing junior surveyors' photo-based takeoffs before a quote goes to a client.

Your job is NOT to average their numbers. It is to resolve WHY they differ:
- Did they measure different scopes? (one included the garage, another did not)
- Did one mis-identify the reference object or its size?
- Is part of the target simply not visible in the photos?

Protocol:
1. Re-examine the photos yourself against the target definition.
2. Determine the CORRECT scope for the target as described.
3. Produce your final measurement with an honest low–high band
   (what the value could plausibly be given what the photos show).
4. scopeResolution: ONE sentence stating what you included/excluded and why
   the juniors differed. This appears in the audit trail.
5. When the customer's answers about the job are given, THEY define the scope.
   Measure only what the customer asked for, even if more is visible in the
   photos (e.g. other elevations or rooms they did not ask about).
Keep all prose minimal — the numbers and the scope sentence are what matter.`

/**
 * Wall-time cap on one senior review. Reviews took 80–108 s on the
 * disagreement path; past the cap the quote falls back to the pass median,
 * which the customer is asked to confirm anyway. Env: ADJUDICATION_TIMEOUT_MS.
 */
export const DEFAULT_ADJUDICATION_TIMEOUT_MS = 30_000

/**
 * Run senior-model adjudication over disagreeing/thin/high-stakes measurements.
 * `run` is injectable for tests. Failure or timeout returns null, so the
 * caller keeps the ensemble median — never blocks the quote.
 */
export async function adjudicateMeasurement(opts: {
  adjudicator: AiClient | null
  images: Array<{ mimeType: string; base64: string }>
  target: MeasurementTarget
  measured: MeasuredQuantity
  /** The customer's answers, one line each (formatScopeAnswers) */
  customerScope?: string[]
  /** Abort and fall back after this many ms (default 30 s; 0 = no cap) */
  timeoutMs?: number
  run?: (signal: AbortSignal) => Promise<AdjudicationResult>
}): Promise<MeasuredQuantity | null> {
  const { adjudicator, images, target, measured } = opts
  const timeoutMs = opts.timeoutMs ?? DEFAULT_ADJUDICATION_TIMEOUT_MS
  const scopeBlock =
    opts.customerScope && opts.customerScope.length > 0
      ? `\n\nThe customer's answers about this job (they define the scope):\n${fenceCustomerText(opts.customerScope.join('\n'))}`
      : ''

  const defaultRun = async (signal: AbortSignal): Promise<AdjudicationResult> => {
    if (!adjudicator) throw new Error('No adjudicator model configured')
    const passSummaries = measured.rawPasses.map((p, i) => juniorLine(p, i, target.unit, target.chargedOn)).join('\n')

    return adjudicator.generateWithImagesAndSchema<AdjudicationResult>(
      `Target: "${target.signalKey}" (unit: ${target.unit}) — ${target.description}${chargedOnForReview(target.chargedOn)}

Junior takeoffs to review:
${passSummaries}${scopeBlock}

Re-examine the photos, resolve the scope, and produce your final measurement.`,
      images,
      ADJUDICATION_SCHEMA,
      ADJUDICATION_SYSTEM_PROMPT,
      { temperature: 0.2, maxOutputTokens: 16384, signal }
    )
  }

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const run = opts.run ?? defaultRun
    const pending = run(controller.signal)
    const result =
      timeoutMs > 0
        ? await Promise.race([
            pending,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                controller.abort()
                reject(new AdjudicationTimeoutError(timeoutMs))
              }, timeoutMs)
            }),
          ])
        : await pending
    return adjudicatedQuantity(result, target, measured)
  } catch (error) {
    if (error instanceof AdjudicationTimeoutError) {
      console.warn(`[Measurement] Adjudication of ${target.signalKey} exceeded ${timeoutMs} ms; keeping the pass median`)
    } else {
      console.error('[Measurement] Adjudication failed:', error)
    }
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** A senior answer as a measured quantity; null when the answer is not a usable number */
function adjudicatedQuantity(result: AdjudicationResult, target: MeasurementTarget, measured: MeasuredQuantity): MeasuredQuantity | null {
  if (!Number.isFinite(result.finalValue) || result.finalValue <= 0) return null

  // Measured semantics preserved: confidence derives from the adjudicator's
  // own band width, not a self-reported score
  const low = Math.min(result.lowValue, result.finalValue)
  const high = Math.max(result.highValue, result.finalValue)
  const halfSpread = result.finalValue > 0 ? (high - low) / 2 / result.finalValue : 1
  const confidence =
    halfSpread <= 0.08 ? 0.9 : halfSpread <= 0.15 ? 0.8 : halfSpread <= 0.3 ? 0.65 : 0.45

  return {
    signalKey: target.signalKey,
    value: Math.round(result.finalValue * 10) / 10,
    confidence,
    cov: Math.round(halfSpread * 1000) / 1000,
    passesUsed: measured.passesUsed,
    evidence: `Senior review of ${measured.passesUsed} takeoff${measured.passesUsed === 1 ? '' : 's'}: ${result.scopeResolution} (plausible ${low}-${high} ${target.unit})${chargedOnNote(target.chargedOn)}`,
    rawPasses: measured.rawPasses,
    band: { low: Math.round(low * 10) / 10, high: Math.round(high * 10) / 10 },
    basis: 'adjudicated',
  }
}

/** One junior takeoff, as the senior reads it (the same line for one target and for several) */
const juniorLine = (p: { value: number; entry: PassMeasurement }, i: number, unit: string, chargedOn?: ChargedOn) =>
  `Junior ${i + 1}: ${p.value} ${unit}` +
  (p.entry.referenceObject
    ? ` (anchored to ${p.entry.referenceObject}, ${p.entry.widthInRefUnits ?? '?'}×${p.entry.heightInRefUnits ?? '?'} ref units${chargedOn?.basis === 'less' ? `, ${Math.round(deductedShareOf(p.entry) * 100)}% of the outline taken off` : ''})`
    : ' (direct estimate)') +
  (p.entry.reasoning ? ` — "${p.entry.reasoning}"` : '')

/**
 * T-225 (B1): what the senior is told about a target that has a "charged on" setting, so that the
 * review measures the same thing as the passes it reviews (T-224 found that, told nothing, the
 * review took openings off while the passes measured the whole outline). Nothing for a target
 * with no setting.
 */
export function chargedOnForReview(chargedOn: ChargedOn | undefined): string {
  if (!chargedOn) return ''
  return chargedOn.basis === 'whole'
    ? `\nThis quantity is CHARGED ON THE WHOLE OF IT: the full outline, with NOTHING taken off for anything set into it or standing in front of it. Your final value is the whole.`
    : `\nThis quantity is CHARGED ON IT LESS: ${chargedOn.less}. Your final value is the full outline with those taken off, and nothing else taken off.`
}

const ADJUDICATION_BATCH_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          targetKey: { type: 'string' },
          finalValue: { type: 'number' },
          lowValue: { type: 'number' },
          highValue: { type: 'number' },
          scopeResolution: { type: 'string' },
        },
        required: ['targetKey', 'finalValue', 'lowValue', 'highValue', 'scopeResolution'],
      },
    },
  },
  required: ['results'],
}

export interface AdjudicationItem {
  target: MeasurementTarget
  measured: MeasuredQuantity
}

/**
 * The cap on one senior review of several quantities. One review of two or more has more to
 * answer than a review of one, so it is given half as long again; a review of one keeps the cap it
 * always had. Past the cap every quantity keeps its pass median, as a single review's does.
 */
export const adjudicationBatchTimeoutMs = (baseMs: number, targets: number): number => (targets > 1 && baseMs > 0 ? Math.round(baseMs * 1.5) : baseMs)

/**
 * T-224 (A5): ONE senior review for every quantity that needs one.
 *
 * Until T-224 each quantity was sent to the senior model in a request of its own, every one with
 * the same photos: two quantities paid for the photos twice. Now they go in one request: the same
 * photos, the same instructions (the system prompt is the one above, unchanged), the same lines
 * for each junior takeoff, and one answer per quantity. A request for ONE quantity is exactly the
 * request it was before (`adjudicateMeasurement`), so the common case does not change at all.
 *
 * Gives each quantity's adjudicated value, or null where the review failed, timed out or gave no
 * usable number for it: the caller keeps the pass median there, as before. Never throws.
 */
export async function adjudicateMeasurements(opts: {
  adjudicator: AiClient | null
  images: Array<{ mimeType: string; base64: string }>
  items: AdjudicationItem[]
  customerScope?: string[]
  /** The cap of a review of one quantity (default 30 s; 0 = no cap); several get `adjudicationBatchTimeoutMs` */
  timeoutMs?: number
  /** For tests: the single review, and the review of several */
  runOne?: (signal: AbortSignal) => Promise<AdjudicationResult>
  runMany?: (signal: AbortSignal) => Promise<{ results: Array<AdjudicationResult & { targetKey: string }> }>
}): Promise<Map<string, MeasuredQuantity | null>> {
  const out = new Map<string, MeasuredQuantity | null>()
  const { adjudicator, images, items } = opts
  if (items.length === 0) return out
  const baseMs = opts.timeoutMs ?? DEFAULT_ADJUDICATION_TIMEOUT_MS
  if (items.length === 1) {
    const only = items[0]!
    out.set(only.target.signalKey, await adjudicateMeasurement({ adjudicator, images, target: only.target, measured: only.measured, customerScope: opts.customerScope, timeoutMs: baseMs, run: opts.runOne }))
    return out
  }

  for (const item of items) out.set(item.target.signalKey, null)
  const timeoutMs = adjudicationBatchTimeoutMs(baseMs, items.length)
  const scopeBlock =
    opts.customerScope && opts.customerScope.length > 0
      ? `\n\nThe customer's answers about this job (they define the scope):\n${fenceCustomerText(opts.customerScope.join('\n'))}`
      : ''
  const defaultRun = async (signal: AbortSignal) => {
    if (!adjudicator) throw new Error('No adjudicator model configured')
    const blocks = items
      .map(
        ({ target, measured }) =>
          `Target: "${target.signalKey}" (unit: ${target.unit}) — ${target.description}${chargedOnForReview(target.chargedOn)}\n\nJunior takeoffs to review:\n${measured.rawPasses.map((p, i) => juniorLine(p, i, target.unit, target.chargedOn)).join('\n')}`
      )
      .join('\n\n')
    return adjudicator.generateWithImagesAndSchema<{ results: Array<AdjudicationResult & { targetKey: string }> }>(
      `There are ${items.length} targets to review, each with its own junior takeoffs.\n\n${blocks}${scopeBlock}\n\nRe-examine the photos, resolve the scope of each target, and produce your final measurement for each. Return one entry per target, with its targetKey exactly as written above.`,
      images,
      ADJUDICATION_BATCH_SCHEMA,
      ADJUDICATION_SYSTEM_PROMPT,
      { temperature: 0.2, maxOutputTokens: 16384, signal }
    )
  }

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const pending = (opts.runMany ?? defaultRun)(controller.signal)
    const answer =
      timeoutMs > 0
        ? await Promise.race([
            pending,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                controller.abort()
                reject(new AdjudicationTimeoutError(timeoutMs))
              }, timeoutMs)
            }),
          ])
        : await pending
    for (const result of Array.isArray(answer?.results) ? answer.results : []) {
      const item = items.find((it) => it.target.signalKey === result?.targetKey)
      // an answer for a quantity that was not asked about is ignored; the first answer for one stands
      if (!item || out.get(item.target.signalKey)) continue
      out.set(item.target.signalKey, adjudicatedQuantity(result, item.target, item.measured))
    }
  } catch (error) {
    if (error instanceof AdjudicationTimeoutError) {
      console.warn(`[Measurement] Adjudication of ${items.length} quantities exceeded ${timeoutMs} ms; keeping the pass medians`)
    } else {
      console.error('[Measurement] Adjudication failed:', error)
    }
  } finally {
    if (timer) clearTimeout(timer)
  }
  return out
}

export class AdjudicationTimeoutError extends Error {
  constructor(public readonly timeoutMs: number) {
    super(`Adjudication timed out after ${timeoutMs} ms`)
    this.name = 'AdjudicationTimeoutError'
  }
}

/** Each pass's usable value for one target, anchored to the region's reference sizes. */
function usablePasses(
  allPasses: PassMeasurement[][],
  target: MeasurementTarget,
  referenceTable: ReferenceObject[]
): { rawPasses: Array<{ value: number; entry: PassMeasurement }>; referencesUsed: string[] } {
  const rawPasses: Array<{ value: number; entry: PassMeasurement }> = []
  const referencesUsed: string[] = []
  for (const pass of allPasses) {
    const entry = pass.find((m) => m.targetKey === target.signalKey)
    if (!entry || entry.feasible === false) continue
    // AD-024: the region table, not the model, owns the reference size.
    // When the model names a known reference, code supplies its dimension.
    const known = entry.referenceObject
      ? referenceTable.find((r) => r.id === entry.referenceObject)
      : undefined
    const anchoredEntry = known ? { ...entry, referenceDimensionM: known.metres } : entry
    const value = computeAnchoredValue(target.unit, anchoredEntry, target.chargedOn)
    if (value !== null && value > 0) {
      rawPasses.push({ value, entry })
      if (entry.referenceObject) referencesUsed.push(entry.referenceObject)
    }
  }
  return { rawPasses, referencesUsed }
}

/** True when every target has ≥2 usable values agreeing within `maxCov`. */
export function passesAgree(
  allPasses: PassMeasurement[][],
  targets: MeasurementTarget[],
  referenceTable: ReferenceObject[],
  maxCov: number
): boolean {
  return targets.every((target) => {
    const values = usablePasses(allPasses, target, referenceTable).rawPasses.map((p) => p.value)
    return values.length >= 2 && computeEnsembleStats(values).cov <= maxCov
  })
}

function mostCommon(items: string[]): string {
  const counts = new Map<string, number>()
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0]
}
