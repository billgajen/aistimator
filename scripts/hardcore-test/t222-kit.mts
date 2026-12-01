// T-222: what verify-t222 (the stand-in) and verify-t222live (the real model) share. Local stack
// only. Nothing here is any business's data: the two "cases" are made-up price lists in the shape
// of the two services that were saved wrong on production on 30 Nov 2026.
import { h } from './t201/harness.mts'

const { app, http } = h
export type Json = Record<string, unknown>
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Per window, per door outside and inside, and a minimum */
export const WINDOWS_TEXT = 'We charge $4 per window. Doors are $6 each cleaned on the outside and $5 each cleaned on the inside. Minimum charge is $45.'
/** A price by size */
export const WHEELS_TEXT = 'Wheel refurbishment is priced per wheel, by wheel size: up to 17 inch is $60 per wheel, 18 inch and over is $75 per wheel. Minimum charge $60.'

/** A 60-line price list, in three headed sections of twenty */
export function sixtyLines(): string {
  const section = (title: string, from: number) => `${title}\n${Array.from({ length: 20 }, (_, i) => `Item ${from + i}: $${10 + from + i} each`).join('\n')}`
  return `All prices are per item.\n\n${section('Seating', 1)}\n\n${section('Tables', 21)}\n\n${section('Decor', 41)}`
}

export interface JobView {
  id: string
  kind: string
  status: 'queued' | 'working' | 'done' | 'failed'
  result: Json | null
  error: { code: string; message: string } | null
}

/** Start a setup job at one of the six routes; the answer is the job (202) or the route's refusal */
export async function startJob(cookie: Record<string, string>, route: string, body: Json): Promise<{ status: number; job: JobView | null; json: Json | null }> {
  const res = await http('POST', `${app}/api/services/ai-draft${route}`, { headers: cookie, body })
  return { status: res.status, job: ((res.json as { job?: JobView } | null)?.job ?? null) as JobView | null, json: res.json as Json | null }
}

/** Ask for a job's state every two seconds, as the page does, until it is over */
export async function waitForJob(cookie: Record<string, string>, jobId: string, seconds = 240): Promise<{ job: JobView; ms: number; asks: number }> {
  const started = Date.now()
  let job: JobView | null = null
  let asks = 0
  while (Date.now() - started < seconds * 1000) {
    const res = await http('GET', `${app}/api/setup-jobs/${jobId}`, { headers: cookie })
    asks++
    job = ((res.json as { job?: JobView } | null)?.job ?? null) as JobView | null
    if (job && (job.status === 'done' || job.status === 'failed')) return { job, ms: Date.now() - started, asks }
    await sleep(2000)
  }
  return { job: job ?? { id: jobId, kind: '', status: 'working', result: null, error: null }, ms: Date.now() - started, asks }
}

export async function runJob(cookie: Record<string, string>, route: string, body: Json, seconds = 240) {
  const started = Date.now()
  const begun = await startJob(cookie, route, { requestKey: `req_${h.shortId()}${h.shortId()}${h.shortId()}`, ...body })
  const answeredInMs = Date.now() - started
  if (!begun.job) return { begun, answeredInMs, job: null as JobView | null, ms: Date.now() - started }
  const waited = await waitForJob(cookie, begun.job.id, seconds)
  return { begun, answeredInMs, job: waited.job, ms: Date.now() - started }
}

interface Compiled {
  updatedConfig: { pricing: { baseFee: number; minimumCharge: number; workSteps: Array<Json & { id: string; name: string; defaultCost: number }> }; suggestedFields: Array<Json & { fieldId: string; label: string; type: string; required?: boolean }>; expectedSignals: unknown[]; scope: Json; media: Json }
  addons: unknown[]
  multipliers: unknown[]
  ambiguities: string[]
  problems: Array<{ kind: string; message: string }>
  madeRequired: Array<{ fieldId: string }>
  menu: string[]
  priced: boolean
  sections: number
  leftOut?: { lines: string[] }
}
export const compiled = (job: JobView | null): Compiled | null => (job?.status === 'done' ? (job.result as unknown as Compiled) : null)

/** The body POST /api/services takes for a compiled result (what setup sends) */
export function serviceBody(name: string, result: Compiled, extra: Json = {}): Json {
  const draft = result.updatedConfig
  return {
    name,
    description: `${name}, priced from what the business described.`,
    scopeIncludes: [],
    scopeExcludes: [],
    defaultAssumptions: [],
    mediaConfig: { minPhotos: 0, maxPhotos: 4, photoGuidance: null, requiredAngles: [] },
    workSteps: draft.pricing.workSteps,
    expectedSignals: draft.expectedSignals,
    pricingRules: { baseFee: draft.pricing.baseFee, minimumCharge: draft.pricing.minimumCharge, addons: result.addons, multipliers: result.multipliers, workSteps: draft.pricing.workSteps },
    draftConfig: { ...draft, media: { minPhotos: 0, maxPhotos: 4, photoGuidance: '' } },
    ...extra,
  }
}

export interface Example {
  values: Json
  total: number
  atMinimum: boolean
}

/**
 * The two worked examples of the review, priced by the worker's own pipeline (the same route the
 * page asks). The answers are chosen by the product's own rule (apps/web/src/lib/worked-examples).
 */
export async function workedExamples(cookie: Record<string, string>, name: string, result: Compiled): Promise<Example[] | null> {
  const { pickExamples } = await import('../../apps/web/src/lib/worked-examples')
  const picked = await pickExamples({ workSteps: result.updatedConfig.pricing.workSteps as never, fields: result.updatedConfig.suggestedFields as never, multipliers: result.multipliers as never }, async (values) => {
    const res = await http('POST', `${app}/api/services/preview-price`, { headers: cookie, body: { service: { ...serviceBody(name, result), suggestedFields: result.updatedConfig.suggestedFields }, values } })
    return res.ok ? (((res.json as { price?: unknown } | null)?.price ?? null) as never) : null
  })
  return picked ? picked.map((example) => ({ values: example.values as Json, total: example.price.total, atMinimum: example.atMinimum })) : null
}
