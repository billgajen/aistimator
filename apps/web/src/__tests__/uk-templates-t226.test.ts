/**
 * T-226 Part D (UK templates) and Part A item 5 (templates in every other country).
 *
 * - every US template has a UK version with the same structure, priced in pounds, every price > 0;
 * - the UK versions sit behind ONE switch (NEXT_PUBLIC_UK_TEMPLATES), off = exactly today's lists;
 * - a business in another country (the Netherlands here) gets the US structure with every price blank,
 *   saved "Not priced", and never a dollar sign or "USD";
 * - a US business in the US: unchanged, the very same objects.
 * The UK files are found on disk, so a file is checked even before it is registered.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  decideMinPhotos,
  hasWorkingPrice,
  matchProblems,
  photoChoiceProblem,
  photoNeed,
  requireDrivingQuestions,
  serviceReadiness,
  workingPriceOf,
  type MatchField,
  type MatchStep,
} from '@qolumns/shared'
import {
  getPack,
  hasNoPrices,
  listPacks,
  packForBusiness,
  packForCountry,
  packsForBusiness,
  ukTemplatesOn,
  type VerticalPack,
} from '@/lib/vertical-packs'
import { servicePayload } from '@/lib/onboarding-service'
import { settleServiceBody } from '@/lib/service-rows'
import { priceLinesProblem } from '@/lib/service-questions'
import { startingPrice, templateGroups, templatePayload } from '@/lib/service-templates'

type Service = VerticalPack['services'][number]
const ROOT = join(__dirname, '../../../..')
const DIR = join(ROOT, 'apps/web/src/lib/vertical-packs')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

const UK_FILES = readdirSync(DIR).filter((f) => f.endsWith('-uk.ts')).sort()
const UK_LOADED: Array<{ file: string; pack: VerticalPack }> = []
for (const file of UK_FILES) {
  const mod = (await import(join(DIR, file))) as Record<string, unknown>
  const packs = Object.values(mod).filter((v): v is VerticalPack => Boolean(v) && typeof v === 'object' && 'services' in (v as object) && 'region' in (v as object))
  for (const pack of packs) UK_LOADED.push({ file, pack })
}
/** The UK painting pack is painting's UK version (T-114; painting-us.ts was made from it in T-133) */
const UK_PAINTING_ID = 'painting-decorating'
const ukIdOf = (usId: string) => (usId === 'painting-decorating-us' ? UK_PAINTING_ID : usId.replace(/-us$/, '-uk'))

/** Today's lists, written out: the switch off must give exactly these */
const TODAY_IDS = [
  'water-heater-us', 'hvac-replacement-us', 'electrical-us', 'plumbing-fixtures-us', 'garage-doors-us', 'painting-decorating-us',
  'fencing-us', 'junk-removal-us', 'pressure-washing-us', 'cleaning-us', 'moving-us', 'pest-control-us', 'roofing-us',
  'handyman-us', 'landscaping-us', 'tree-care-us', 'painting-decorating',
]

const usPacks = (): VerticalPack[] => listPacks('US').filter((p) => p.region === 'US')
const configOf = (svc: Service) => ({
  workSteps: svc.draft.pricing.workSteps as unknown as MatchStep[],
  fields: svc.draft.suggestedFields as unknown as MatchField[],
  multipliers: svc.multipliers ?? [],
  expectedSignals: svc.draft.expectedSignals,
})
const draftOf = (svc: Service) => ({ name: svc.name, description: svc.description, draft: svc.draft, addons: svc.addons ?? [], multipliers: svc.multipliers ?? [] })
const pounds = (n: number) => `£${n % 1 === 0 ? n.toLocaleString('en-GB') : n.toFixed(2)}`
const MONEY_TYPES = new Set(['fixed', 'per_unit', 'per_hour', 'credit'])

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('T-226 D2: one switch, off until the owner says', () => {
  it('is off unless NEXT_PUBLIC_UK_TEMPLATES is "on", and its name is in .env.example', () => {
    vi.stubEnv('NEXT_PUBLIC_UK_TEMPLATES', '')
    expect(ukTemplatesOn()).toBe(false)
    vi.stubEnv('NEXT_PUBLIC_UK_TEMPLATES', 'true')
    expect(ukTemplatesOn()).toBe(false)
    vi.stubEnv('NEXT_PUBLIC_UK_TEMPLATES', 'on')
    expect(ukTemplatesOn()).toBe(true)
    expect(read('apps/web/.env.example')).toMatch(/^# NEXT_PUBLIC_UK_TEMPLATES=on$/m)
    // read in one place only
    const users = readdirSync(DIR).filter((f) => read(`apps/web/src/lib/vertical-packs/${f}`).includes('NEXT_PUBLIC_UK_TEMPLATES'))
    expect(users).toEqual(['index.ts'])
  })

  it('off: every list is exactly today’s', () => {
    vi.stubEnv('NEXT_PUBLIC_UK_TEMPLATES', '')
    expect(listPacks().map((p) => p.id)).toEqual(TODAY_IDS)
    expect(listPacks('US').map((p) => p.id)).toEqual(TODAY_IDS)
    expect(listPacks('GB').map((p) => p.id)).toEqual(['painting-decorating', ...TODAY_IDS.slice(0, -1)])
    expect(listPacks('GB').filter((p) => p.region === 'GB').map((p) => p.id)).toEqual([UK_PAINTING_ID])
    expect(packsForBusiness('GB', 'GB', 'GBP').map((p) => p.id)).toEqual([UK_PAINTING_ID])
    expect(packsForBusiness('GB').map((p) => p.id)).toEqual([UK_PAINTING_ID])
    for (const { pack } of UK_LOADED) {
      if (pack.id === UK_PAINTING_ID) continue
      expect(getPack(pack.id), pack.id).toBeUndefined()
      expect(packForBusiness(pack.id, 'GB', 'GB', 'GBP'), pack.id).toBeUndefined()
    }
    expect(templateGroups('GB', [], pounds).map((g) => g.packId)).toEqual([UK_PAINTING_ID])
  })

  it('on: a UK business gets the UK version of every template, in the one order; a US business sees no change', () => {
    vi.stubEnv('NEXT_PUBLIC_UK_TEMPLATES', '')
    const usBefore = usPacks()
    vi.stubEnv('NEXT_PUBLIC_UK_TEMPLATES', 'on')
    expect(usPacks()).toEqual(usBefore)
    const gb = packsForBusiness('GB', 'GB', 'GBP')
    expect(gb.map((p) => p.id)).toEqual(usBefore.map((p) => ukIdOf(p.id)))
    for (const pack of gb) {
      expect(getPack(pack.id)).toBe(pack)
      expect(pack).toMatchObject({ region: 'GB', rateCurrency: 'GBP' })
    }
    const names = gb.flatMap((p) => p.services.map((s) => s.name.toLowerCase()))
    expect(new Set(names).size).toBe(names.length)
  })
})

describe('T-226 D1: a UK version of every US template, with the same structure', () => {
  it('every US template has a UK file with a pack of the matching id', () => {
    const ukIds = new Set([UK_PAINTING_ID, ...UK_LOADED.map(({ pack }) => pack.id)])
    for (const us of usPacks()) expect(ukIds.has(ukIdOf(us.id)), `${us.id} -> ${ukIdOf(us.id)}`).toBe(true)
  })

  it.each(usPacks().map((us) => [us.id, us] as const))('%s: its UK version has the same services, in order, each with prices and questions', (_id, us) => {
    const uk = ukIdOf(us.id) === UK_PAINTING_ID ? listPacks('GB').find((p) => p.id === UK_PAINTING_ID)! : UK_LOADED.find(({ pack }) => pack.id === ukIdOf(us.id))?.pack
    expect(uk, ukIdOf(us.id)).toBeDefined()
    expect(uk!.services).toHaveLength(us.services.length)
    expect(uk!.icon).toBe(us.icon)
    uk!.services.forEach((svc, i) => {
      expect(svc.draft.pricing.workSteps.length, svc.name).toBeGreaterThan(0)
      // questions wherever the US one has questions (a label-reading service may have none; its UK version may add some)
      if (us.services[i]!.draft.suggestedFields.length > 0) expect(svc.draft.suggestedFields.length, svc.name).toBeGreaterThan(0)
      // the same kind of service: priced the same way, a photo asked for when the US one asks for one
      expect(svc.draft.pricing.pricingModel, svc.name).toBe(us.services[i]!.draft.pricing.pricingModel)
      // (the UK painting pack is older than the US one and kept as it is: its exterior is measured from photos)
      if (uk!.id !== UK_PAINTING_ID) expect(svc.draft.media.minPhotos > 0, svc.name).toBe(us.services[i]!.draft.media.minPhotos > 0)
    })
  })
})

const UK_NEW = UK_LOADED.filter(({ pack }) => pack.id !== UK_PAINTING_ID)
const UK_SERVICES = UK_NEW.flatMap(({ file, pack }) => pack.services.map((svc) => ({ file, pack, svc, label: `${pack.id} / ${svc.name}` })))

describe('T-226 D1: the UK files are data, in pounds and UK words', () => {
  it('there are UK files to check', () => {
    expect(UK_NEW.length).toBeGreaterThan(0)
  })

  it.each(UK_NEW.map(({ file, pack }) => [file, pack] as const))('%s: GB, GBP, "(UK)", data only, with the starting-price note and no US money or units', (file, pack) => {
    expect(pack).toMatchObject({ region: 'GB', rateCurrency: 'GBP' })
    expect(pack.id.endsWith('-uk')).toBe(true)
    expect(pack.name.endsWith(' (UK)')).toBe(true)
    const source = read(`apps/web/src/lib/vertical-packs/${file}`)
    expect(source).toContain('STARTING PRICES: every rate below is a typical UK 2026 starting price in GBP, with its source in the T-226 notes.')
    const imports = source.split('\n').filter((line) => line.startsWith('import '))
    expect(imports.every((line) => line.startsWith('import type ')), file).toBe(true)
    expect(source).not.toMatch(/\bfunction\b|\bawait\b|fetch\(|process\.env/)
    expect(source).not.toMatch(/\$(?!\{)|\bUSD\b|dollar|\bZIP\b|gallon|sq ?ft|square f(oo|ee)t/i)
    expect(JSON.stringify(pack)).not.toMatch(/\$|\bUSD\b/)
  })

  it.each(UK_SERVICES.map(({ label, svc }) => [label, svc] as const))('%s: every money price is above 0', (_label, svc) => {
    const { pricing } = svc.draft
    // a money line (fixed, per unit, per hour, credit) is above 0; a percentage is never 0 (a reduction is below 0, as in the US file)
    for (const step of pricing.workSteps) {
      if (MONEY_TYPES.has(step.costType)) expect(step.defaultCost, step.id).toBeGreaterThan(0)
      else expect(step.defaultCost, step.id).not.toBe(0)
    }
    for (const addOn of pricing.addOns) expect(addOn.price, addOn.name).toBeGreaterThan(0)
    for (const addon of svc.addons ?? []) expect(addon.price, addon.label).toBeGreaterThan(0)
    expect(pricing.baseFee).toBeGreaterThanOrEqual(0)
    expect(pricing.minimumCharge).toBeGreaterThanOrEqual(0)
    expect(pricing.siteVisit.estimateAbove).toBeGreaterThan(0)
    expect(svc.draft.pricing.addOns.map((a) => [a.name, a.price])).toEqual((svc.addons ?? []).map((a) => [a.label, a.price]))
    // "Add from a template" shows a starting price in pounds
    expect(startingPrice(svc, pounds)).toMatch(/^(From )?£/)
  })
})

describe('T-226 D1: every UK template passes the rules a saved service must (T-222, T-223), as the US ones do', () => {
  it.each(UK_SERVICES.map(({ label, svc }) => [label, svc] as const))('%s has a working price, matching questions, and is ready', (_label, svc) => {
    const rules = { baseFee: svc.draft.pricing.baseFee, minimumCharge: svc.draft.pricing.minimumCharge, workSteps: svc.draft.pricing.workSteps }
    expect(hasWorkingPrice(rules)).toBe(true)
    expect(workingPriceOf(rules)).toBe('steps')
    expect(matchProblems(configOf(svc))).toEqual([])
    expect(requireDrivingQuestions(configOf(svc)).changed).toEqual([])
    expect(serviceReadiness({ rules: { ...rules, multipliers: svc.multipliers ?? [] }, workSteps: svc.draft.pricing.workSteps, fields: svc.draft.suggestedFields, expectedSignals: svc.draft.expectedSignals })).toEqual({
      state: 'ready',
      priced: true,
      problem: null,
      undecided: [],
    })
    for (const list of [svc.draft.scope.included, svc.draft.scope.excluded, svc.draft.scope.assumptions]) {
      expect(list.length).toBeGreaterThan(0)
      expect(list.length).toBeLessThanOrEqual(6)
    }
    for (const field of svc.draft.suggestedFields) {
      expect(field.label.endsWith('?'), field.label).toBe(true)
      if (field.type === 'dropdown') expect(field.options!.length, field.label).toBeGreaterThanOrEqual(2)
    }
    const stepIds = svc.draft.pricing.workSteps.map((s) => s.id)
    expect(new Set(stepIds).size).toBe(stepIds.length)
    expect(stepIds.length).toBeLessThanOrEqual(10)
    const fieldIds = svc.draft.suggestedFields.map((f) => f.fieldId)
    expect(new Set(fieldIds).size).toBe(fieldIds.length)
  })

  it.each(UK_SERVICES.map(({ label, svc }) => [label, svc] as const))('%s asks for a photo exactly when a price needs one', (_label, svc) => {
    const config = { workSteps: configOf(svc).workSteps, fields: configOf(svc).fields, expectedSignals: svc.draft.expectedSignals }
    const asked = svc.draft.media.minPhotos
    expect(asked > 0).toBe(photoNeed(config).needed)
    expect(decideMinPhotos({ ...config, chosen: asked })).toBe(asked)
    expect(photoChoiceProblem({ ...config, minPhotos: asked })).toBeNull()
  })

  it.each(UK_SERVICES.map(({ label, svc }) => [label, svc] as const))('%s is created as it is by setup and by "Add from a template"', (_label, svc) => {
    vi.stubEnv('NEXT_PUBLIC_UK_TEMPLATES', 'on')
    const pack = UK_SERVICES.find((s) => s.svc === svc)!.pack
    const fromSetup = servicePayload(draftOf(svc))
    const fromPicker = templatePayload('GB', `${pack.id}:${pack.services.indexOf(svc)}`, [], 'GB', 'GBP')!
    expect(fromPicker).toEqual({ ...fromSetup, active: false })
    expect(priceLinesProblem(fromSetup.pricingRules?.workSteps ?? fromSetup.workSteps)).toBeNull()
    const settled = settleServiceBody(fromSetup)
    expect(settled.photoProblem).toBeNull()
    expect(settled.readiness).toEqual({ state: 'ready', priced: true, problem: null, undecided: [] })
  })
})

describe('T-226 A5: every other country gets the US structure with its prices blank', () => {
  const nl = () => packsForBusiness('US', 'NL', 'EUR')

  it('a US business in the US: unchanged, the very same packs', () => {
    const today = usPacks()
    expect(packsForBusiness('US', 'US', 'USD')).toEqual(today)
    packsForBusiness('US', 'US', 'USD').forEach((p, i) => expect(p).toBe(today[i]))
    // no country known (a caller not yet passing one): today's list
    packsForBusiness('US').forEach((p, i) => expect(p).toBe(today[i]))
    expect(templateGroups('US', [], (n) => `$${n}`, 'US', 'USD')).toEqual(templateGroups('US', [], (n) => `$${n}`))
  })

  it('a Dutch business gets every US template, same services, questions and price lines, every price blank, in euros', () => {
    const us = usPacks()
    const packs = nl()
    expect(packs.map((p) => p.id)).toEqual(us.map((p) => p.id))
    packs.forEach((pack, i) => {
      expect(hasNoPrices(pack), pack.id).toBe(true)
      expect(pack.rateCurrency).toBe('EUR')
      expect(pack.name).not.toMatch(/\(US\)/)
      expect(JSON.stringify(pack), pack.id).not.toMatch(/\$|\bUSD\b/)
      pack.services.forEach((svc, j) => {
        const original = us[i]!.services[j]!
        expect(svc.name).toBe(original.name)
        expect(svc.draft.suggestedFields).toEqual(original.draft.suggestedFields)
        expect(svc.draft.pricing.workSteps.map((s) => [s.id, s.costType])).toEqual(original.draft.pricing.workSteps.map((s) => [s.id, s.costType]))
        // a percentage is not money: kept as it was
        svc.draft.pricing.workSteps.forEach((step, k) => {
          if (step.costType === 'percent') expect(step.defaultCost).toBe(original.draft.pricing.workSteps[k]!.defaultCost)
        })
        expect(svc.multipliers).toEqual(original.multipliers)
      })
    })
    // the US packs themselves are untouched
    expect(usPacks()).toEqual(us)
    expect(usPacks().some((p) => !hasNoPrices(p))).toBe(true)
  })

  it.each(nl().flatMap((pack) => pack.services.map((svc, i) => [`${pack.id} / ${svc.name}`, pack, svc, i] as const)))('%s: saved "Not priced", so a blank price can never be quoted as 0', (_label, pack, svc, i) => {
    const body = servicePayload(draftOf(svc))
    expect(priceLinesProblem(body.pricingRules?.workSteps ?? body.workSteps)).toBeNull()
    expect(settleServiceBody(body).readiness.state).toBe('not_priced')
    // "Add from a template": the same blank body, switched off; no starting price shown
    const picked = templatePayload('US', `${pack.id}:${i}`, [], 'NL', 'EUR')!
    expect(picked).toEqual({ ...body, active: false })
    expect(startingPrice(svc, (n) => `€${n}`)).toBe('')
  })

  it('setup applies the blank pack by id; an unknown id is nothing', () => {
    const id = usPacks()[0]!.id
    expect(hasNoPrices(packForBusiness(id, 'US', 'NL', 'EUR')!)).toBe(true)
    expect(packForBusiness(id, 'US', 'US', 'USD')).toBe(getPack(id))
    expect(packForBusiness('no-such-pack', 'US', 'NL', 'EUR')).toBeUndefined()
    expect(templateGroups('US', [], (n) => `€${n}`, 'NL', 'EUR').flatMap((g) => g.services.map((s) => s.price)).every((p) => p === '')).toBe(true)
  })

  it('packForCountry keeps a pack in its own country, whatever the case of the code', () => {
    const us = usPacks()[0]!
    expect(packForCountry(us, 'us', 'USD')).toBe(us)
    expect(packForCountry(us, null)).toBe(us)
    expect(hasNoPrices(packForCountry(us, 'CA', 'CAD'))).toBe(true)
  })
})
