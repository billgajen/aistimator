/**
 * T-225 (A3): no silent defaults in the worker.
 *
 * Several steps of a quote ask a model and, until now, answered for it when it
 * gave no answer: the checker returned "passed", the add-on step returned "no
 * add-ons" (which also switched off the business's own keyword triggers), the
 * wording step returned the template as if the model had written it. Nobody
 * reading the quote could tell.
 *
 * Now a step that got no answer says so. It rejects, its caller's catch (which
 * was already there) decides what the quote does, and the step is marked here.
 * The marks are stored on the quote's trace (`pricing_trace_json`, which only
 * the business's side reads), beside `wordingRepair` and `photoStageReused`.
 *
 * Nothing here changes what happens when the model answers, and nothing here
 * holds a quote: a hold is decided where it always was (ai/photo-read.ts for
 * what the photos could not give; the send-guard in quote-processor.ts).
 *
 * A mark is the step and the kind of failure. Never the provider's words, and
 * nothing of the request: an error's message can repeat both.
 */
import type { PhotoFailure } from '@qolumns/shared'
import { failureKind } from './photo-read'

/** What a quote's trace carries for each step that asked a model and got no answer */
export interface NoAnswerMarks {
  /** The checker did not finish: nothing was checked, and no "passed" row was written for it */
  checker?: { ran: false; why: PhotoFailure }
  /**
   * The wording is the template, made from the business's own configuration. No model wrote it,
   * so no model said whether the request fits the trade or doubted a stated quantity.
   */
  wordingFallback?: PhotoFailure
  /** Add-ons from the customer's note: no answer, so the business's own keyword triggers decided */
  addonDetection?: `failed:${PhotoFailure}`
  /** Add-ons the photos call for: no answer (the quote is also held: `content_json.photosUnread`) */
  photoAddonDetection?: `failed:${PhotoFailure}`
  /** Items in the photos, or their match to the catalogue: no answer (the quote is also held) */
  inventoryDetection?: `failed:${PhotoFailure}`
  /** Other services in the note: no answer, so only the business's own keywords were matched */
  crossServiceDetection?: 'keywords_only'
  /** "Potential additional work" notes: no answer, so the quote has none */
  recommendations?: 'failed'
}

export type NoAnswerStep = keyof NoAnswerMarks

const AFTER: Record<NoAnswerStep, string> = {
  checker: 'the quote goes on as priced, unchecked, and no check is recorded',
  wordingFallback: "the wording is the template from the business's own configuration",
  addonDetection: "the business's own keyword triggers decide the add-ons",
  photoAddonDetection: 'the quote is held for the business',
  inventoryDetection: 'the quote is held for the business',
  crossServiceDetection: "only the business's own keywords are matched",
  recommendations: 'the quote has no such notes',
}

/** One run's marks. One log is shared by the steps of the run; the processor stores `marks` on the trace. */
export class NoAnswerLog {
  private readonly kept: NoAnswerMarks = {}

  /** The step got no answer. `error` is read for its kind only (ai/photo-read.ts). */
  missed(step: NoAnswerStep, error: unknown): void {
    const why = failureKind(error)
    switch (step) {
      case 'checker':
        this.kept.checker = { ran: false, why }
        break
      case 'wordingFallback':
        this.kept.wordingFallback = why
        break
      case 'crossServiceDetection':
        this.kept.crossServiceDetection = 'keywords_only'
        break
      case 'recommendations':
        this.kept.recommendations = 'failed'
        break
      default:
        this.kept[step] = `failed:${why}`
    }
    // the step and the kind of failure: nothing of the request
    console.warn(`[AI] no answer for ${step} (${why}); ${AFTER[step]}`)
  }

  /** To spread onto the stored trace; empty when every step answered */
  get marks(): NoAnswerMarks {
    return { ...this.kept }
  }
}
