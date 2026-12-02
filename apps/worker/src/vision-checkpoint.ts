/**
 * T-224 (A8): what the photo-reading stage of a quote produced, kept on the quote as soon as that
 * stage ends, so a later delivery of the same job starts from pricing and wording and never pays
 * for the photos twice.
 *
 * Why: a job is put back on the queue when a model is busy on every provider (up to ten times,
 * queue-consumer.ts), and tried again after a real failure (up to three). Until T-224 each of
 * those deliveries read the photos again from the start: the signals call, the measurement passes,
 * the label reading and the senior review, although the first delivery had already been answered
 * and paid for them. The busy call is usually a LATER one (the wording, the checker), so the photo
 * work was simply thrown away.
 *
 * What is kept (`quotes.vision_stage_json`, migration 63): exactly what the stage hands to the
 * rest of the pipeline, and what it must still be answerable for:
 *   - the signals read from the photos, with the measured quantities and the labels already
 *     merged into them (the two shapes the pipeline carries);
 *   - which photo steps could not be read (the quote is still held for the business for them);
 *   - the calibration factor used for each measured quantity;
 *   - what the stage cost and how long it took, so the quote's own record of its AI spend still
 *     includes the photo work it was really charged for.
 * Nothing of the customer beyond what `signals_json` already holds for every quote.
 *
 * When it is used: only by a later run of the SAME work, which the fingerprint says: the same
 * photos in the same order, the same service, the same price lines that are measured, the same
 * facts looked for, the same answers from the customer. Anything else reads the photos again. A
 * checkpoint that cannot be read, or is of another version, is ignored: reading the photos again
 * is always correct, only dearer.
 *
 * It is removed when the quote is stored with its price (the reprice snapshot takes over from
 * there), and is never read on the reprice path, in a preview or for an added section.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiUsageEntry, ExtractedSignalsV2, PhotoFailure, PhotoStep } from '@qolumns/shared'
import type { CalibrationUsed } from './ai/measurement'
import type { ExtractedSignals } from './ai/signals'

export const VISION_CHECKPOINT_VERSION = 1

export interface VisionCheckpoint {
  version: typeof VISION_CHECKPOINT_VERSION
  fingerprint: string
  legacySignals: ExtractedSignals
  structuredSignals: ExtractedSignalsV2 | null
  /** Photo steps that could not be read (the quote is held for the business for them) */
  photoFailures: Array<{ step: PhotoStep; why: PhotoFailure }>
  measurementCalibration: CalibrationUsed[]
  /** What the stage's model calls used, by task */
  aiUsage: AiUsageEntry[]
  /** How long each part of the stage took, ms */
  stages: Record<string, number>
  measurementPassesMs: number[]
  /** How many photos were opened and read */
  imagesRead: number
  savedAt: string
}

/** What decides whether two runs read the same photos for the same purpose */
export interface VisionFingerprintParts {
  /** The photos read, in order */
  assetIds: string[]
  serviceId: string
  /** The quantities measured from the photos (signal key and unit; T-225: and what the line is charged on, when it says) */
  measured: Array<{ signalKey: string; unit: string; chargedOn?: { basis: string; less?: string } }>
  /** The facts looked for in the photos */
  expectedSignalKeys: string[]
  /** The customer's answers: they are part of what the model is told, and decide what is measured */
  answers: unknown
}

/** A short, stable name for the parts (not a secret, not a security check: only "is this the same work?") */
export function visionFingerprint(parts: VisionFingerprintParts): string {
  const text = JSON.stringify([parts.assetIds, parts.serviceId, parts.measured.map((m) => (m.chargedOn ? [m.signalKey, m.unit, m.chargedOn.basis, m.chargedOn.less ?? ''] : [m.signalKey, m.unit])), parts.expectedSignalKeys, parts.answers ?? null])
  // two 32-bit FNV-1a hashes over the text, one from each end, as 16 hex characters
  let a = 0x811c9dc5
  let b = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193)
    b = Math.imul(b ^ text.charCodeAt(text.length - 1 - i), 0x01000193)
  }
  return `v${VISION_CHECKPOINT_VERSION}-${text.length}-${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}`
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** The stored checkpoint, when it is one this run may use; else null (the photos are read again) */
export function readVisionCheckpoint(stored: unknown, fingerprint: string): VisionCheckpoint | null {
  if (!isRecord(stored)) return null
  if (stored.version !== VISION_CHECKPOINT_VERSION || stored.fingerprint !== fingerprint) return null
  const legacy = stored.legacySignals
  const structured = stored.structuredSignals
  if (!isRecord(legacy)) return null
  if (structured !== null && !(isRecord(structured) && Array.isArray(structured.signals))) return null
  if (!Array.isArray(stored.photoFailures) || !Array.isArray(stored.measurementCalibration) || !Array.isArray(stored.aiUsage)) return null
  return {
    version: VISION_CHECKPOINT_VERSION,
    fingerprint,
    // fresh copies: the processor changes signals while it merges the customer's answers
    legacySignals: structuredClone(legacy) as unknown as ExtractedSignals,
    structuredSignals: structured === null ? null : (structuredClone(structured) as unknown as ExtractedSignalsV2),
    photoFailures: (stored.photoFailures as unknown[]).filter((f): f is { step: PhotoStep; why: PhotoFailure } => isRecord(f) && typeof f.step === 'string' && typeof f.why === 'string'),
    measurementCalibration: structuredClone(stored.measurementCalibration) as CalibrationUsed[],
    aiUsage: structuredClone(stored.aiUsage) as AiUsageEntry[],
    stages: isRecord(stored.stages) ? Object.fromEntries(Object.entries(stored.stages).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]))) : {},
    measurementPassesMs: Array.isArray(stored.measurementPassesMs) ? (stored.measurementPassesMs as unknown[]).filter((n): n is number => typeof n === 'number') : [],
    imagesRead: typeof stored.imagesRead === 'number' ? stored.imagesRead : 0,
    savedAt: typeof stored.savedAt === 'string' ? stored.savedAt : '',
  }
}

/**
 * Keep the stage's results on the quote. Never throws and never fails the quote: a checkpoint that
 * could not be saved only means a later delivery reads the photos again, as before T-224.
 */
export async function saveVisionCheckpoint(supabase: SupabaseClient, quoteId: string, checkpoint: VisionCheckpoint): Promise<boolean> {
  try {
    const { error } = await supabase.from('quotes').update({ vision_stage_json: checkpoint }).eq('id', quoteId)
    if (error) {
      // the code only: nothing of the request
      console.warn(`[Processor] The photo stage's results could not be kept for a retry (${error.code ?? 'no code'})`)
      return false
    }
    return true
  } catch (unexpected) {
    console.warn(`[Processor] The photo stage's results could not be kept for a retry (${unexpected instanceof Error ? unexpected.name : 'unknown error'})`)
    return false
  }
}

/**
 * The quote is stored with its price: the checkpoint has done its work and is removed. Never
 * throws; one left behind is harmless (it is only ever read by a run of the same work).
 */
export async function clearVisionCheckpoint(supabase: SupabaseClient, quoteId: string): Promise<void> {
  try {
    await supabase.from('quotes').update({ vision_stage_json: null }).eq('id', quoteId)
  } catch {
    // left behind: harmless
  }
}
