/**
 * T-222: every question a service asks, wherever it is kept. A service's questions live in up to
 * three places: the editor's own list (`draft_config.suggestedFields`), the service's own row of
 * the form's settings, and the business-wide row of the form's settings (a question there applies
 * to every service, or to the one service it names). The rule "a price line's question must exist"
 * has to look in all three, or a line whose question is in the business-wide row would be called
 * broken. Pure.
 */
import type { MatchField } from '@qolumns/shared'

type FormField = MatchField & { serviceId?: string | null }

export interface FormRows {
  /** The service's own row: `widget_configs.config_json.fields` where `service_id` is the service */
  own?: readonly FormField[] | null
  /** The business-wide row: `service_id` is null */
  shared?: readonly FormField[] | null
}

/** One list, each question once (the first place it is found wins: the editor's, the service's own, the business-wide) */
export function questionsOf(serviceId: string | null, draftFields: readonly MatchField[] | null | undefined, form: FormRows): MatchField[] {
  const out: MatchField[] = []
  const seen = new Set<string>()
  const take = (fields: readonly FormField[] | null | undefined, only?: (field: FormField) => boolean) => {
    for (const field of fields ?? []) {
      if (!field?.fieldId || seen.has(field.fieldId) || (only && !only(field))) continue
      seen.add(field.fieldId)
      out.push(field)
    }
  }
  take(draftFields)
  take(form.own)
  take(form.shared, (field) => !field.serviceId || field.serviceId === serviceId)
  return out
}
