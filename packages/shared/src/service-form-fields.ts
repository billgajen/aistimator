/**
 * T-223 (A4): the questions that belong to one service's form. ONE rule, for the request form,
 * the web app's check of a request, Murph, and the worker that maps a customer's answers.
 *
 * A business's questions are saved in rows of `widget_configs`: one row per service, and one
 * shared row (no service) whose questions apply to every service unless a question names one.
 * A service's form is its own questions, then the shared ones that apply to it; where both
 * hold a question with the same id, the service's own is used.
 *
 * Until T-223 the worker read the service's row OR the shared row, never both, so a shared
 * question's link to a price (`mapsToSignal`) and its wording were lost for any service that
 * also had questions of its own (the 30 Nov 2026 review).
 *
 * Pure.
 */
export interface FormFieldsRow<F> {
  service_id: string | null
  config_json: { fields?: F[] | null } | null
}

export function formFieldsOfService<F extends { fieldId: string }>(rows: ReadonlyArray<FormFieldsRow<F>>, serviceId: string): F[] {
  const own = rows.find((row) => row.service_id === serviceId)?.config_json?.fields ?? []
  const shared = (rows.find((row) => row.service_id === null)?.config_json?.fields ?? []).filter((field) => {
    const scope = (field as { serviceId?: string | null }).serviceId
    return !scope || scope === serviceId
  })
  const seen = new Set<string>()
  // the service's own questions first: they are the ones its prices are worked out from
  return [...own, ...shared].filter((field) => (seen.has(field.fieldId) ? false : (seen.add(field.fieldId), true)))
}
