/**
 * "Describe your pricing": a business's own words compiled into the pricing
 * configuration (T-104, AD-021/AD-024). Moved here from the route (T-204) so
 * that the route, the unit tests and the live check all run the same code.
 *
 * The AI writes the configuration ONCE, at compile time. Everything after its
 * answer is code:
 *   - the same normalising every other draft path uses (../app/api/services/ai-draft/shared);
 *   - T-204: `linkPricing` ties the links the AI left loose where there is
 *     exactly one right answer (a conditional line to its question, "each
 *     additional" to the answer minus one, an optional number to "empty = 0");
 *   - T-204: `pricingChecks` flags what is still loose, for the business to
 *     see on the review: a question that changes no price line, and a line
 *     whose words say it depends on something but which nothing decides.
 *
 * Where the description is ambiguous the AI must ASK (ambiguities[]), never
 * invent a number.
 *
 * T-222: this file moved from the web app (lib/pricing-compile.ts) to the
 * shared package, because the compile now runs in the worker, as a job. And
 * what T-204 only flagged is now checked as rules (pricing-match.ts):
 *   - a question that drives a price is made required;
 *   - a factor the business mentioned that got no price comes back as an open
 *     question, never dropped (the compiler's own accounting of every
 *     instruction is read, and a question that changes no price is asked about);
 *   - a line pointing at a question that does not exist is an error on the
 *     result, and a question that changes no price must be decided;
 *   - a long price list is compiled in sections and merged here, in code.
 */
import { settleDraftPhotos } from '../photo-need'
import type { ServiceDraftConfig, AddonConfig, MultiplierConfig } from '../database.types'
import { linkPricing, pricingChecks, type PricingFlag, type LinkRepair } from '../pricing-links'
import { ensureQuantities, matchProblems, menuQuestions, openQuestionsFor, overlapNotes, requireDrivingQuestions, type MatchProblem, type OverlapNote, type RequiredChange } from '../pricing-match'
import { hasWorkingPrice } from '../working-price'
import { validateAndNormalizeDraftBulk, carryOverSignalSpecs, parseGeminiJson, normalizeWorkSteps, normalizeSuggestedFields } from './draft-normalize'
import { COMPILE_KEEPS, leftOutOf } from './left-out'
import { carryOverChargedOn } from '../charged-on'

export const COMPILE_SYSTEM_PROMPT = `You are an expert pricing engineer. A business owner describes how they charge for a service in plain language (typed text, or pasted from a price list). You compile that description into a structured pricing configuration that a deterministic rules engine executes.

CORE RULES:
1. NEVER invent prices, rates, thresholds, or percentages that the owner did not state. If a number is missing or unclear, omit that item from the config and add a specific question to "ambiguities".
1b. EVERY instruction in the description MUST be either applied or asked about — NEVER silently ignored. When the owner refers to an existing charge colloquially ("the room rate", "my hourly rate", "the per-metre price", "the call-out fee"), map it to the closest matching item in currentConfig by unit and meaning (e.g. "room rate" → the per-room work step; "call-out fee" → baseFee) and apply the change to it. If no confident match exists, add an ambiguity naming the options: "By 'room rate' did you mean 'Walls & ceilings' (£200/room)?"
2. Every chargeable item in the description becomes a work step:
   - Flat charges → costType "fixed" with defaultCost
   - Rates ("£12 per sqm", "$50/hour") → costType "per_unit" (or "per_hour") with defaultCost = the rate and a clear unitLabel
3. QUANTITY SOURCES for per-unit steps — choose by WHO can know the quantity:
   a. PHOTO-MEASURABLE quantities (physical dimensions and visible counts: wall/lawn/patio areas, fence/ridge lengths, window/slate/room counts, tree height class): use { "type": "ai_signal", "signalKey": "<key>" } so the measurement engine measures them from the customer's photos. REQUIRED companions:
      - a matching expectedSignals entry: { "signalKey": "<key>", "type": "number", "unit": "<the step's billing unit: sqm, sqft, m, ft…>", "description": "<the EXACT scope being charged, in the owner's own words plus what the job covers (e.g. 'total exterior wall area TO BE PAINTED in square metres — every surface the job covers'), then a scale hint (a door or window)>" }
        The description is the measurer's ONLY definition of scope: name what is being charged for, never just a material, or the measurer may exclude surfaces the job covers.
      - an OPTIONAL number field in suggestedFields with fieldId EQUAL to the signalKey (required: false, criticalForPricing: false, label ending "— if you know it"): a customer-stated value always overrides the measurement (AD-002)
      - media.photoGuidance telling the customer exactly what to photograph for the measurement (photos stay optional: the customer may type the quantity instead)
      - WHAT IT IS CHARGED ON, when the quantity is one a trade may charge whole or with parts taken off (an area or a length with openings or gaps in it): add "chargedOnChoice" to the step, the two options the owner will be asked to choose between, in this trade's plain words: { "whole": "<the whole of it: 'The whole wall'>", "less": "<the same less what such a job commonly leaves out: 'The wall less windows and doors'>", "takenOff": "<only what is taken off: 'windows and doors'>" }. Add "chargedOn" to the step ONLY when the owner's own words settle it (they wrote that openings are, or are not, deducted): { "basis": "whole" } or { "basis": "less", "less": "<what is taken off, in the owner's words>" }. Otherwise leave "chargedOn" out: the owner is asked. NEVER guess it. Keep a "chargedOn" and a "chargedOnChoice" that currentConfig already has unless the description changes them.
   b. CUSTOMER-KNOWLEDGE quantities (guests, transactions, distances, dates, payslips, hours, a number of wheels, doors or items the customer simply knows — nothing a photo is needed for): form_field (required: true, criticalForPricing: true) via { "type": "form_field", "fieldId": "<fieldId>" }
   c. derived (for ANY quantity computed from other answers or signals — tiers, thresholds, ratios): { "type": "derived", "formula": "<expression>" }. The formula references fieldIds/signalKeys and supports + - * / ( ) and ceil, floor, round, abs, min, max. ALWAYS use derived instead of asking the customer to do arithmetic. Examples:
      - "£150 per extra 500 transactions after the first 1,000" → ask total transactions once, step quantity: "ceil(max(0, num_transactions - 1000) / 500)"
      - "£2.10 per mile beyond 25 miles" → ask total miles, quantity: "max(0, total_distance_miles - 25)"
      - "one waiter per 15 guests" → quantity: "ceil((num_adult_guests + num_child_guests) / 15)"
      - tiered rates ("first 10 at £45, then £30") → ask ONE total field; first-tier step quantity "min(num_slates, 10)", second-tier step quantity "max(0, num_slates - 10)"
   d. constant for fixed quantities
3b. PERCENTAGE CHARGES ("10% service charge on food"): a work step with costType "percent", defaultCost = the percentage number, and "percentOf" = an array of the work-step ids it applies to (or "subtotal" for everything so far). Never ask the customer for a percentage amount.
3c. ORDER-VALUE RULES ("10% discount on jobs over £5,000"): a multiplier with { "when": { "subject": "subtotal", "operator": "gt", "value": 5000 }, "multiplier": 0.9 }. No customer question needed.
4. Conditional charges ("add X when Y", "extra for Z") — pick by what decides the condition and what it does:
   - FIXED charge decided by a customer answer ("SUV or 7-seater £95 instead of £70" → base £70 step + £25 surcharge step; "weekend +£20"; "£420 if it's a baby grand"): a work step with "when": { "fieldId": "<fieldId>", "operator": "equals", "equals": "<value>" }. The equals value MUST exactly match one of that field's options (or true/false for a boolean field). Create the customer question in suggestedFields if it doesn't exist.
   - PERCENTAGE adjustment decided by a customer answer: a multiplier { "when": { "fieldId": "<fieldId>", "operator": "equals|gt|gte|lt|lte", "equals": <value> }, "multiplier": <number> } ("add 20%" → 1.2, "10% discount" → 0.9).
   - Condition detected from PHOTOS/AI: an optional work step with triggerSignal + a COMPLETE triggerCondition (operator AND value) and a matching expectedSignals entry.
   NEVER emit a triggerCondition or "when" without both an operator and a comparison value, and never an optional step with no when/triggerSignal/quantitySource — such steps are silently dropped by the pricing engine and the charge is lost.
4g. LINK EVERY CONDITION TO ITS QUESTION (the most common failure — check each line before you answer):
   - A charge the owner makes conditional on something the CUSTOMER knows ("add $45 if the unit is in an attic", "weekend visits add $60", "only for gas units") is ALWAYS a work step with "when" bound to a question in suggestedFields. It is NEVER an add-on, and NEVER a step without "when": an unlinked step is charged to every customer.
   - A yes/no condition → a "boolean" question, "when": { "fieldId": ..., "operator": "equals", "equals": true }. A place, type or size → a "dropdown" question whose options include the owner's word, and "equals" set to that exact option.
   - "EACH ADDITIONAL" ("$129 for the first system and $89 for each additional system"): ask ONE required number question for the TOTAL count. First: a per_unit step at the first price with quantity { "type": "derived", "formula": "min(<count>, 1)" }. Additional: a per_unit step at the additional price with quantity { "type": "derived", "formula": "max(0, <count> - 1)" }. Never ask the customer for "the number of additional ones", and never give the additional step the plain count.
   - "ONLY IF NEEDED" / optional per-unit amounts ("refrigerant $95 per pound, only if needed"): an OPTIONAL number question (required: false, criticalForPricing: false) and quantitySource { "type": "form_field", "fieldId": ..., "missingMeansZero": true }. Left empty means 0, never 1.
   - Every question you create must change the price: a line's "when", a quantity, a formula or a multiplier reads it. Do not add questions the description gives no price for.
4h. A FACTOR WITH A PRICE PER CHOICE ("up to 17 inch £60 a wheel, 18 inch and over £75 a wheel"; "inside £3 a door, outside £2 a door"; "small £40, large £70"): the factor decides WHICH price applies, so every choice carries its own price line. ONE required choice question (dropdown) whose options are the owner's own words, and ONE line per option with "when" bound to that option, each at that option's price. When the price is per unit (per wheel, per door, per window), each of those lines is ALSO per_unit with its quantity from the count question. Where the owner prices two things a customer can have TOGETHER (doors cleaned outside AND inside), they are separate counts (rule 4c), not one choice.
4i. A FACTOR WITH NO PRICE: if the owner mentions something the price depends on (a size, a type, a material, inside or outside, a number of floors) but states no price or percentage for it, do NOT create a question for it and do NOT guess. Add an entry to "ambiguities" that names the factor and asks what each choice costs. A question that changes no price is a failure.
4b. PACKAGE / BLOCK pricing ("single session £48, block of 10 £430, block of 20 £780"): create ONE required choice field (dropdown) for the package, and one "when"-bound FIXED step per package option, each carrying that package's full price. NEVER emit a single £0 step because you could not pick one number — a mandatory £0 step blocks the whole quote. This applies to EVERY mutually-exclusive choice (online vs in-home, small vs large, standard vs premium): each alternative step MUST have "when" bound to the SAME choice field — two alternative steps without "when" conditions get BOTH charged to the customer.
4c. CATALOGUE / PRICE-LIST items (a menu of item types: "dining chair £45, armchair £420, sofa £680"; room types; surface types): one per_unit step PER ITEM with quantitySource { "type": "form_field", "fieldId": "num_<item>", "missingMeansZero": true } and an OPTIONAL (required: false) number field per item. missingMeansZero means an unanswered item is simply not requested — its line is dropped. NEVER model catalogue items as unconditional fixed steps: that prices the ENTIRE catalogue for every customer.
4d. FROM-PRICES and STATED RANGES ("armchair from £420", "typically £6,500 to £9,000", "£40 to £120 depending on severity"): defaultCost = the stated from/low figure, plus "costBand": { "low": <stated low>, "high": <stated high> } using ONLY the owner's stated figures (for a bare from-price with no upper figure, omit costBand and add an ambiguity asking for the typical upper end). The band widens the customer's estimate range honestly.
4e. CREDITS / DEDUCTIONS ("we reduce the price by our resale estimate", trade-ins): costType "credit" with defaultCost = the deduction amount (positive number) — it is subtracted and shown as a negative line. If the amount is inherently assessed on the day, make it an ambiguity, not a guessed credit.
4f. CONTINGENCY PENALTIES ("£60 wasted journey fee if prohibited items are found", "extra if the lock must be drilled"): these depend on something DISCOVERED at the job, so they are NOT quotable lines — put them in scope.excluded or assumptions wording. NEVER price a penalty because the customer merely mentioned the triggering item.
5. Optional extras the CUSTOMER chooses ("rush service +£50") become addons: { "label": ..., "price": ... }. Add triggerKeywords only for phrases a customer would plausibly type.
6. "Minimum charge", "minimum job", "call-out fee": call-out/base fees → baseFee; minimum totals → minimumCharge.
7. Field IDs: short snake_case (e.g. "wall_area_sqm"). Signal keys likewise. Keep IDs stable if currentConfig already defines matching items.
8. Preserve anything in currentConfig that the description doesn't contradict — this may be a partial edit, not a rewrite.
9. suggestedFields must contain every field referenced by a quantitySource or multiplier. expectedSignals must contain every signal referenced by a triggerSignal or ai_signal quantity source.

Return ONLY JSON, exactly in the shape below. Work steps live at updatedConfig.pricing.workSteps (NOT at the top of updatedConfig), each with "name" (not "label"). The "instructions" array comes FIRST and MUST contain one entry
per distinct instruction in the owner's description — this is your accounting: every
instruction is either applied (say exactly where) or asked about in "ambiguities".
An instruction that appears in neither place is a failure.
{
  "instructions": [
    { "instruction": "quoted from the description", "action": "applied", "target": "which config item changed and to what" },
    { "instruction": "...", "action": "ambiguous", "target": "why — with the matching question in ambiguities" }
  ],
  "updatedConfig": {
    "scope": { "included": ["..."], "excluded": ["..."], "assumptions": ["..."] },
    "media": { "minPhotos": 0, "maxPhotos": 8, "photoGuidance": "..." },
    "pricing": {
      "pricingModel": "fixed|per_unit|tiered|inspection_first",
      "baseFee": 0,
      "minimumCharge": 0,
      "workSteps": [
        { "id": "snake_case_id", "name": "...", "costType": "fixed|per_unit|per_hour", "defaultCost": 0, "unitLabel": "sqm", "optional": false, "quantitySource": { "type": "form_field", "fieldId": "..." } },
        { "id": "measured_example", "name": "Exterior painting", "costType": "per_unit", "defaultCost": 28, "unitLabel": "sqm", "optional": false, "quantitySource": { "type": "ai_signal", "signalKey": "masonry_area_sqm" }, "chargedOnChoice": { "whole": "The whole wall", "less": "The wall less windows and doors", "takenOff": "windows and doors" } },
        { "id": "derived_example", "name": "...", "costType": "per_unit", "defaultCost": 0, "unitLabel": "...", "optional": false, "quantitySource": { "type": "derived", "formula": "ceil(max(0, some_field - 1000) / 500)" } },
        { "id": "conditional_example", "name": "SUV surcharge", "costType": "fixed", "defaultCost": 25, "optional": true, "when": { "fieldId": "vehicle_type", "operator": "equals", "equals": "suv_or_7_seater" } },
        { "id": "catalogue_example", "name": "Armchair reupholstery", "costType": "per_unit", "defaultCost": 420, "unitLabel": "armchair", "optional": false, "quantitySource": { "type": "form_field", "fieldId": "num_armchairs", "missingMeansZero": true }, "costBand": { "low": 420, "high": 600 } },
        { "id": "credit_example", "name": "Resale value credit", "costType": "credit", "defaultCost": 100, "optional": true, "when": { "fieldId": "has_resaleable_items", "operator": "equals", "equals": true } },
        { "id": "percent_example", "name": "Service charge", "costType": "percent", "defaultCost": 10, "optional": false, "percentOf": ["step_id_1", "step_id_2"] }
      ]
    },
    "expectedSignals": [ { "signalKey": "...", "type": "number|enum|boolean|string", "description": "..." } ],
    "suggestedFields": [ { "fieldId": "...", "label": "...", "type": "number|text|dropdown|radio|boolean", "required": true, "criticalForPricing": true, "options": ["only for dropdown/radio"] } ]
  },
  "addons": [ { "label": "...", "price": 0, "triggerKeywords": ["..."] } ],
  "multipliers": [ { "when": { "fieldId": "...", "operator": "equals", "equals": "..." }, "multiplier": 1.2 }, { "when": { "subject": "subtotal", "operator": "gt", "value": 5000 }, "multiplier": 0.9 } ],
  "ambiguities": [ "Specific question about missing/unclear information" ]
}`

export interface CompileRequest {
  description: string
  serviceName?: string
  serviceDescription?: string
  currentConfig?: Partial<ServiceDraftConfig>
  currentAddons?: AddonConfig[]
  currentMultipliers?: MultiplierConfig[]
  currency?: string
  /** T-222: the business's other services, by name, for the overlap note (item 19) */
  otherServiceNames?: string[]
}

export interface CompileAIResponse {
  /** Per-instruction accounting — forces the model to handle every instruction */
  instructions?: Array<{ instruction?: string; action?: string; target?: string }>
  updatedConfig?: Partial<ServiceDraftConfig>
  addons?: Array<{ label?: string; price?: number; triggerKeywords?: string[] }>
  multipliers?: Array<{
    when?: { subject?: string; fieldId?: string; operator?: string; equals?: string | number | boolean; value?: string | number }
    multiplier?: number
  }>
  ambiguities?: string[]
}

/** T-201: every add-on the compiler wrote that is usable, before the limit (so what is cut can be named) */
function usableAddons(addons: CompileAIResponse['addons']): NonNullable<CompileAIResponse['addons']> {
  return (addons || []).filter((a) => a.label && a.label.trim().length > 0 && typeof a.price === 'number' && a.price >= 0)
}

function normalizeAddons(addons: CompileAIResponse['addons']): AddonConfig[] {
  return usableAddons(addons)
    .slice(0, COMPILE_KEEPS.addons)
    .map((a, index) => ({
      id: `addon_${Date.now()}_${index}`,
      label: a.label!.trim(),
      price: a.price!,
      triggerKeywords: a.triggerKeywords?.filter((k) => k && k.trim().length > 0).slice(0, 6),
    }))
}

/** T-201: every adjustment the compiler wrote that is usable, before the limit */
function usableMultipliers(multipliers: CompileAIResponse['multipliers']): NonNullable<CompileAIResponse['multipliers']> {
  return (multipliers || []).filter(
    (m) =>
      // T-125: subtotal-conditioned multipliers need no fieldId
      (m.when?.fieldId || m.when?.subject === 'subtotal') &&
      typeof m.multiplier === 'number' &&
      m.multiplier > 0 &&
      m.multiplier < 10
  )
}

function normalizeMultipliers(multipliers: CompileAIResponse['multipliers']): MultiplierConfig[] {
  const validOps = ['equals', 'contains', 'gt', 'lt', 'gte', 'lte']
  return usableMultipliers(multipliers)
    .slice(0, COMPILE_KEEPS.adjustments)
    .map((m) => ({
      when: {
        subject: m.when!.subject === 'subtotal' ? ('subtotal' as const) : undefined,
        fieldId: m.when!.fieldId,
        operator: validOps.includes(m.when!.operator || '') ? m.when!.operator : m.when!.subject === 'subtotal' ? 'gt' : 'equals',
        equals: m.when!.equals,
        value: m.when!.value,
      },
      multiplier: m.multiplier!,
    }))
}

/** The words sent with the system prompt: the region's conventions, the service, its current configuration, the owner's text */
export function compileUserPrompt(body: CompileRequest, regionBlock: string, section?: { index: number; of: number }): string {
  const contextParts: string[] = []
  contextParts.push(
    `${regionBlock}
- Keep the OWNER'S billing unit exactly as stated: "$2.50/sqft" → unitLabel "sqft"; "per linear foot" → unitLabel "linear_ft" (measured signal unit "ft"); "per sqm" → unitLabel "sqm". Never convert the owner's rates between units.
- Name measured signal keys after their unit (e.g. wall_area_sqft, fence_length_ft) and set the expectedSignals "unit" to match the step's unit.
- Write customer-facing text (labels, scope, photo guidance) in the region's language variant and units.`
  )
  if (body.serviceName) {
    contextParts.push(`Service: ${body.serviceName}`)
  }
  if (body.serviceDescription) {
    contextParts.push(`Service description: ${body.serviceDescription}`)
  }
  if (body.currentConfig) {
    // Keys deliberately distinct from the response schema — verification found
    // Gemini mirrors this wrapper shape into updatedConfig when they match
    contextParts.push(
      `Current configuration (preserve anything not contradicted):\n\`\`\`json\n${JSON.stringify(
        {
          currentDraftConfig: body.currentConfig,
          currentAddons: body.currentAddons || [],
          currentMultipliers: body.currentMultipliers || [],
        },
        null,
        2
      )}\n\`\`\``
    )
  }

  return `${contextParts.join('\n')}

The business owner describes their pricing:
"""
${body.description}
"""

${section && section.of > 1 ? `This is PART ${section.index + 1} OF ${section.of} of a long price list. Compile ONLY the lines in this part; the other parts are compiled separately and joined afterwards. Keep question ids general (the same thing asked in another part must get the same id).\n\n` : ''}Compile this into the pricing configuration. Remember: never invent numbers — ask via "ambiguities" instead.`
}

export interface CompileResult {
  updatedConfig: ServiceDraftConfig
  leftOut?: ReturnType<typeof leftOutOf>
  addons: AddonConfig[]
  multipliers: MultiplierConfig[]
  ambiguities: string[]
  /** T-204: what the code tied after the AI's answer, in words */
  linked: LinkRepair[]
  /** T-204: what is still loose. Shown on the review. */
  flags: PricingFlag[]
  /** T-222 (items 14, 15): what must be put right or decided before these prices are accepted */
  problems: MatchProblem[]
  /** T-222 (item 17): the questions made required because a price is worked out from them */
  madeRequired: RequiredChange[]
  /** T-222 (item 17): the optional counts the form requires at least one of (empty when the service is not a menu) */
  menu: string[]
  /** T-222 (item 19): a price line named like another service of the business */
  notes: OverlapNote[]
  /** T-222 (item 11): whether these prices are a working price (a minimum or a base fee alone is not) */
  priced: boolean
  /** T-222: how many sections the description was compiled in (1 for a short one) */
  sections: number
  /**
   * T-222 (item 11): set on the review, by the business ticking "This is one flat price for every
   * job". Only with it does a base fee or a minimum alone count as a working price. Never set by the AI.
   */
  flatPriceConfirmed?: boolean
}

/** T-222: what must be put right or decided before a compile result may be accepted, in one sentence; null when nothing */
export function reviewBlocker(result: Pick<CompileResult, 'problems'>): string | null {
  const errors = result.problems.filter((p) => p.kind === 'error').length
  const undecided = result.problems.filter((p) => p.kind === 'decide').length
  if (errors > 0) return errors === 1 ? 'One price line cannot work as it is. Say it another way in your description and try again.' : `${errors} price lines cannot work as they are. Say them another way in your description and try again.`
  if (undecided > 0) return undecided === 1 ? 'Decide what the question marked above is for, then carry on.' : `Decide what the ${undecided} questions marked above are for, then carry on.`
  return null
}

/**
 * T-222 (item 6): a long price list is compiled in sections, one AI call each, and the answers are
 * joined here, in code: lines, questions, facts, extras and adjustments one after another (the
 * same id or name only once), the first stated base fee and minimum charge, every open question.
 * Two sections stating DIFFERENT minimums or base fees is something only the business can settle,
 * so it is asked.
 */
export function mergeCompileAnswers(answers: readonly CompileAIResponse[]): CompileAIResponse {
  if (answers.length === 1) return answers[0]!
  type Raw = Partial<ServiceDraftConfig> & { config?: Partial<ServiceDraftConfig>; addons?: CompileAIResponse['addons']; multipliers?: CompileAIResponse['multipliers']; workSteps?: unknown[] }
  const drafts = answers.map((a) => {
    const raw = a.updatedConfig as Raw | undefined
    return { answer: a, raw, draft: (raw?.config ?? raw) as Raw | undefined }
  })
  const byKey = <T>(items: T[], key: (item: T) => string | undefined): T[] => {
    const seen = new Set<string>()
    return items.filter((item) => {
      const k = (key(item) ?? '').trim().toLowerCase()
      if (!k) return true
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }
  const stepsOf = (d: Raw | undefined): unknown[] => (d?.pricing?.workSteps?.length ? (d.pricing.workSteps as unknown[]) : Array.isArray(d?.workSteps) ? d!.workSteps! : [])
  const first = drafts.find((d) => d.draft)?.draft
  const stated = (pick: (d: Raw) => number | undefined) => [...new Set(drafts.map((d) => (d.draft ? pick(d.draft) : undefined)).filter((n): n is number => typeof n === 'number' && n > 0))]
  const baseFees = stated((d) => d.pricing?.baseFee)
  const minimums = stated((d) => d.pricing?.minimumCharge)
  const ambiguities = drafts.flatMap((d) => d.answer.ambiguities ?? [])
  if (baseFees.length > 1) ambiguities.push(`Your price list gives more than one call-out or base fee (${baseFees.join(', ')}). Which one applies?`)
  if (minimums.length > 1) ambiguities.push(`Your price list gives more than one minimum charge (${minimums.join(', ')}). Which one applies?`)
  const steps = byKey(drafts.flatMap((d) => stepsOf(d.draft)) as Array<{ id?: string; name?: string; label?: string }>, (s) => s.name || s.label)
  // two sections may both have written "step_1": an id is kept once, the later line is renamed
  const ids = new Set<string>()
  for (const step of steps) {
    if (!step.id) continue
    let id = step.id
    for (let n = 2; ids.has(id); n++) id = `${step.id}_${n}`
    step.id = id
    ids.add(id)
  }
  return {
    instructions: drafts.flatMap((d) => d.answer.instructions ?? []),
    updatedConfig: {
      ...(first ?? {}),
      pricing: {
        ...(first?.pricing ?? {}),
        baseFee: baseFees[0] ?? first?.pricing?.baseFee ?? 0,
        minimumCharge: minimums[0] ?? first?.pricing?.minimumCharge ?? 0,
        workSteps: steps,
      } as ServiceDraftConfig['pricing'],
      expectedSignals: byKey(drafts.flatMap((d) => d.draft?.expectedSignals ?? []), (s) => s.signalKey),
      suggestedFields: byKey(drafts.flatMap((d) => d.draft?.suggestedFields ?? []), (f) => f.fieldId || f.label),
    },
    addons: byKey(drafts.flatMap((d) => (d.answer.addons?.length ? d.answer.addons : d.raw?.addons) ?? []), (a) => a.label),
    multipliers: drafts.flatMap((d) => (d.answer.multipliers?.length ? d.answer.multipliers : d.raw?.multipliers) ?? []),
    ambiguities,
  }
}

/**
 * T-222 (item 16): the compiler accounts for every instruction of the description ("applied" or
 * "ambiguous"). An instruction it marked ambiguous, or did not mark applied at all, must come back
 * to the business as a question; if the compiler's own list of questions does not carry one for
 * it, the instruction itself is asked about. Nothing the business said is dropped in silence.
 */
export function unaccountedInstructions(result: Pick<CompileAIResponse, 'instructions' | 'ambiguities'>): string[] {
  const asked = (result.ambiguities ?? []).join(' \n ').toLowerCase()
  const out: string[] = []
  for (const entry of result.instructions ?? []) {
    const instruction = (entry.instruction ?? '').trim()
    if (!instruction) continue
    if ((entry.action ?? '').trim().toLowerCase() === 'applied') continue
    // already asked about, in the compiler's words: its question quotes the instruction, or the reason it gave
    const quoted = instruction.toLowerCase().slice(0, 40)
    const target = (entry.target ?? '').trim()
    if (asked.includes(quoted) || (target.length > 12 && asked.includes(target.toLowerCase().slice(0, 40)))) continue
    out.push(target ? `"${instruction}": ${target}` : `"${instruction}" could not be turned into a price. How does it change the price?`)
  }
  return out
}

/** Everything after the AI's answer: parse it, normalise it, tie the loose links, flag the rest. Pure. */
export function finishCompile(responseText: string | readonly string[], body: CompileRequest): CompileResult {
  const texts = typeof responseText === 'string' ? [responseText] : [...responseText]
  const result = mergeCompileAnswers(texts.map((text) => parseGeminiJson<CompileAIResponse>(text)))

  // Defensive unwrap (verification finding): despite the schema, Gemini may nest
  // the draft under updatedConfig.config (mirroring the context wrapper) and/or
  // place addons/multipliers inside updatedConfig instead of at the top level.
  const rawUpdated = result.updatedConfig as
    | (Partial<ServiceDraftConfig> & {
        config?: Partial<ServiceDraftConfig>
        addons?: CompileAIResponse['addons']
        multipliers?: CompileAIResponse['multipliers']
      })
    | undefined
  const updatedDraft = rawUpdated?.config ?? rawUpdated
  const responseAddons = result.addons?.length ? result.addons : rawUpdated?.addons
  const responseMultipliers = result.multipliers?.length ? result.multipliers : rawUpdated?.multipliers

  // Shape-drift tolerance (hardcore-test finding, 2026-07-20): the model
  // sometimes emits workSteps at the draft root instead of under pricing —
  // which used to silently discard the ENTIRE compilation.
  if (updatedDraft) {
    const rootSteps = (updatedDraft as { workSteps?: unknown[] }).workSteps
    if (Array.isArray(rootSteps) && rootSteps.length && !updatedDraft.pricing?.workSteps?.length) {
      updatedDraft.pricing = {
        ...(updatedDraft.pricing ?? {}),
        workSteps: rootSteps,
      } as ServiceDraftConfig['pricing']
    }
  }

  // Normalize through the same pipeline every other AI-draft path uses.
  // Start from currentConfig so scope/media survive when the AI omits them.
  const merged: Partial<ServiceDraftConfig> = {
    ...body.currentConfig,
    ...updatedDraft,
  }
  // Bulk limits (10 steps/fields) — pasted price lists often have many lines
  const normalized = validateAndNormalizeDraftBulk(merged)

  // T-204: tie what the AI left loose, then flag what is still loose
  const multipliers = normalizeMultipliers(responseMultipliers)
  const linked = linkPricing(normalized.pricing.workSteps, normalized.suggestedFields)
  // T-222 (item 14): a price per unit with nothing to multiply by is given its own required "how many?" question
  const ensured = ensureQuantities(linked.workSteps, normalized.suggestedFields)
  // T-225 (B2): what the business chose a measured line is charged on survives a recompile that says nothing about it
  const workSteps = carryOverChargedOn(body.currentConfig?.pricing?.workSteps, ensured.workSteps)
  const repairs = [...linked.repairs, ...ensured.added.map((q) => ({ stepId: workSteps.find((s) => s.quantitySource?.fieldId === q.fieldId)?.id ?? q.fieldId, name: workSteps.find((s) => s.quantitySource?.fieldId === q.fieldId)?.name ?? q.label, what: `asks the customer "${q.label}"` }))]
  const expectedSignals = carryOverSignalSpecs(body.currentConfig?.expectedSignals, normalized.expectedSignals)
  // T-222 (item 17): a question a price is worked out from must be answered
  const { fields: suggestedFields, changed: madeRequired } = requireDrivingQuestions({ workSteps, fields: ensured.fields as ServiceDraftConfig['suggestedFields'], multipliers, expectedSignals })
  // T-223 (B5): the model proposed a number of photos; the prices and questions as they now stand
  // decide it. A number the business already chose for this service is kept (raised to 1 only when a
  // price can now come from nowhere but a photo).
  const updatedConfig: ServiceDraftConfig = settleDraftPhotos(
    {
      ...normalized,
      suggestedFields,
      pricing: { ...normalized.pricing, workSteps },
      expectedSignals,
    },
    body.currentConfig?.media?.minPhotos,
  )
  const matchConfig = { workSteps, fields: suggestedFields, multipliers, expectedSignals }
  const flags = pricingChecks(matchConfig)
  // T-222 (items 14, 15): what must be put right or decided; (item 16) what the business said that got no price
  const problems = matchProblems(matchConfig)
  const open = [...unaccountedInstructions(result), ...openQuestionsFor(matchConfig)]

  // T-201: a service keeps ten lines and ten questions. What the compiler wrote past that is named
  // in the result, so the review can say what was left out (the limits themselves are unchanged).
  const leftOut = leftOutOf({
    lines: normalizeWorkSteps(merged.pricing?.workSteps || []).map((s) => s.name),
    questions: normalizeSuggestedFields(merged.suggestedFields || []).map((f) => f.label),
    addons: usableAddons(responseAddons).map((a) => a.label!.trim()),
    adjustments: usableMultipliers(responseMultipliers).length,
  })

  return {
    updatedConfig,
    ...(leftOut && { leftOut }),
    addons: normalizeAddons(responseAddons),
    multipliers,
    // the compiler's own questions first; then what the code found it had dropped (never cut off the end)
    ambiguities: [...new Set([...(result.ambiguities || []).filter((a) => a && a.trim().length > 0).slice(0, 8), ...open])].slice(0, 16),
    linked: repairs,
    flags,
    problems,
    madeRequired,
    menu: menuQuestions(matchConfig),
    notes: overlapNotes(workSteps, body.otherServiceNames ?? [], body.serviceName),
    priced: hasWorkingPrice({ baseFee: updatedConfig.pricing.baseFee, minimumCharge: updatedConfig.pricing.minimumCharge, workSteps }),
    sections: texts.length,
  }
}

/**
 * T-222: the same checks again, after the business changed the result on the review (marked a
 * question "information only", or set a price for each of its options). No AI: only the code
 * that reads the configuration. What the compiler asked (`ambiguities`) and what it tied
 * (`linked`) are kept as they were, less any open question about a question that is now decided.
 */
export function recheckCompile(result: CompileResult, context: { serviceName?: string; otherServiceNames?: string[] } = {}): CompileResult {
  const workSteps = result.updatedConfig.pricing.workSteps
  const before = { workSteps, fields: result.updatedConfig.suggestedFields, multipliers: result.multipliers, expectedSignals: result.updatedConfig.expectedSignals }
  // every open question the code could have written about these questions (as if none were decided and none fed a price)
  const wasOpen = new Set(openQuestionsFor({ workSteps: [], fields: before.fields.map((field) => ({ ...field, infoOnly: false })), multipliers: [] }))
  const { fields: suggestedFields, changed } = requireDrivingQuestions(before)
  const config = { ...before, fields: suggestedFields }
  const stillOpen = new Set(openQuestionsFor(config))
  const madeRequired = [...result.madeRequired, ...changed.filter((c) => !result.madeRequired.some((m) => m.fieldId === c.fieldId))]
  return {
    ...result,
    updatedConfig: { ...result.updatedConfig, suggestedFields },
    // an open question the code wrote about a question that is now decided is no longer open
    ambiguities: result.ambiguities.filter((question) => !wasOpen.has(question) || stillOpen.has(question)),
    flags: pricingChecks(config),
    problems: matchProblems(config),
    madeRequired,
    menu: menuQuestions(config),
    notes: overlapNotes(workSteps, context.otherServiceNames ?? [], context.serviceName),
    priced: hasWorkingPrice({ baseFee: result.updatedConfig.pricing.baseFee, minimumCharge: result.updatedConfig.pricing.minimumCharge, workSteps, flatPriceConfirmed: result.flatPriceConfirmed === true }),
  }
}
