/**
 * T-214: a service's "Typical job", as the service editor sends it: for each number question, the
 * amount of a typical job ("400" square feet). It is what the assistant's typical price is worked
 * out from, by the pricing engine, when a service is priced per unit (the smallest job would be
 * one unit, and a price for that would mislead). Pure and client-safe.
 */
export interface TypicalAnswer {
  fieldId: string
  value: number
}

/** What is stored: number answers above zero, one a question. Null when none is left (the column is then empty). */
export function cleanTypicalJob(raw: unknown): TypicalAnswer[] | null {
  if (!Array.isArray(raw)) return null
  const out: TypicalAnswer[] = []
  for (const item of raw.slice(0, 40)) {
    const entry = item as { fieldId?: unknown; value?: unknown } | null
    const id = typeof entry?.fieldId === 'string' ? entry.fieldId.trim().slice(0, 120) : ''
    const n = typeof entry?.value === 'number' ? entry.value : typeof entry?.value === 'string' && entry.value.trim() ? Number(entry.value.replace(/,/g, '')) : NaN
    if (!id || !Number.isFinite(n) || n <= 0 || n > 1_000_000 || out.some((a) => a.fieldId === id)) continue
    out.push({ fieldId: id, value: n })
  }
  return out.length > 0 ? out : null
}
