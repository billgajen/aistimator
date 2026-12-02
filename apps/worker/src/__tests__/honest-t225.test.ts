/**
 * T-225 (A3): no silent defaults in the worker.
 *
 * A step that asks a model and gets no answer no longer answers for it:
 *   - the form's "could not check the service" mark holds the quote, with the reason;
 *   - the checker never returns a made-up "passed";
 *   - a failed add-on check never switches off the business's own keyword triggers;
 *   - the holds for what the photos could not give can be reached;
 *   - the template wording is marked as the template;
 *   - every such step is on the quote's trace.
 * When the model answers, nothing here changes (pinned too).
 *
 * No model is asked: every client is a scripted object.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { approvalDetail, decideReviewHold, serviceUnmatchedOf, serviceUnmatchedReason, withServiceUnmatched, photosUnreadSentence } from '@qolumns/shared'
import type { AiClient } from '../ai/client'
import { NoAnswerLog } from '../ai/no-answer'
import { PhotoReadLog, failureKind } from '../ai/photo-read'
import { validateQuote } from '../ai/quote-validator'
import type { GeneratedQuoteForValidation, ServiceConfigForValidation } from '../ai/quote-validator'
import { detectAddonsFromDescription, extractInventoryItems, matchItemsToCatalog, getSignalsWithoutImages } from '../ai/signals'
import { generateWording, generateWordingFallback } from '../ai/wording'
import type { WordingContext } from '../ai/wording'
import { generateSignalRecommendations } from '../ai/signal-recommendations'
import { identifyFromLabels } from '../ai/identification'
import { AiCallAbortedError, AiCallTimeoutError } from '../ai/timeouts'
import { calculatePricingWithTrace, type PricingRules } from '../pricing/rules-engine'
import { onEmailFailure, sendEmail } from '../email/postmark'

const ROOT = join(__dirname, '../../../..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')
const processor = () => read('apps/worker/src/quote-processor.ts')

/** A client whose every way of asking fails the same way */
const failing = (error: Error): AiClient =>
  ({
    generateText: async () => {
      throw error
    },
    generateWithImages: async () => {
      throw error
    },
    generateWithSchema: async () => {
      throw error
    },
    generateWithImagesAndSchema: async () => {
      throw error
    },
  }) as unknown as AiClient
/** A client that answers every text question with the given text */
const saying = (text: string): AiClient => ({ generateText: async () => text, generateWithImages: async () => text }) as unknown as AiClient

const PHOTO = [{ mimeType: 'image/jpeg', base64: 'AAAA' }]
const ADDONS = [
  { id: 'extra_one', label: 'Extra one' },
  { id: 'extra_two', label: 'Extra two' },
]

afterEach(() => {
  vi.restoreAllMocks()
  onEmailFailure(null)
})

// ---------------------------------------------------------------------------------------------
describe('A. a request whose service could not be checked is held: "We couldn\'t match the service"', () => {
  it('the mark is an exact true on the request, and the reason names the service the customer chose', () => {
    expect(serviceUnmatchedOf(withServiceUnmatched({ type: 'widget' }))).toBe(true)
    for (const not of [null, undefined, 'x', {}, { serviceUnmatched: 'true' }, { serviceUnmatched: 1 }, { serviceUnmatched: false }]) expect(serviceUnmatchedOf(not)).toBe(false)
    expect(serviceUnmatchedReason('Service Alpha')).toBe(
      'We couldn\'t match the service: what the customer wrote could not be checked against "Service Alpha". This price is for the service they chose. Check it is the right one before you send it.'
    )
  })

  it('the processor reads the mark in the send-guard, after a suggested service and before every other reason', () => {
    const src = processor()
    const guard = src.slice(src.indexOf('let guardReason: string | null = null'), src.indexOf('// 4.8 Collect available'))
    expect(guard).toMatch(
      /if \(serviceSuggestion\) \{\s*guardReason = suggestedServiceReason\(serviceSuggestion, service\.name\)\s*\} else if \(serviceUnmatchedOf\(quoteRequest\.source_json\)\) \{\s*(?:\/\/[^\n]*\s*)*guardReason = serviceUnmatchedReason\(service\.name\)\s*\} else if \(content\.serviceMismatch\) \{/
    )
    // the reason becomes the hold the business reads: the quote is not sent, and "Held because: …" is this text
    expect(guard).toMatch(/if \(guardReason\) \{\s*finalStatus = 'pending_review'[\s\S]*?qualityGateResult = \{\s*action: 'require_review',\s*reason: guardReason,/)
    const stored = src.slice(src.indexOf('// 5. Update quote record with signals and pricing trace'))
    expect(stored).toMatch(/quality_gate_json: qualityGateResult,/)
    expect(stored).toMatch(/status: finalStatus,/)
    expect(read('apps/web/src/app/(dashboard)/app/quotes/[quoteId]/page.tsx')).toContain('Held because: {gate.reason}')
  })

  it('a held quote stays held whatever the service is set to, and the customer is shown no figure', () => {
    for (const mode of ['auto_send', 'show_then_confirm', 'hold_until_approved'] as const) {
      expect(decideReviewHold({ statusAfterChecks: 'pending_review', mode })).toEqual({ status: 'pending_review', reviewHold: 'check' })
    }
  })

  it('the review email and the approval page say the same thing, under "Check the service"', () => {
    const detail = (requestSource: unknown) =>
      approvalDetail({ pricing: { currency: 'USD', subtotal: 100, total: 100, breakdown: [{ label: 'Visit', amount: 100 }] }, content: {}, mainServiceName: 'Service Alpha', requestSource, photoCount: 0, currency: 'USD', locale: 'en-US' }).warnings
    expect(detail({ type: 'widget', serviceUnmatched: true })).toEqual([{ kind: 'service', title: 'Check the service', lines: [serviceUnmatchedReason('Service Alpha')] }])
    expect(detail({ type: 'widget' })).toEqual([])
    // a suggestion (the model DID answer: "another service") is unchanged and is the only service warning
    const both = detail({ type: 'widget', serviceUnmatched: true, serviceSuggestion: { serviceId: 'svc_b', serviceName: 'Service Beta', reason: 'They describe beta work.' } })
    expect(both).toHaveLength(1)
    expect(both[0]!.lines[0]).toContain('reads more like "Service Beta"')
  })
})

// ---------------------------------------------------------------------------------------------
describe('B1. the checker: a check that did not finish is never "passed"', () => {
  const quote: GeneratedQuoteForValidation = {
    pricing: { currency: 'USD', subtotal: 245, taxAmount: 0, total: 245, breakdown: [{ label: 'Visit', amount: 245 }], confidence: 1, notes: [] },
    content: { scopeSummary: 'One visit.', assumptions: [], exclusions: [], notes: '' } as unknown as GeneratedQuoteForValidation['content'],
  }
  const request = { formAnswers: [], customerDescription: 'One visit please, the usual.', photoCount: 0 }
  const service: ServiceConfigForValidation = { serviceName: 'Service Alpha', workSteps: [{ id: 'ws_1', name: 'Visit', description: '', costType: 'fixed', defaultCost: 245, optional: false }], addons: [], multipliers: [] }

  it('any failure rejects; nothing made up is returned (it used to be PASS, no issues, confidence 0.5)', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    for (const error of [new Error('Gemini API error: 500 the request said: One visit please'), new TypeError('fetch failed'), new SyntaxError('Unexpected token'), new AiCallAbortedError(60_000)]) {
      await expect(validateQuote(failing(error), quote, request, service)).rejects.toBe(error)
    }
    // the line carries the error's name, never its message (a message can repeat the request)
    const logged = quiet.mock.calls.map((c) => c.join(' ')).join('\n')
    expect(logged).toContain('[Validator] check did not finish: Error')
    expect(logged).not.toContain('One visit please')
    expect(read('apps/worker/src/ai/quote-validator.ts')).not.toMatch(/getDefaultValidationResult|overallStatus: 'PASS'/)
  })

  it('when the model answers, its answer is what comes back', async () => {
    const answered = { generateWithSchema: async () => ({ overallStatus: 'PASS', confidenceScore: 0.9, issues: [], summary: { criticalCount: 0, highCount: 0, mediumCount: 0, lowCount: 0, autoFixableCount: 0, configIssueCount: 0 }, calculatedExpectedTotal: 245, actualTotal: 245, pricingGapPercent: 0 }) } as unknown as AiClient
    const result = await validateQuote(answered, quote, request, service)
    expect(result.overallStatus).toBe('PASS')
    expect(result.confidenceScore).toBe(0.9)
  })

  it('the processor writes no check row for it, holds nothing, and marks the trace', () => {
    const src = processor()
    const from = src.indexOf("withAiTimeout('checker'")
    const block = src.slice(from, src.indexOf('// 4.7 T-148', from))
    // the row is written inside the try, after the answer: a rejection skips it
    expect(block.indexOf('logValidationResult(')).toBeGreaterThan(0)
    expect(block.indexOf('logValidationResult(')).toBeLessThan(block.indexOf('} catch (error) {'))
    const caught = block.slice(block.indexOf('} catch (error) {'))
    expect(caught).toContain("noAnswer.missed('checker', error)")
    // not a hold: only a critical finding holds (T-223), and a check that did not run found nothing
    expect(caught).not.toMatch(/finalStatus|pending_review|validationRequiresReview|checkerHoldReason/)
  })
})

// ---------------------------------------------------------------------------------------------
describe('B2, B3. add-ons: no answer is not "no add-ons"', () => {
  it('a failure rejects, and so does an answer that is not a list', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const down = new Error('Gemini API error: 500')
    await expect(detectAddonsFromDescription(failing(down), 'Service Alpha', 'Please also do extra one.', ADDONS)).rejects.toBe(down)
    const notAList = detectAddonsFromDescription(saying('{"addons": []}'), 'Service Alpha', 'Please also do extra one.', ADDONS)
    await expect(notAList).rejects.toBeInstanceOf(SyntaxError)
    expect(failureKind(await notAList.catch((e: unknown) => e))).toBe('bad_answer')
    await expect(detectAddonsFromDescription(saying('I am not sure'), 'Service Alpha', 'Please also do extra one.', ADDONS)).rejects.toBeInstanceOf(Error)
  })

  it('when the model answers, nothing changes: an empty list is its "none", and ids it invents are dropped', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    expect(await detectAddonsFromDescription(saying('[]'), 'Service Alpha', 'Just the usual.', ADDONS)).toEqual([])
    expect(await detectAddonsFromDescription(saying('[{"addonId":"extra_one","reason":"asked","confidence":0.9},{"addonId":"made_up","reason":"x","confidence":0.9}]'), 'Service Alpha', 'Please also do extra one.', ADDONS)).toEqual([
      { addonId: 'extra_one', reason: 'asked', confidence: 0.9 },
    ])
    // not asked at all: nothing to read, or nothing to match. A rule, not a failure.
    const never = { generateText: vi.fn() } as unknown as AiClient
    expect(await detectAddonsFromDescription(never, 'Service Alpha', '', ADDONS)).toEqual([])
    expect(await detectAddonsFromDescription(never, 'Service Alpha', 'x', [])).toEqual([])
    expect(never.generateText as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
  })

  it('B2: the note. No answer leaves the business\'s own keyword triggers on (an empty list used to switch them off)', () => {
    const src = processor()
    const from = src.indexOf('const descriptionAddonsPromise')
    const started = src.slice(from, src.indexOf('// 4.5 (started early)', from))
    expect(started).toMatch(/\.catch\(\(error\) => \{[\s\S]*?noAnswer\.missed\('addonDetection', error\)\s*return null\s*\}\)/)
    // "the model decided" is set only when there IS an answer
    expect(src).toMatch(/\} else if \(detectedDescriptionAddons && projectDescription && rules\.addons && rules\.addons\.length > 0\) \{[\s\S]{0,400}?aiAddonDetectionRan = true/)
    expect(src.match(/aiAddonDetectionRan = true/g)).toHaveLength(1)

    // and what that flag does to a price: the same note, the same business rule
    const rules: PricingRules = { baseFee: 100, minimumCharge: 0, multipliers: [], addons: [{ id: 'extra_one', label: 'Extra one', price: 40, triggerKeywords: ['extra one'] }] } as unknown as PricingRules
    const price = (aiRan: boolean) =>
      calculatePricingWithTrace(rules, getSignalsWithoutImages(), null, [], { enabled: false } as never, 'USD', undefined, { projectDescription: 'The usual visit, and extra one as well.' }, new Set<string>(), undefined, undefined, aiRan).result.total
    expect(price(false)).toBe(140) // no answer: the business's keyword prices its add-on
    expect(price(true)).toBe(100) // only a real answer of "none" may leave it out
  })

  it('B3: the photos. No answer holds the quote for the business, for every kind of failure', () => {
    const src = processor()
    const from = src.indexOf('// 3.6 AI-powered addon detection from IMAGE-detected conditions')
    const block = src.slice(from, src.indexOf('// Build job data with optional quantity', from))
    expect(block).toMatch(/\} catch \(error\) \{[\s\S]*?photoRead\.missed\('extras', failureKind\(error\)\)\s*noAnswer\.missed\('photoAddonDetection', error\)/)
    // what the business then reads is true of the case
    const log = new PhotoReadLog()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    log.missed('extras', failureKind(new Error('Gemini API error: 500')))
    expect(log.failed).toBe(true)
    expect(photosUnreadSentence(log.record())).toContain('could not read the extras the photos show (the reading failed), so this price was worked out without that')
  })
})

// ---------------------------------------------------------------------------------------------
describe('B4, B5. items in the photos and their match to the catalogue', () => {
  const catalog = [{ id: 'cat_1', name: 'Item one', pricePerUnit: 12 }] as never

  it('a failure rejects (it used to be "no items" and "nothing matched", priced without a word)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const down = new Error('Gemini API error: 502')
    await expect(extractInventoryItems(failing(down), PHOTO, { serviceName: 'Service Alpha' })).rejects.toBe(down)
    await expect(extractInventoryItems(saying('not json at all'), PHOTO, { serviceName: 'Service Alpha' })).rejects.toBeInstanceOf(Error)
    await expect(matchItemsToCatalog(failing(down), [{ itemType: 'item one', quantity: 3, confidence: 0.9 }], catalog)).rejects.toBe(down)
  })

  it('when the model answers, nothing changes', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    expect(await extractInventoryItems(saying('{"detectedItems": []}'), PHOTO, { serviceName: 'Service Alpha' })).toEqual([])
    expect(await extractInventoryItems(saying('{"detectedItems": [{"itemType": "Item One", "quantity": 3, "confidence": 0.9}]}'), PHOTO, { serviceName: 'Service Alpha' })).toEqual([
      { itemType: 'item one', quantity: 3, confidence: 0.9, description: undefined },
    ])
    const matched = await matchItemsToCatalog(saying('{"matches": [{"detectedIndex": 0, "catalogId": "cat_1", "matchConfidence": 0.95}]}'), [{ itemType: 'item one', quantity: 3, confidence: 0.9 }], catalog)
    expect(matched).toMatchObject([{ catalogId: 'cat_1', quantity: 3, pricePerUnit: 12 }])
    expect(await matchItemsToCatalog(saying('{"matches": []}'), [{ itemType: 'item one', quantity: 3, confidence: 0.9 }], catalog)).toEqual([])
    // no photos, nothing detected or no catalogue: no model is asked
    const never = { generateText: vi.fn(), generateWithImages: vi.fn() } as unknown as AiClient
    expect(await extractInventoryItems(never, [], { serviceName: 'Service Alpha' })).toEqual([])
    expect(await matchItemsToCatalog(never, [], catalog)).toEqual([])
  })

  it('the processor\'s catch (T-204) can now be reached: the quote is held, and the trace is marked', () => {
    const src = processor()
    const from = src.indexOf('// 2.5 Extract inventory items if catalog is configured')
    const block = src.slice(from, src.indexOf('// 3. Calculate pricing using rules engine', from))
    expect(block).toMatch(/\} catch \(error\) \{[\s\S]*?if \(fetchedImages\.length > 0\) photoRead\.missed\('photos', failureKind\(error\)\)\s*noAnswer\.missed\('inventoryDetection', error\)/)
    expect(photosUnreadSentence({ steps: [{ step: 'photos', why: 'error' }] })).toContain('could not read the photos (the reading failed), so this price was worked out without that')
  })
})

// ---------------------------------------------------------------------------------------------
describe('B6. the wording: the template is never passed off as the model\'s', () => {
  const context = {
    businessName: 'Harlow Fitting',
    serviceName: 'Service Alpha',
    serviceDescription: 'A visit to fit the units.',
    customerName: 'Dana Pryce',
    signals: { observations: [], materials: [], siteVisitRecommended: false, complexity: { level: 'medium', factors: [] } },
    pricing: { currency: 'USD', subtotal: 900, taxLabel: 'Tax', taxRate: 0, taxAmount: 0, total: 900, breakdown: [{ label: 'Units fitted', amount: 900 }], notes: [], confidence: 0.9 },
  } as unknown as WordingContext

  it('both requests failing rejects with the second failure; no template comes back from the model\'s own function', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const second = new Error('Gemini API error: 500 again')
    const client = {
      generateWithSchema: vi.fn(async () => {
        throw new Error('Gemini API error: 500')
      }),
      generateText: vi.fn(async () => {
        throw second
      }),
    }
    await expect(generateWording(client as unknown as AiClient, context)).rejects.toBe(second)
    // the worker adds no request of its own: the two it always made, and no third
    expect(client.generateWithSchema).toHaveBeenCalledTimes(1)
    expect(client.generateText).toHaveBeenCalledTimes(1)
    expect(quiet.mock.calls.map((c) => c.join(' ')).join('\n')).toContain('[Wording] Fallback also failed: Error')
    // an answer that cannot be read, twice, is no answer either
    const unreadable = { generateWithSchema: async () => { throw new SyntaxError('bad') }, generateText: async () => 'not json' } as unknown as AiClient
    await expect(generateWording(unreadable, context)).rejects.toBeInstanceOf(Error)
  })

  it('when the model answers (the first way or the second), its wording is what comes back', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const wording = { scopeSummary: 'Three units fitted in the workshop.', assumptions: ['Clear access'], exclusions: ['Making good'], notes: 'Nothing further.', validityDays: 30, serviceMismatch: true, mismatchReason: 'another trade' }
    const first = await generateWording({ generateWithSchema: async () => wording } as unknown as AiClient, context)
    expect(first).toMatchObject({ scopeSummary: 'Three units fitted in the workshop.', serviceMismatch: true })
    const secondWay = await generateWording({ generateWithSchema: async () => { throw new Error('schema refused') }, generateText: async () => JSON.stringify(wording) } as unknown as AiClient, context)
    expect(secondWay).toMatchObject({ scopeSummary: 'Three units fitted in the workshop.', serviceMismatch: true })
  })

  it('the processor still words the quote from the business\'s own configuration, and says so on the trace; the quote is not failed or held for it', () => {
    const src = processor()
    const from = src.indexOf("withAiTimeout('wording'")
    const caught = src.slice(src.indexOf('} catch (error) {', from), src.indexOf('// T-122: attach the quantity takeoff', from))
    expect(caught).toMatch(/content = generateWordingFallback\(wordingContext\)\s*(?:\/\/[^\n]*\s*)*noAnswer\.missed\('wordingFallback', error\)/)
    expect(caught).not.toMatch(/throw |finalStatus|pending_review/)
    // the template is the business's own words, and carries no verdict on the trade
    const template = generateWordingFallback(context)
    expect(template.scopeSummary).toContain('A visit to fit the units.')
    expect(template.serviceMismatch).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------------------------
describe('B7, B8. other services in the note, and the "potential additional work" notes', () => {
  it('B7: the caller falls back to the business\'s keywords and tells the trace', () => {
    const src = processor()
    const fn = src.slice(src.indexOf('async function detectCrossServiceMentionsWithAI('), src.indexOf('function sectionStandInAi('))
    expect(fn).toMatch(/\} catch \(error\) \{\s*console\.error\('\[CrossService\] AI detection failed, falling back to keywords:', error\)\s*onNoAnswer\?\.\(error\)\s*\}/)
    expect(fn).toContain('const keywordMatches = detectCrossServiceMentionsKeywords(')
    expect(src).toContain("(error) => noAnswer.missed('crossServiceDetection', error)")
    // (that the detection itself now rejects is pinned in several-services-t179.test.ts)
  })

  it('B8: a failure, or an answer that cannot be read, rejects; "nothing found" signals still ask no model', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const unused = [{ key: 'worn_part', value: 'yes', source: 'vision' as const, evidence: 'seen in photo 2', confidence: 0.8 }]
    const down = new Error('Gemini API error: 500')
    await expect(generateSignalRecommendations(failing(down), unused, 'Service Alpha', {})).rejects.toBe(down)
    await expect(generateSignalRecommendations(saying('no json here'), unused, 'Service Alpha', {})).rejects.toBeInstanceOf(Error)
    // answered: unchanged
    expect(await generateSignalRecommendations(saying('{"recommendations": []}'), unused, 'Service Alpha', {})).toEqual([])
    expect(await generateSignalRecommendations(saying('{"recommendations": [{"signalKey": "worn_part", "workDescription": "Replace the worn part", "whatItInvolves": "A new part fitted", "reason": "It is worn"}]}'), unused, 'Service Alpha', {})).toMatchObject([
      { signalKey: 'worn_part', workDescription: 'Replace the worn part' },
    ])
    const never = { generateText: vi.fn() } as unknown as AiClient
    expect(await generateSignalRecommendations(never, [{ ...unused[0]!, value: 'none' }], 'Service Alpha', {})).toEqual([])
    expect(await generateSignalRecommendations(never, [], 'Service Alpha', {})).toEqual([])
    expect(never.generateText as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
    const src = processor()
    expect(src).toMatch(/console\.error\('\[Processor\] Failed to generate signal recommendations:', error\)\s*(?:\/\/[^\n]*\s*)*noAnswer\.missed\('recommendations', error\)\s*return \[\]/)
  })
})

// ---------------------------------------------------------------------------------------------
describe('the marks on the quote\'s trace', () => {
  it('each step is marked with the kind of failure, never the provider\'s words', () => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const log = new NoAnswerLog()
    expect(log.marks).toEqual({})
    log.missed('checker', new AiCallTimeoutError('checker', 30_000))
    log.missed('wordingFallback', new Error('Gemini API error: 500 the customer wrote: my address is 4 Hill Road'))
    log.missed('addonDetection', new SyntaxError('Unexpected token'))
    log.missed('photoAddonDetection', new AiCallAbortedError(60_000))
    log.missed('inventoryDetection', new TypeError('fetch failed'))
    log.missed('crossServiceDetection', new Error('down'))
    log.missed('recommendations', new Error('down'))
    expect(log.marks).toEqual({
      checker: { ran: false, why: 'timeout' },
      wordingFallback: 'error',
      addonDetection: 'failed:bad_answer',
      photoAddonDetection: 'failed:timeout',
      inventoryDetection: 'failed:error',
      crossServiceDetection: 'keywords_only',
      recommendations: 'failed',
    })
    const lines = said.mock.calls.map((c) => c.join(' ')).join('\n')
    expect(lines).toContain('[AI] no answer for checker (timeout); the quote goes on as priced, unchecked, and no check is recorded')
    expect(lines).not.toContain('Hill Road')
    expect(JSON.stringify(log.marks)).not.toContain('Hill Road')
  })

  it('they are stored with the quote both times it is saved, and a clarification round does not lose them', () => {
    const src = processor()
    expect(src).toContain('const noAnswer = new NoAnswerLog()')
    // the save that stops to ask the customer a question
    expect(src).toMatch(/pricing_trace_json: \{ \.\.\.pricingTrace, aiUsage: aiUsage\.summary\(\), timings: timer\.summary\(\),[^\n]*\.\.\.noAnswer\.marks \}/)
    expect(src).toMatch(/firstPass: \{ aiUsage: aiUsage\.summary\(\), timings: timer\.summary\(\),[^\n]*\.\.\.\(Object\.keys\(noAnswer\.marks\)\.length > 0 && \{ noAnswer: noAnswer\.marks \}\) \}/)
    // the final save (a reprice asks no model: the first pass's marks, then its own)
    const final = src.slice(src.indexOf('// Store pricing trace for transparency'), src.indexOf('// Store triage decision for analytics'))
    expect(final).toMatch(/\.\.\.reprice\?\.firstPass\?\.noAnswer,\s*\.\.\.noAnswer\.marks,/)
  })
})

// ---------------------------------------------------------------------------------------------
describe('the smaller things', () => {
  it('a request stopped at its hard limit took too long: it is a timeout, not "error"', async () => {
    expect(failureKind(new AiCallAbortedError(180_000))).toBe('timeout')
    expect(failureKind(new AiCallTimeoutError('addons', 20_000))).toBe('timeout')
    expect(failureKind(new SyntaxError('x'))).toBe('bad_answer')
    expect(failureKind(new Error('Gemini API error: 500'))).toBe('error')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const targets = [{ signalKey: 'unit_model', description: 'the unit', targetTypes: ['model'] }] as never
    const stopped = await identifyFromLabels({ ai: null, images: PHOTO, targets, run: async () => { throw new AiCallAbortedError(90_000) } })
    expect(stopped.failed).toBe('timeout')
    expect(read('apps/worker/src/ai/signals.ts')).toContain("|| isAiCallAborted(fallbackError) ? 'timeout'")
  })

  it('labels to read and no model to read them: said, and the quote is held ("the photo reader was not available")', async () => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const targets = [{ signalKey: 'unit_model', description: 'the unit', targetTypes: ['model'] }] as never
    expect(await identifyFromLabels({ ai: null, images: PHOTO, targets })).toEqual({ resolved: [], readings: [], failed: 'no_model' })
    expect(said).toHaveBeenCalledWith('[Identification] no model is available for the label reading')
    // nothing to read is still nothing to do
    expect(await identifyFromLabels({ ai: null, images: [], targets })).toEqual({ resolved: [], readings: [] })
    expect(await identifyFromLabels({ ai: null, images: PHOTO, targets: [] })).toEqual({ resolved: [], readings: [] })
    expect(processor()).toContain("if (identification.failed) photoRead.missed('label', identification.failed)")
    expect(photosUnreadSentence({ steps: [{ step: 'label', why: 'no_model' }] })).toContain('the label in the photos (the photo reader was not available)')
  })

  it('the business\'s learning context: "no row" is the usual case, any other failure is said', () => {
    const src = processor()
    const from = src.indexOf('const learningContextPromise')
    const block = src.slice(from, src.indexOf('let fetchedImages', from))
    expect(block).toContain("if (learningReadError && learningReadError.code !== 'PGRST116') {")
    expect(block).toMatch(/\} catch \(learningError\) \{[\s\S]*?console\.warn\(`\[Processor\] the business's learning context could not be read \(\$\{learningError instanceof Error \? learningError\.name : 'unknown error'\}\)/)
    expect(block).not.toMatch(/catch \{\s*return undefined/)
  })

  it('an alert about a failed email that could not be passed on leaves a line, and never a second failure', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onEmailFailure(() => {
      throw new TypeError('the alert address is owner@business.test')
    })
    const refuse = (async () => new Response(JSON.stringify({ Message: 'bad request' }), { status: 400 })) as unknown as typeof fetch
    const result = await sendEmail({ apiToken: 'pm-token', fromEmail: 'quotes@sender.test' }, { from: { kind: 'business' }, to: 'dana@customer.test', subject: 'Your estimate', htmlBody: '<p>Hello</p>', tag: 'quote-customer' }, { fetchImpl: refuse, wait: async () => undefined })
    expect(result.success).toBe(false)
    const lines = quiet.mock.calls.map((c) => c.join(' ')).join('\n')
    expect(lines).toContain('[Postmark] the failure could not be passed on (TypeError); no alert was sent for it')
    expect(lines).not.toContain('owner@business.test')
  })
})
