/**
 * T-223 (A1): which price lines a service is priced from. ONE answer, for the worker that prices a
 * request, the preview, the form's "at least one of", the review screens, the help and Murph.
 *
 * A service's price lines are saved in two places: on the service itself (`services.work_steps`)
 * and inside its pricing rules (`service_pricing_rules.rules_json.workSteps`). The editor writes
 * both. The rule:
 *
 *   - the service's OWN saved lines are used whenever it has any;
 *   - the rules' lines are the fallback, for a service with none of its own. An empty list counts
 *     as none.
 *
 * Before this the worker wrote `service.work_steps || rules.workSteps`. An empty list is truthy
 * in JavaScript, so a service whose own list was empty was priced from NO lines even when its
 * rules held them (the 30 Nov 2026 review, finding 8), and other places chose the other way round.
 *
 * Pure. No trade, service name or price is known here.
 */
export function pricedStepsOf<T>(serviceSteps: readonly T[] | null | undefined, rulesSteps: readonly T[] | null | undefined): T[] {
  if (Array.isArray(serviceSteps) && serviceSteps.length > 0) return serviceSteps as T[]
  return Array.isArray(rulesSteps) ? (rulesSteps as T[]) : []
}

/**
 * The same answer for a service read with its rules beside it
 * (`service:services (work_steps, rules:service_pricing_rules (rules_json))`). The database
 * client hands the rules back as one row or as a list of one, so both are read.
 */
export function pricedStepsOfService<T>(service: { work_steps?: readonly T[] | null; rules?: unknown } | null | undefined): T[] {
  if (!service) return []
  const row = (Array.isArray(service.rules) ? service.rules[0] : service.rules) as { rules_json?: { workSteps?: readonly T[] | null } | null } | null | undefined
  return pricedStepsOf(service.work_steps, row?.rules_json?.workSteps)
}
