/**
 * T-223, part B: photos are optional by default.
 *   B1  one shared function says whether a service NEEDS a photo
 *   B2  "Photos: Optional / Required" in the editor, and the save check
 *   B3  a request with no photos is accepted everywhere and priced from the answers
 *   B4  every template's photo setting follows the rule
 *   B5  the setup prompts no longer force a photo: the model proposes, the function decides
 * and part A's web side (who may teach calibration).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  COMPILE_SYSTEM_PROMPT,
  PHOTOS_OPTIONAL_LABEL,
  PHOTOS_REQUIRED_LABEL,
  PRICED_FROM_ANSWERS,
  PRICED_FROM_YOUR_ANSWERS,
  decideMinPhotos,
  finishCompile,
  photoChoiceProblem,
  photoNeed,
  photosRequired,
  questionForMeasured,
  settleDraftPhotos,
  validateAndNormalizeDraft,
  type MatchField,
  type MatchStep,
} from '@qolumns/shared'
import { listPacks } from '@/lib/vertical-packs'
import { settleServiceBody, serviceInsertRow, type ServiceCreateBody } from '@/lib/service-rows'
import { needsFrom, nextStep } from '@/lib/whatsapp-assistant-rules'
import { recordMeasurementExamples } from '@/lib/measurement-memory'

const root = path.join(__dirname, '..', '..', '..', '..')
const read = (file: string) => readFileSync(path.join(root, file), 'utf8')

// A service priced by size and count from the customer's own answers (the ticket's example shape)
const bySizeAndCount: { workSteps: MatchStep[]; fields: MatchField[] } = {
  workSteps: [
    { id: 'small', name: 'Small size', costType: 'per_unit', defaultCost: 60, quantitySource: { type: 'form_field', fieldId: 'how_many' }, when: { fieldId: 'size', equals: 'small' } },
    { id: 'large', name: 'Large size', costType: 'per_unit', defaultCost: 85, quantitySource: { type: 'form_field', fieldId: 'how_many' }, when: { fieldId: 'size', equals: 'large' } },
  ],
  fields: [
    { fieldId: 'size', label: 'Which size?', type: 'select', required: true, options: ['small', 'large'] },
    { fieldId: 'how_many', label: 'How many?', type: 'number', required: true },
  ] as unknown as MatchField[],
}
// A service priced by an area only the photos measure
const measured: MatchStep = { id: 'area', name: 'Wall painting', costType: 'per_unit', defaultCost: 12, quantitySource: { type: 'ai_signal', signalKey: 'wall_area' } }
const ifYouKnowIt = { fieldId: 'wall_area', label: 'Wall area, if you know it', type: 'number', required: false } as unknown as MatchField

describe('B1: does a service need a photo?', () => {
  it('priced from the customer\'s answers alone: no', () => {
    expect(photoNeed(bySizeAndCount)).toEqual({ needed: false, quantities: [] })
  })
  it('a price line multiplies by something only the photos measure: yes, and it says which line', () => {
    expect(photoNeed({ workSteps: [measured], fields: [] })).toEqual({ needed: true, quantities: [{ stepId: 'area', stepName: 'Wall painting', signalKey: 'wall_area' }] })
  })
  it('the same line with a question for that quantity: no (by the question\'s own id, or by the fact it supplies)', () => {
    expect(photoNeed({ workSteps: [measured], fields: [ifYouKnowIt] }).needed).toBe(false)
    expect(photoNeed({ workSteps: [measured], fields: [{ fieldId: 'area_typed', label: 'Area', type: 'number', required: false, mapsToSignal: 'wall_area' } as unknown as MatchField] }).needed).toBe(false)
  })
  it('a question of another kind about it does not supply a number', () => {
    expect(photoNeed({ workSteps: [measured], fields: [{ fieldId: 'wall_area', label: 'Roughly how big?', type: 'text', required: false } as unknown as MatchField] }).needed).toBe(true)
  })
  it('a fixed price is charged whatever the photos show: no', () => {
    expect(photoNeed({ workSteps: [{ ...measured, costType: 'fixed' }], fields: [] }).needed).toBe(false)
  })
  it('a sum that reads a fact only the photos give: yes; with a question for the fact: no', () => {
    const sum: MatchStep = { id: 'coats', name: 'Second coat', costType: 'per_unit', defaultCost: 4, quantitySource: { type: 'derived', formula: 'wall_area * 0.5' } }
    const config = { workSteps: [sum], expectedSignals: [{ signalKey: 'wall_area' }] }
    expect(photoNeed({ ...config, fields: [] }).quantities).toEqual([{ stepId: 'coats', stepName: 'Second coat', signalKey: 'wall_area' }])
    expect(photoNeed({ ...config, fields: [ifYouKnowIt] }).needed).toBe(false)
    // a sum over answers only is never a photo's
    expect(photoNeed({ workSteps: [{ ...sum, quantitySource: { type: 'derived', formula: 'how_many * 2' } }], fields: bySizeAndCount.fields }).needed).toBe(false)
  })
  it('no price lines at all: no', () => {
    expect(photoNeed({}).needed).toBe(false)
  })
})

describe('B1/B5: the model proposes, the function decides', () => {
  it('no price needs a photo: 0, whatever was proposed', () => {
    for (const proposed of [undefined, 0, 1, 3, 'two']) expect(decideMinPhotos({ ...bySizeAndCount, proposed })).toBe(0)
  })
  it('a price needs one: the proposed number, never fewer than 1', () => {
    const config = { workSteps: [measured], fields: [] }
    expect(decideMinPhotos({ ...config, proposed: 0 })).toBe(1)
    expect(decideMinPhotos({ ...config, proposed: undefined })).toBe(1)
    expect(decideMinPhotos({ ...config, proposed: 3 })).toBe(3)
  })
  it('a number the business already chose is kept, and only raised when a price now needs a photo', () => {
    expect(decideMinPhotos({ ...bySizeAndCount, proposed: 0, chosen: 2 })).toBe(2)
    expect(decideMinPhotos({ ...bySizeAndCount, proposed: 4, chosen: 0 })).toBe(0)
    expect(decideMinPhotos({ workSteps: [measured], fields: [], proposed: 0, chosen: 0 })).toBe(1)
  })
  it('the fallback of the plain number rule is 0 now', () => {
    expect(photosRequired(undefined)).toBe(0)
    expect(photosRequired('abc')).toBe(0)
    expect(photosRequired(3)).toBe(3)
    expect(photosRequired(99)).toBe(8)
  })
  it('a draft is settled by it', () => {
    const draft = { media: { minPhotos: 2 }, pricing: { workSteps: bySizeAndCount.workSteps }, suggestedFields: bySizeAndCount.fields }
    expect(settleDraftPhotos(draft).media.minPhotos).toBe(0)
    expect(settleDraftPhotos(draft, 2).media.minPhotos).toBe(2)
    const photoOnly = { media: { minPhotos: 0 }, pricing: { workSteps: [measured] }, suggestedFields: [] }
    expect(settleDraftPhotos(photoOnly).media.minPhotos).toBe(1)
    // nothing to change: the same object back
    const fine = { media: { minPhotos: 0 }, pricing: { workSteps: [] }, suggestedFields: [] }
    expect(settleDraftPhotos(fine)).toBe(fine)
  })
  it('a draft with nothing proposed asks for no photo', () => {
    expect(validateAndNormalizeDraft({}).media.minPhotos).toBe(0)
  })
  it('compile: prices by size and count come out with photos optional', () => {
    const reply = JSON.stringify({
      instructions: [{ instruction: 'small 60 each, large 85 each', action: 'priced', target: 'small, large' }],
      updatedDraft: {
        media: { minPhotos: 1, maxPhotos: 8, photoGuidance: 'A photo of each one' },
        pricing: { pricingModel: 'per_unit', workSteps: bySizeAndCount.workSteps },
        suggestedFields: bySizeAndCount.fields,
      },
    })
    const compiled = finishCompile(reply, { description: 'small 60 each, large 85 each' })
    expect(compiled.updatedConfig.media.minPhotos).toBe(0)
    // and a business that had chosen "required" for this service keeps its choice
    const kept = finishCompile(reply, { description: 'small 60 each, large 85 each', currentConfig: { media: { minPhotos: 2, maxPhotos: 8, photoGuidance: null } as never } })
    expect(kept.updatedConfig.media.minPhotos).toBe(2)
  })
  it('the setup prompts no longer tell the model to require a photo', () => {
    const prompts = [COMPILE_SYSTEM_PROMPT, read('packages/shared/src/setup/prompts.ts'), read('packages/shared/src/setup/compile.ts'), read('apps/worker/src/ai/service-draft.ts')]
    for (const text of prompts) {
      expect(text).not.toMatch(/minPhotos at least 1/i)
      expect(text).not.toContain('"minPhotos": 1')
    }
    expect(read('packages/shared/src/setup/prompts.ts')).toContain('settleDraftPhotos(')
    expect(read('packages/shared/src/setup/compile.ts')).toContain('settleDraftPhotos(')
    expect(read('apps/worker/src/ai/service-draft.ts')).toContain('settleDraftPhotos(validateAndNormalizeDraft(draft, request))')
  })
})

describe('B2: the editor\'s choice and the save check', () => {
  it('the choice is two plain words', () => {
    expect([PHOTOS_OPTIONAL_LABEL, PHOTOS_REQUIRED_LABEL]).toEqual(['Optional', 'Required'])
    const editor = read('apps/web/src/components/services/PhotoChoice.tsx')
    expect(editor).toContain('PHOTOS_OPTIONAL_LABEL')
    expect(editor).toContain('PHOTOS_REQUIRED_LABEL')
    expect(editor).toContain('Add a question for it')
    expect(editor).toContain('Make photos required')
    expect(read('apps/web/src/app/(dashboard)/app/services/page.tsx')).toContain('<PhotoChoice')
  })
  it('Optional on a service that needs a photo is a problem, in one sentence that names the line', () => {
    const problem = photoChoiceProblem({ workSteps: [measured], fields: [], minPhotos: 0 })
    expect(problem).toBe('"Wall painting" is priced from a measurement of the customer\'s photos, and no question asks for it. Add a question for it, or make photos required.')
  })
  it('Required is never a problem; Optional is none once a question asks for the quantity', () => {
    expect(photoChoiceProblem({ workSteps: [measured], fields: [], minPhotos: 1 })).toBeNull()
    expect(photoChoiceProblem({ workSteps: [measured], fields: [ifYouKnowIt], minPhotos: 0 })).toBeNull()
    expect(photoChoiceProblem({ ...bySizeAndCount, minPhotos: 0 })).toBeNull()
  })
  it('the question that puts it right supplies that quantity, and adding it clears the problem', () => {
    const need = photoNeed({ workSteps: [measured], fields: [] })
    const question = questionForMeasured(need.quantities[0]!, 'sq m')
    expect(question).toEqual({ fieldId: 'wall_area', label: 'Wall painting: how many sq m? (if you know it)', type: 'number', required: false, criticalForPricing: false, mapsToSignal: 'wall_area' })
    expect(photoChoiceProblem({ workSteps: [measured], fields: [question as unknown as MatchField], minPhotos: 0 })).toBeNull()
  })

  const body = (over: Partial<ServiceCreateBody>): ServiceCreateBody => ({ name: 'A service', ...over }) as ServiceCreateBody
  it('a new service with no photo settings asks for none, unless a price needs a photo', () => {
    const plain = settleServiceBody(body({ workSteps: bySizeAndCount.workSteps as never, suggestedFields: bySizeAndCount.fields as never }))
    expect(plain.body.mediaConfig?.minPhotos).toBe(0)
    expect(plain.photoProblem).toBeNull()
    const photoOnly = settleServiceBody(body({ workSteps: [measured] as never }))
    expect(photoOnly.body.mediaConfig?.minPhotos).toBe(1)
    expect(photoOnly.photoProblem).toBeNull()
  })
  it('a new service sent as Optional while a price needs a photo is not saved: the route answers the sentence', () => {
    const settled = settleServiceBody(body({ workSteps: [measured] as never, mediaConfig: { minPhotos: 0, maxPhotos: 8, photoGuidance: null } as never }))
    expect(settled.photoProblem).toContain('make photos required')
    const create = read('apps/web/src/app/api/services/route.ts')
    expect(create).toContain("code: 'PHOTO_NEEDED'")
    const update = read('apps/web/src/app/api/services/[id]/route.ts')
    expect(update).toContain("code: 'PHOTO_NEEDED'")
    // the update asks only when the save touches photos, prices or questions
    expect(update).toContain('if (mediaConfig !== undefined || changesPricing) {')
  })
  it('a service saved before photo settings existed still asks for one photo (existing services are not changed)', () => {
    expect(read('apps/web/src/app/api/services/[id]/route.ts')).toContain('photosRequired((current.media_config as { minPhotos?: unknown } | null)?.minPhotos, 1)')
    expect(read('apps/worker/src/quote-processor.ts')).toContain('const minPhotos = service.media_config?.minPhotos ?? 1')
    expect(read('apps/web/src/app/api/public/widget/config/route.ts')).toContain('minPhotos: mediaConfig.minPhotos ?? 1')
  })
  it('a row built without settling names no photos as none', () => {
    expect(serviceInsertRow('tnt_x', body({})).media_config.minPhotos).toBe(0)
  })
})

describe('B3: a request with no photos', () => {
  it('the WhatsApp flow never waits for a photo when none is required', () => {
    const needs = needsFrom({ contactRequirement: null, serviceAreaMode: 'none', minPhotos: 0 })
    expect(nextStep({ projectDescription: 'Two of the large ones', customerName: 'Pat' } as never, needs)).not.toBe('awaiting_photos')
    const wanted = needsFrom({ contactRequirement: null, serviceAreaMode: 'none', minPhotos: 1 })
    expect(nextStep({ projectDescription: 'Two of the large ones', customerName: 'Pat' } as never, wanted)).toBe('awaiting_photos')
  })
  it('the web app refuses a request only when it has fewer photos than the service requires', () => {
    const intake = read('apps/web/src/lib/quote-intake.ts')
    expect(intake).toContain('const minPhotos = mediaConfig.minPhotos || 0')
    expect(intake).toContain('if (assetCount < minPhotos) {')
  })
  it('the form says, in a plain sentence, when a required photo is missing', () => {
    const form = read('apps/web/src/components/embed/EstimateWidget.tsx')
    expect(form).toMatch(/Please add at least \{minPhotos\} photo/)
  })
  it('the estimate and the dashboard say where the price came from', () => {
    expect(PRICED_FROM_ANSWERS).toBe("Priced from the customer's answers")
    expect(PRICED_FROM_YOUR_ANSWERS).toBe('Priced from your answers')
    expect(read('apps/web/src/components/quotes/UnderstoodPanel.tsx')).toContain('data-testid="priced-from-answers"')
    expect(read('apps/web/src/app/q/[quoteId]/page.tsx')).toContain('data-testid="priced-from-answers"')
    expect(read('apps/web/src/app/api/public/quotes/[quoteId]/route.ts')).toContain('pricedFromAnswers: true')
  })
})

describe('B4: every template follows the rule', () => {
  const services = listPacks().flatMap((pack) => pack.services.map((service) => ({ pack: pack.id, service })))
  it('there are templates to check', () => {
    expect(services.length).toBeGreaterThan(10)
  })
  it.each(services.map(({ pack, service }) => [`${pack}: ${service.name}`, service] as const))('%s asks for a photo exactly when a price needs one', (_name, service) => {
    const need = photoNeed({ workSteps: service.draft.pricing.workSteps as unknown as MatchStep[], fields: service.draft.suggestedFields as unknown as MatchField[], expectedSignals: service.draft.expectedSignals })
    expect(service.draft.media.minPhotos > 0).toBe(need.needed)
  })
})

describe('A3 (web): who may teach calibration', () => {
  const quote = {
    tenant_id: 'tnt_a',
    service_id: 'svc_a',
    clarification_questions_json: [{ id: 'q1', targetSignalKey: 'wall_area' }],
    signals_json: { signals: [{ key: 'wall_area', value: 40 }] },
  }
  const client = () => {
    const insert = vi.fn().mockResolvedValue({ error: null })
    return { insert, supabase: { from: vi.fn().mockReturnValue({ insert }) } as never }
  }
  it('the business\'s own confirmation is written as "business"', async () => {
    const { insert, supabase } = client()
    await recordMeasurementExamples(supabase, quote, [{ questionId: 'q1', answer: '52' }])
    expect(insert).toHaveBeenCalledWith([{ tenant_id: 'tnt_a', service_id: 'svc_a', signal_key: 'wall_area', measured_value: 40, confirmed_value: 52, source: 'business' }])
  })
  it('a test request and the demo business teach nothing', async () => {
    for (const flag of [{ is_test: true }, { is_demo: true }]) {
      const { insert, supabase } = client()
      await recordMeasurementExamples(supabase, { ...quote, ...flag }, [{ questionId: 'q1', answer: '52' }])
      expect(insert).not.toHaveBeenCalled()
    }
  })
})
