/**
 * T-216: the guided first setup. Pure.
 *
 * A business sets her up step by step, and only then switches her on. Where it has got to is
 * kept (assistant_settings.setup_json), so it can leave and come back to the same step. The setup
 * is over when its last step switches her on. A business that had her on before the setup
 * existed is already set up: it is never sent back through it, and is shown a way to teach her
 * instead.
 *
 * Once on, she stays on until the business turns her off. Turning her off does not undo the setup.
 */
import { ASSISTANT_SETUP_STEPS, type AssistantSetupStep } from '@qolumns/shared'

export interface SetupRow {
  enabled?: boolean | null
  setup_json?: unknown
  setup_done_at?: string | null
}

export interface SetupState {
  /** The setup is finished: the page is the two tabs */
  done: boolean
  /** The step the business is on (the first, until it starts) */
  step: AssistantSetupStep
  /** 1-based, and how many there are */
  number: number
  of: number
  /** The business said it has no website, document or notes */
  none: boolean
}

export const isSetupStep = (value: unknown): value is AssistantSetupStep => (ASSISTANT_SETUP_STEPS as readonly unknown[]).includes(value)

export const stepNumber = (step: AssistantSetupStep): number => ASSISTANT_SETUP_STEPS.indexOf(step) + 1

export function setupOf(row: SetupRow | null | undefined): SetupState {
  const saved = (typeof row?.setup_json === 'object' && row?.setup_json !== null ? row.setup_json : {}) as { step?: unknown; none?: unknown }
  const step = isSetupStep(saved.step) ? saved.step : ASSISTANT_SETUP_STEPS[0]
  return {
    // she was switched on at the last step; or she was on before there was a setup
    done: Boolean(row?.setup_done_at) || row?.enabled === true,
    step,
    number: stepNumber(step),
    of: ASSISTANT_SETUP_STEPS.length,
    none: saved.none === true,
  }
}

export const stepAfter = (step: AssistantSetupStep): AssistantSetupStep => ASSISTANT_SETUP_STEPS[Math.min(stepNumber(step), ASSISTANT_SETUP_STEPS.length - 1)]!
export const stepBefore = (step: AssistantSetupStep): AssistantSetupStep => ASSISTANT_SETUP_STEPS[Math.max(stepNumber(step) - 2, 0)]!

/**
 * May the business leave "What she knows"? A website that was read, a document that was read, or
 * notes is enough; so is saying "I have none of these", which carries on with its services only.
 */
export function knowsIsEnough(k: { sourcesRead: number; notes: string | null | undefined; none: boolean }): boolean {
  return k.none || k.sourcesRead > 0 || Boolean(k.notes?.trim())
}

/** What the page sends to save its place: checked, and nothing else is taken from it */
export function checkSetup(input: { setupStep?: unknown; setupNone?: unknown }, now: SetupState): { ok: true; setup: { step: AssistantSetupStep; none: boolean } | null } | { ok: false; message: string } {
  if (input.setupStep === undefined && input.setupNone === undefined) return { ok: true, setup: null }
  if (input.setupStep !== undefined && !isSetupStep(input.setupStep)) return { ok: false, message: 'That is not a step of the setup.' }
  if (input.setupNone !== undefined && typeof input.setupNone !== 'boolean') return { ok: false, message: 'That could not be saved.' }
  return { ok: true, setup: { step: (input.setupStep as AssistantSetupStep | undefined) ?? now.step, none: (input.setupNone as boolean | undefined) ?? now.none } }
}
