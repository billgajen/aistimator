/**
 * T-123 measurement memory: a quantity the BUSINESS confirmed is a calibration
 * example (what the AI measured vs what the business says is true).
 *
 * T-223 (A3): the business's own confirmation only (its answers on site, in
 * the app). Until T-223 a customer's answer on the public estimate page was
 * recorded here too, under the same name, so anyone could teach a business's
 * later estimates to come out at half or double (the 30 Nov 2026 review,
 * finding 3). The public route no longer calls this; a customer's answer is
 * used for that customer's own estimate and nothing else. Rows are written
 * as 'business'; the worker learns from those (and 'amendment') alone.
 * A test request and the demo business teach nothing.
 * Fire-and-forget: failures never affect the confirmation flow.
 */

import type { createAdminClient } from '@/lib/supabase/server'

export async function recordMeasurementExamples(
  supabase: ReturnType<typeof createAdminClient>,
  quote: {
    tenant_id: string
    service_id: string
    clarification_questions_json: unknown
    signals_json: unknown
    /** T-153: a visitor's demo answers never become the demo business's calibration */
    is_demo?: boolean | null
    /** T-223: a test request is not a real job */
    is_test?: boolean | null
  },
  answers: Array<{ questionId: string; answer: string }>
): Promise<void> {
  if (quote.is_demo || quote.is_test) return
  try {
    const questions = (quote.clarification_questions_json || []) as Array<{ id: string; targetSignalKey: string }>
    const signals = ((quote.signals_json as { signals?: Array<{ key: string; value: unknown }> } | null)?.signals) || []
    const examples = answers
      .map((answer) => {
        const question = questions.find((q) => q.id === answer.questionId)
        if (!question?.targetSignalKey) return null
        const signal = signals.find((s) => s.key === question.targetSignalKey)
        const measured = Number(String(signal?.value ?? '').replace(/,/g, ''))
        const confirmed = Number(String(answer.answer).replace(/,/g, ''))
        if (!Number.isFinite(measured) || measured <= 0) return null
        if (!Number.isFinite(confirmed) || confirmed <= 0) return null
        return {
          tenant_id: quote.tenant_id,
          service_id: quote.service_id,
          signal_key: question.targetSignalKey,
          measured_value: measured,
          confirmed_value: confirmed,
          // T-223 (A3): confirmed by the signed-in business (migration 62 allows the value)
          source: 'business' as const,
        }
      })
      .filter((e): e is NonNullable<typeof e> => e !== null)

    if (examples.length > 0) {
      const { error } = await supabase.from('measurement_examples').insert(examples)
      if (error) console.error('[MeasurementMemory] Failed to store examples:', error.message)
      else console.log(`[MeasurementMemory] Stored ${examples.length} example(s)`)
    }
  } catch (memoryError) {
    console.error('[MeasurementMemory] Capture failed:', memoryError)
  }
}
