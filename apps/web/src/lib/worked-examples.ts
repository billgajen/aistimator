/**
 * T-222 (item 18): two worked examples for a pricing review, a small job and a typical job.
 *
 * This file only chooses the ANSWERS a made-up customer gives; the price of each is worked out by
 * the worker's own pipeline (`/api/services/preview-price`, T-204), never here. The answers are
 * chosen from the service's own questions, by rule, the same for every business:
 *
 *   small     1 for every number a price is worked out from; the first option of every choice;
 *             no tick; of a menu (optional counts), 1 of the first item and nothing else
 *   typical   N for every such number; the middle option of every choice; no tick; of a menu, N
 *             of the first item and 1 each of the next two
 *
 * A quantity the customer's PHOTOS give (a count or a size measured from them) is given the same
 * way, as the size "to try" that "Test & Publish" also takes: 1 for the small job, N for the typical.
 *
 * N is not a guess about any trade. It is the smallest of 3, 5, 10, 20, 50, 100, 250 and 500 at
 * which the job's own prices come out ABOVE the minimum charge (`pickExamples`): a window
 * cleaner's typical job is more windows than a wheel refurbisher's is wheels, a price per square
 * foot needs hundreds of them, and the minimum charge is the one thing the business has told us
 * about where a small job ends. If not even the largest does it, the prices cannot pass the
 * minimum at all: BOTH examples are then at the minimum charge, and the review says so (that is
 * the service with no price line, or with a question no price reads).
 *
 * An optional extra (a count that is not part of a menu) is left empty in both: an example with
 * every extra switched on would say nothing about an ordinary job. The answers used are always
 * shown beside the total.
 *
 * Pure. Relative imports only.
 */
import type { MultiplierConfig, SuggestedField, WorkStepConfig } from '@qolumns/shared'
import { drivingQuestions, menuQuestions } from '@qolumns/shared'
import type { PreviewPrice, PreviewValues } from './pricing-preview'
import { sampleKey } from './sample-price'

/** The sizes a typical job is tried at, smallest first */
export const TYPICAL_SIZES = [3, 5, 10, 20, 50, 100, 250, 500] as const

export type ExampleKind = 'small' | 'typical'

export interface ExampleAnswers {
  kind: ExampleKind
  title: string
  values: PreviewValues
  /** The answers in words, in the questions' own order: "How many windows?: 3" */
  answers: Array<{ label: string; value: string }>
}

interface ExampleConfig {
  workSteps: readonly WorkStepConfig[]
  fields: readonly SuggestedField[]
  multipliers?: readonly MultiplierConfig[]
}

const optionText = (option: unknown): string => (typeof option === 'string' ? option : String((option as { label?: string; value?: string } | null)?.label ?? (option as { value?: string } | null)?.value ?? ''))

export function exampleAnswers(config: ExampleConfig, kind: ExampleKind, size: number = TYPICAL_SIZES[0]): ExampleAnswers {
  const driving = drivingQuestions(config)
  const menu = menuQuestions(config)
  const values: PreviewValues = {}
  const answers: ExampleAnswers['answers'] = []
  const say = (field: SuggestedField, value: string | number) => {
    values[field.fieldId] = value
    answers.push({ label: field.label || field.fieldId, value: String(value) })
  }
  for (const field of config.fields) {
    if (field.type === 'number') {
      const place = menu.indexOf(field.fieldId)
      if (place !== -1) {
        if (kind === 'small' ? place === 0 : place < 3) say(field, kind === 'small' || place > 0 ? 1 : size)
      } else if (driving.has(field.fieldId)) {
        say(field, kind === 'small' ? 1 : size)
      }
    } else if (field.type === 'dropdown' || field.type === 'radio') {
      const options = (field.options ?? []).map(optionText).filter(Boolean)
      if (options.length > 0) say(field, kind === 'small' ? options[0]! : options[Math.floor(options.length / 2)]!)
    }
  }
  // what the customer's photos give: the size to try, once for each thing measured
  const measured = new Set<string>()
  for (const step of config.workSteps) {
    const key = step.quantitySource?.type === 'ai_signal' ? step.quantitySource.signalKey : undefined
    if (!key || measured.has(key)) continue
    measured.add(key)
    const amount = kind === 'small' ? 1 : size
    values[sampleKey(key)] = amount
    answers.push({ label: `${step.name}, from the photos${step.unitLabel ? ` (${step.unitLabel})` : ''}`, value: String(amount) })
  }
  return { kind, title: kind === 'small' ? 'A small job' : 'A typical job', values, answers }
}

export interface WorkedExample extends ExampleAnswers {
  price: PreviewPrice
  /** The example came out at the minimum charge: its own prices added up to less */
  atMinimum: boolean
}

export const atMinimum = (price: Pick<PreviewPrice, 'lines'>): boolean => price.lines.some((line) => line.kind === 'minimum')

/** What the review says about the two examples together, or null */
export function examplesWarning(examples: ReadonlyArray<Pick<WorkedExample, 'atMinimum' | 'price'>>, money: (amount: number) => string): string | null {
  if (examples.length < 2 || !examples.every((example) => example.atMinimum)) return null
  const minimum = examples[0]!.price.lines.find((line) => line.kind === 'minimum')?.minimumCharge
  return `Both examples come out at your minimum charge${minimum ? ` (${money(minimum)})` : ''}. That usually means a price or a question is missing. Check that the prices above are right before you carry on.`
}

/**
 * The two examples, each priced by `price` (the real engine, asked by the caller): the small job,
 * and the typical job at the smallest size that comes out above the minimum charge. Null when the
 * engine could not be asked.
 */
export async function pickExamples(config: ExampleConfig, price: (values: PreviewValues) => Promise<PreviewPrice | null>): Promise<WorkedExample[] | null> {
  const small = exampleAnswers(config, 'small')
  const smallPrice = await price(small.values)
  if (!smallPrice) return null
  let typical: WorkedExample | null = null
  let last = ''
  for (const size of TYPICAL_SIZES) {
    const answers = exampleAnswers(config, 'typical', size)
    // a service with no number to grow gives the same answers at every size: asked once
    const key = JSON.stringify(answers.values)
    if (key === last) break
    last = key
    const priced = await price(answers.values)
    if (!priced) return null
    typical = { ...answers, price: priced, atMinimum: atMinimum(priced) }
    if (!typical.atMinimum) break
  }
  return typical ? [{ ...small, price: smallPrice, atMinimum: atMinimum(smallPrice) }, typical] : null
}
