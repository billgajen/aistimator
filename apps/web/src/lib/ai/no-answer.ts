/**
 * T-225 (A3, D2): a model gave the web app no answer, after the one second
 * try. This is the one place that says so: a log line, and an alert to the
 * owner. What the customer or the business then gets is the caller's, and it
 * is never a guess (lib/ai/ask.ts).
 *
 * The line carries the task, the failure's NAME and what was done about it.
 * Never a customer's words, name, email or phone, and never an error's
 * message (a message can carry what was sent).
 *
 * The alert never makes anybody wait: it is not awaited and finishes after
 * the response has gone (`alertInBackground`, lib/ops-alert.ts). At most one
 * an hour for each task, so a bad hour at the provider is one email per task,
 * not one per request.
 */
import type { AiTask, OpsAlertKind } from '@qolumns/shared'
import { alertInBackground } from '@/lib/ops-alert'

/**
 * The kind the owner's alert is sent as. `ai_busy` is the nearest there is today ("the AI providers
 * were busy"); the alert's own lines say what happened here and what was done.
 */
export const NO_ANSWER_ALERT_KIND: OpsAlertKind = 'ai_no_answer'

export interface NoAnswer {
  /** The tag the line is logged under, as the caller's other lines are: "ServiceMatcher", "WhatsApp intent", "Chat" */
  area: string
  task: AiTask
  /** The failure's name: TimeoutError, ModelStatus503, UnreadableAnswer… */
  why: string
  /** What was done instead of guessing, in a few plain words */
  then: string
}

/** The line as it is logged. Pure. */
export function noAnswerLine(event: NoAnswer): string {
  return `[${event.area}] no answer from the model: ${event.why}; ${event.then}`
}

/** Log it and tell the owner. Never throws, never waits. */
export function reportNoAnswer(event: NoAnswer): void {
  console.error(noAnswerLine(event))
  try {
    alertInBackground(
      { kind: NO_ANSWER_ALERT_KIND, details: { Where: `the web app, ${event.task}`, 'What failed': `no answer from the model (${event.why})`, 'What was done': event.then } },
      { claimAs: `ai_no_answer:${event.task}` }
    )
  } catch {
    /* an alert never fails its caller; the line above is already logged */
  }
}
