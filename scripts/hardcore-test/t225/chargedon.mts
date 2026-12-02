// T-225, the "chargedon" section of verify-t225 (Part B on the web): what a price line measured from
// the customer's photos is charged on ("the whole wall" or "the wall less windows and doors").
// Through the real web app; the AI setup's carry-over through the shared functions it runs, with a
// scripted answer (no model is asked).
//
// What it proves
//   - a service made from the painting template (UK and US) stores its exterior line with the two
//     choices' words and NO choice made (measured as before until the business chooses), in all three
//     places a price line is kept (services.work_steps, service_pricing_rules.rules_json.workSteps,
//     services.draft_config)
//   - a save cleans the business's own words, drops a "less" with nothing named, and drops the
//     setting from a line that is no longer measured; a line with no setting is stored as sent
//   - in a browser: the choice on the services page (a template's words, and the general words on a
//     service made before the choice existed), saving that page untouched changes nothing, and the
//     choice in setup's "Check your prices"
//   - a recompile ("Describe your pricing") and a refine that say nothing about it keep the choice
import type { Harness, Row } from '../t201/harness.mts'
import { http } from '../lib.mjs'
import { listPacks } from '../../../apps/web/src/lib/vertical-packs'
import { servicePayload } from '../../../apps/web/src/lib/onboarding-service'
import { finishCompile } from '../../../packages/shared/src/setup/compile'
import { finishRefine } from '../../../packages/shared/src/setup/prompts'
import type { ServiceDraftConfig, WorkStepConfig } from '../../../packages/shared/src/database.types'
import { browserCookies } from '../t224/kit.mts'

type Step = WorkStepConfig & Record<string, unknown>
type Biz = Awaited<ReturnType<Harness['business']>>
type Region = 'GB' | 'US'

const TEMPLATE = {
  GB: { pack: 'painting-decorating', line: 'step_walls_sqm', trade: 'Painting & Decorating (UK)', less: 'The wall less windows and doors' },
  US: { pack: 'painting-decorating-us', line: 'step_walls_sqft', trade: 'Painting (US)', less: 'The wall minus windows and doors' },
} as const
const EXTERIOR = 'Exterior Painting'
const TAKEN_OFF = 'windows and doors'
const UNSET_NOTE = 'Not set: measured as it always has been.'

/** The same JSON whatever the order of its keys (the database keeps its own order) */
const canon = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(canon) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canon(v)])) : value
const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b))
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const without = (step: Step, ...keys: string[]): Step => {
  const copy = { ...step }
  for (const key of keys) delete copy[key]
  return copy
}

/**
 * The request "Add from a template" sends for the template's exterior service: setup's own body,
 * switched off (apps/web/src/lib/service-templates.ts `templatePayload`, which this process cannot
 * import: it reads the web app's "@/" paths)
 */
function exteriorPayload(region: Region) {
  const svc = listPacks(region).find((p) => p.id === TEMPLATE[region].pack)?.services.find((s) => s.name === EXTERIOR)
  return svc ? { ...servicePayload({ name: svc.name, description: svc.description, draft: clone(svc.draft), addons: svc.addons || [], multipliers: svc.multipliers || [] }), active: false as const } : null
}

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app } = h

  /** The three places a service's price lines are kept */
  const stores = async (serviceId: string) => {
    const svc: Row = (await rows('services', `id=eq.${serviceId}&select=work_steps,draft_config`))[0] ?? {}
    const rules: Row = (await rows('service_pricing_rules', `service_id=eq.${serviceId}&select=rules_json`))[0] ?? {}
    return {
      service: (svc.work_steps ?? []) as Step[],
      rules: ((rules.rules_json as { workSteps?: Step[] } | null)?.workSteps ?? []) as Step[],
      draft: ((svc.draft_config as ServiceDraftConfig | null)?.pricing?.workSteps ?? []) as Step[],
      rulesJson: (rules.rules_json ?? {}) as Record<string, unknown>,
      draftConfig: (svc.draft_config ?? null) as ServiceDraftConfig | null,
    }
  }
  const lineIn = (steps: Step[], id: string) => steps.find((s) => s.id === id)
  const linesOf = async (serviceId: string, id: string) => {
    const s = await stores(serviceId)
    return { service: lineIn(s.service, id), rules: lineIn(s.rules, id), draft: lineIn(s.draft, id) }
  }
  const all3 = (lines: Record<string, Step | undefined>, test: (step: Step | undefined) => boolean) => Object.values(lines).every(test)
  const show = (lines: Record<string, Step | undefined>) => Object.fromEntries(Object.entries(lines).map(([where, step]) => [where, step ? { chargedOn: step.chargedOn, chargedOnChoice: step.chargedOnChoice, quantitySource: step.quantitySource } : 'no such line']))

  /** A service made with the very request "Add from a template" sends (it starts switched off) */
  const fromTemplate = async (biz: Biz, region: Region, change?: (body: NonNullable<ReturnType<typeof exteriorPayload>>) => void) => {
    const body = exteriorPayload(region)
    if (!body) return { id: '', problem: `no "${EXTERIOR}" in ${TEMPLATE[region].pack}` as unknown }
    change?.(body)
    const made = await http('POST', `${app}/api/services`, { headers: biz.cookie, body })
    return { id: String((made.json as { service?: { id?: string } } | null)?.service?.id ?? ''), problem: { status: made.status, body: made.json } as unknown }
  }

  /** The service's price lines saved again with `change` made to its exterior line, in all three places */
  const saveWith = async (biz: Biz, serviceId: string, lineId: string, change: (step: Step) => Step) => {
    const s = await stores(serviceId)
    const edit = (steps: Step[]) => steps.map((step) => (step.id === lineId ? change(clone(step)) : step))
    const workSteps = edit(s.service)
    const body = {
      workSteps,
      pricingRules: { ...s.rulesJson, workSteps: edit(s.rules) },
      ...(s.draftConfig && { draftConfig: { ...s.draftConfig, pricing: { ...s.draftConfig.pricing, workSteps: edit(s.draft) } } }),
    }
    const saved = await http('PATCH', `${app}/api/services/${serviceId}`, { headers: biz.cookie, body })
    return { saved, sent: workSteps }
  }

  // =========================================================================
  section('Charged on. The painting template: the words of the choice, and no choice made, in all three places')
  // =========================================================================
  const gb = await h.business('t225cg', { region: 'GB', currency: 'GBP' })
  const us = await h.business('t225cu')
  const made: Record<Region, string> = { GB: '', US: '' }
  for (const [region, biz] of [['GB', gb], ['US', us]] as const) {
    const svc = await fromTemplate(biz, region)
    made[region] = svc.id
    const lines = svc.id ? await linesOf(svc.id, TEMPLATE[region].line) : {}
    const choice = { whole: 'The whole wall', less: TEMPLATE[region].less, takenOff: TAKEN_OFF }
    check(
      `a service made from the ${region === 'GB' ? 'UK' : 'US'} painting template keeps the words of the two choices on its exterior wall line, and no choice made (it is measured as before), in all three places`,
      !!svc.id && all3(lines, (step) => !!step && !('chargedOn' in step) && same(step.chargedOnChoice, choice)),
      svc.id ? show(lines) : svc.problem,
    )
  }

  // =========================================================================
  section('Charged on. What a save keeps, cleans and drops')
  // =========================================================================
  const line = TEMPLATE.GB.line
  if (made.GB) {
    const before = await stores(made.GB)
    const others = (steps: Step[]) => steps.filter((s) => s.id !== line)
    const dirty = '  windows <b> and "doors"  ' + 'x'.repeat(200)
    const dirtySave = await saveWith(gb, made.GB, line, (step) => ({ ...step, chargedOn: { basis: 'less', less: dirty } }))
    const cleaned = await linesOf(made.GB, line)
    const lessOk = (step: Step | undefined) => {
      const words = String((step?.chargedOn as { less?: string } | undefined)?.less ?? '')
      return (step?.chargedOn as { basis?: string } | undefined)?.basis === 'less' && words.startsWith('windows b and doors') && words.length <= 80 && !/[<>"]/.test(words)
    }
    check('saving "less" with words that carry markup, quotes and 200 extra letters stores them cleaned: "windows b and doors…", at most 80 letters, in all three places', dirtySave.saved.ok && all3(cleaned, lessOk), { status: dirtySave.saved.status, answer: dirtySave.saved.ok ? undefined : dirtySave.saved.json, lines: show(cleaned) })
    const after = await stores(made.GB)
    check('…and every other price line of the service is stored exactly as it was', same(others(after.service), others(before.service)) && same(others(after.rules), others(before.rules)) && same(others(after.draft), others(before.draft)))

    const blank = await saveWith(gb, made.GB, line, (step) => ({ ...step, chargedOn: { basis: 'less', less: ' ' } }))
    const blankLines = await linesOf(made.GB, line)
    check('saving "less" with nothing named stores no setting at all on the line (it is measured as it always was)', blank.saved.ok && all3(blankLines, (step) => !!step && !('chargedOn' in step) && !!step.chargedOnChoice), { status: blank.saved.status, answer: blank.saved.ok ? undefined : blank.saved.json, lines: show(blankLines) })

    // the same line, saved with neither key: stored exactly as sent
    const plain = await saveWith(gb, made.GB, line, (step) => without(step, 'chargedOn', 'chargedOnChoice'))
    const plainAfter = await stores(made.GB)
    check('a price line saved with no setting is stored exactly as it was sent, with nothing added', plain.saved.ok && same(plainAfter.service, plain.sent) && same(lineIn(plainAfter.rules, line), lineIn(plain.sent, line)), { status: plain.saved.status, stored: lineIn(plainAfter.service, line), sent: lineIn(plain.sent, line) })

    const unmeasured = await saveWith(gb, made.GB, line, (step) => ({ ...step, quantitySource: { type: 'constant', value: 1 }, chargedOn: { basis: 'whole' }, chargedOnChoice: { whole: 'The whole wall', less: TEMPLATE.GB.less, takenOff: TAKEN_OFF } }))
    const unmeasuredLines = await linesOf(made.GB, line)
    check('a line that is no longer measured from photos is stored without the setting and without the words of the choice, even when they are sent', unmeasured.saved.ok && all3(unmeasuredLines, (step) => !!step && step.quantitySource?.type === 'constant' && !('chargedOn' in step) && !('chargedOnChoice' in step)), { status: unmeasured.saved.status, answer: unmeasured.saved.ok ? undefined : unmeasured.saved.json, lines: show(unmeasuredLines) })
  }

  // the prices route ("PUT /api/services/:id/pricing") cleans too, and keeps the service's own lines in step
  if (made.US) {
    const s = await stores(made.US)
    const usLine = TEMPLATE.US.line
    const rules = { ...s.rulesJson, workSteps: s.rules.map((step) => (step.id === usLine ? { ...step, chargedOn: { basis: 'less', less: 'windows\u0007 and {doors}' } } : step)) }
    const put = await http('PUT', `${app}/api/services/${made.US}/pricing`, { headers: us.cookie, body: { rules } })
    const after = await linesOf(made.US, usLine)
    const ok = (step: Step | undefined) => same(step?.chargedOn, { basis: 'less', less: 'windows and doors' })
    check('the prices route stores "less windows and doors" cleaned of a control character and braces, in the rules and in the service\'s own lines', put.ok && ok(after.rules) && ok(after.service), { status: put.status, answer: put.ok ? undefined : put.json, lines: show(after) })
  }

  // =========================================================================
  section('Charged on. The AI setup keeps the choice when the business recompiles or refines (a scripted answer, no model)')
  // =========================================================================
  {
    const pack = listPacks('GB').find((p) => p.id === TEMPLATE.GB.pack)
    const draft = clone(pack?.services.find((s) => s.name === EXTERIOR)?.draft) as ServiceDraftConfig | undefined
    if (!draft) {
      check('(the UK painting template has an exterior service)', false)
    } else {
      const chosen = { basis: 'less', less: TAKEN_OFF }
      const currentConfig: ServiceDraftConfig = { ...draft, pricing: { ...draft.pricing, workSteps: (draft.pricing.workSteps as Step[]).map((s) => (s.id === line ? { ...s, chargedOn: chosen } : s)) } }
      // the model's answer: the same lines, the wall rate raised to 20, and nothing said about what it is charged on
      const silent = (currentConfig.pricing.workSteps as Step[]).map((s) => (s.id === line ? { ...without(s, 'chargedOn', 'chargedOnChoice'), defaultCost: 20 } : s))
      const answer = JSON.stringify({
        instructions: [{ instruction: 'Walls are 20 a square metre now', action: 'applied', target: 'Exterior walls' }],
        updatedConfig: { ...currentConfig, pricing: { ...currentConfig.pricing, workSteps: silent } },
        addons: [],
        multipliers: [],
        ambiguities: [],
      })
      const compiled = finishCompile(answer, { description: 'Walls are 20 a square metre now', serviceName: EXTERIOR, currentConfig, currency: 'GBP' })
      const kept = lineIn(compiled.updatedConfig.pricing.workSteps as Step[], line)
      check('a recompile whose answer leaves out what the wall line is charged on keeps the business\'s "less windows and doors", and takes the new rate of 20', same(kept?.chargedOn, chosen) && !!kept?.chargedOnChoice && kept?.defaultCost === 20, kept)

      // a measured line of the answer that states words of its own, and no setting: the words are kept, no setting is guessed
      const ownWords = { whole: 'The whole fence', less: 'The fence less its gates', takenOff: 'gates' }
      const fresh = finishCompile(
        JSON.stringify({ instructions: [], updatedConfig: { ...draft, pricing: { ...draft.pricing, workSteps: (draft.pricing.workSteps as Step[]).map((s) => (s.id === line ? { ...without(s, 'chargedOn'), chargedOnChoice: ownWords } : s)) } }, addons: [], multipliers: [], ambiguities: [] }),
        { description: 'Fences priced by area', serviceName: EXTERIOR, currency: 'GBP' },
      )
      const freshLine = lineIn(fresh.updatedConfig.pricing.workSteps as Step[], line)
      check('a first compile keeps the words of the choice the answer wrote for a measured line, and sets no choice of its own', same(freshLine?.chargedOnChoice, ownWords) && !('chargedOn' in (freshLine ?? {})), freshLine)

      const refined = finishRefine(JSON.stringify({ updatedConfig: { ...currentConfig, pricing: { ...currentConfig.pricing, workSteps: silent } }, explanation: 'Raised the wall rate.' }), { message: 'Make the walls 20', currentConfig })
      const refinedLine = lineIn(refined.updatedConfig.pricing.workSteps as Step[], line)
      check('a refine whose answer leaves it out keeps "less windows and doors" too', same(refinedLine?.chargedOn, chosen), refinedLine)

      const notMeasured = finishRefine(JSON.stringify({ updatedConfig: { ...currentConfig, pricing: { ...currentConfig.pricing, workSteps: silent.map((s) => (s.id === line ? { ...s, quantitySource: { type: 'constant', value: 1 } } : s)) } } }), { message: 'Charge the walls as one fixed price', currentConfig })
      const nmLine = lineIn(notMeasured.updatedConfig.pricing.workSteps as Step[], line)
      check('…but a line the refine makes no longer measured from photos is given no setting', !!nmLine && !('chargedOn' in nmLine) && !('chargedOnChoice' in nmLine), nmLine)
    }
  }

  // =========================================================================
  section('Charged on in a browser: the services page and setup\'s "Check your prices"')
  // =========================================================================
  const { browserDeps } = await import('../browser.mjs')
  const browser = await browserDeps().chromium.launch()
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, reducedMotion: 'reduce', timezoneId: 'Europe/London', locale: 'en-GB' })
    await ctx.addCookies(browserCookies(gb))
    const p = await ctx.newPage()
    const errors: string[] = []
    p.on('pageerror', (error: Error) => errors.push(error.message))
    const next = () => p.getByRole('button', { name: 'Next', exact: true }).click()
    const fieldset = p.locator('[data-testid=charged-on]')
    const basis = async () => (await fieldset.count()) === 1 ? await fieldset.getAttribute('data-basis') : `${await fieldset.count()} controls`
    /** Open a service at "Pricing Setup", with one of its lines open */
    const openAt = async (name: string, lineName: string) => {
      await p.goto(`${app}/app/services`, { waitUntil: 'networkidle' })
      await p.locator('[data-testid=service-row]').filter({ has: p.getByText(name, { exact: true }) }).first().locator('[data-testid=service-edit]').click()
      await p.getByRole('button', { name: 'Next', exact: true }).waitFor({ timeout: 20_000 })
      await next() // scope & photos
      await next() // questions
      await next() // pricing
      const header = p.locator('[data-testid=step-header]', { hasText: lineName }).first()
      await header.waitFor({ timeout: 20_000 })
      await header.locator('p', { hasText: lineName }).first().click()
    }
    /** "Test & Publish", then save (every service here is switched off) */
    const save = async () => {
      await next()
      const button = p.locator('[data-testid=save-keep-off]')
      await button.waitFor({ timeout: 20_000 })
      const enabled = await button.isEnabled()
      if (enabled) {
        await button.click()
        await p.locator('[data-testid=service-form]').waitFor({ state: 'detached', timeout: 30_000 }).catch(() => undefined)
      }
      return enabled
    }

    // ---- a template's service: its own words, starting on "The whole wall" ----
    if (made.GB) {
      // the API sections above changed this one; a second service from the template is opened instead
      const fresh = await fromTemplate(gb, 'GB', (body) => { body.name = 'Exterior Painting (front)' })
      await openAt('Exterior Painting (front)', 'Exterior walls')
      const text = (await fieldset.count()) ? await fieldset.innerText() : ''
      const ticked = [await p.locator('[data-testid=charged-on-whole]').isChecked().catch(() => null), await p.locator('[data-testid=charged-on-less]').isChecked().catch(() => null)]
      check(`on the services page, the exterior wall line of a template's service asks "What do you charge this line on?" with nothing chosen yet, and says "${UNSET_NOTE}"`, (await basis()) === 'unset' && text.includes('What do you charge this line on?') && ticked[0] === false && ticked[1] === false && text.includes(UNSET_NOTE), { basis: await basis(), ticked, text })
      check('…its two choices are the template\'s words: "The whole wall" and "The wall less windows and doors"', text.includes('The whole wall') && text.includes('The wall less windows and doors'), text)
      await p.locator('[data-testid=charged-on-less]').check()
      check('…choosing the second one marks it chosen', (await basis()) === 'less')
      const saved = await save()
      const lines = await linesOf(fresh.id, line)
      check('…and saving stores "less windows and doors" on the line, in the service and in its prices', saved && same(lines.service?.chargedOn, { basis: 'less', less: TAKEN_OFF }) && same(lines.rules?.chargedOn, { basis: 'less', less: TAKEN_OFF }), { saved, lines: show(lines) })
      // the draft keeps the template's lines as they were made: the services page does not write its lines into it (T-201)
      console.log(`   the service's draft keeps the line as made: ${JSON.stringify(lines.draft?.chargedOn ?? null)}`)

      // a line that is not measured has no such question
      await openAt('Exterior Painting (front)', 'Access equipment')
      check('a price line that is not measured from photos ("Access equipment") has no such question', (await fieldset.count()) === 0)
    }

    // ---- a service made before the choice existed: no setting, the general words ----
    const old = await fromTemplate(gb, 'GB', (body) => {
      body.name = 'Exterior Painting (older)'
      const strip = (steps: WorkStepConfig[]) => (steps as Step[]).map((s) => without(s, 'chargedOn', 'chargedOnChoice'))
      body.workSteps = strip(body.workSteps)
      body.pricingRules = { ...body.pricingRules, workSteps: strip(body.pricingRules.workSteps) }
      body.draftConfig = { ...body.draftConfig, pricing: { ...body.draftConfig.pricing, workSteps: strip(body.draftConfig.pricing.workSteps) } }
    })
    if (old.id) {
      const before = await stores(old.id)
      check('(a service like one made before this ticket: its wall line has no setting and no words, in all three places)', [before.service, before.rules, before.draft].every((steps) => { const s = lineIn(steps, line); return !!s && !('chargedOn' in s) && !('chargedOnChoice' in s) }), show({ service: lineIn(before.service, line), rules: lineIn(before.rules, line), draft: lineIn(before.draft, line) }))
      await openAt('Exterior Painting (older)', 'Exterior walls')
      const radios = [await p.locator('[data-testid=charged-on-whole]').isChecked().catch(() => null), await p.locator('[data-testid=charged-on-less]').isChecked().catch(() => null)]
      const note = (await p.locator('[data-testid=charged-on-unset]').count()) ? (await p.locator('[data-testid=charged-on-unset]').innerText()).trim() : ''
      check(`on such a service nothing is chosen, and the line says "${UNSET_NOTE}"`, (await basis()) === 'unset' && radios[0] === false && radios[1] === false && note === UNSET_NOTE, { basis: await basis(), radios, note })
      const text = (await fieldset.count()) ? await fieldset.innerText() : ''
      check('…with the general words: "The whole of it, with nothing taken off" and "Less what you take off"', text.includes('The whole of it, with nothing taken off') && text.includes('Less what you take off'), text)
      const savedUntouched = await save()
      const after = await stores(old.id)
      check('saving that service without touching the choice changes none of its price lines, in any of the three places', savedUntouched && same(after.service, before.service) && same(after.rules, before.rules) && same(after.draft, before.draft), { saved: savedUntouched, service: lineIn(after.service, line), rules: lineIn(after.rules, line) })

      await openAt('Exterior Painting (older)', 'Exterior walls')
      await p.locator('[data-testid=charged-on-less]').check()
      const unnamed = (await p.locator('[data-testid=charged-on-unnamed]').count()) === 1
      await p.locator('[data-testid=charged-on-taken-off]').fill('  the windows  ')
      check('choosing "Less what you take off" there opens a box for the business\'s own words, and says the line is measured as before until something is typed', unnamed && (await basis()) === 'less')
      const savedWords = await save()
      const withWords = await linesOf(old.id, line)
      check('…saving stores "less the windows", the words cleaned, in the service and in its prices', savedWords && same(withWords.service?.chargedOn, { basis: 'less', less: 'the windows' }) && same(withWords.rules?.chargedOn, { basis: 'less', less: 'the windows' }), { saved: savedWords, lines: show(withWords) })

      await openAt('Exterior Painting (older)', 'Exterior walls')
      const shown = await p.locator('[data-testid=charged-on-taken-off]').inputValue().catch(() => '')
      await p.locator('[data-testid=charged-on-clear]').click()
      check('opened again, it shows "the windows" in the box; "Clear my choice" puts it back to not chosen', shown === 'the windows' && (await basis()) === 'unset', { shown, basis: await basis() })
      const savedClear = await save()
      const cleared = await linesOf(old.id, line)
      check('…and saving then stores no setting on the line', savedClear && !!cleared.service && !('chargedOn' in cleared.service) && !!cleared.rules && !('chargedOn' in cleared.rules), { saved: savedClear, lines: show(cleared) })
    } else {
      check('(a service without the setting could be made)', false, old.problem)
    }
    await ctx.close()

    // ---- setup: a new UK business picks painting, and chooses on "Check your prices" ----
    const fresh = await h.business('t225cs', { region: 'GB', currency: 'GBP' })
    const sctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, reducedMotion: 'reduce', timezoneId: 'Europe/London', locale: 'en-GB' })
    await sctx.addCookies(browserCookies(fresh))
    const sp = await sctx.newPage()
    sp.on('pageerror', (error: Error) => errors.push(error.message))
    await sp.goto(`${app}/app/onboarding`, { waitUntil: 'networkidle' })
    await sp.getByTestId('trade-option').filter({ hasText: TEMPLATE.GB.trade }).first().click({ timeout: 30_000 })
    await sp.getByRole('button', { name: 'Continue' }).click()
    await sp.getByText('Looks right — continue').click({ timeout: 30_000 })
    const at = await sp.getByText('These are my prices').waitFor({ timeout: 30_000 }).then(() => true, () => false)
    const control = sp.locator('[data-testid=charged-on]')
    const count = await control.count()
    const setupText = count ? await control.first().innerText() : ''
    check('in setup, "Check your prices" asks what the exterior wall line is charged on, once, with the template\'s two choices and nothing chosen yet', at && count === 1 && (await control.first().getAttribute('data-basis')) === 'unset' && setupText.includes('The whole wall') && setupText.includes('The wall less windows and doors'), { at, count, setupText, page: at ? undefined : (await sp.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 300) })
    if (count === 1) {
      await control.locator('[data-testid=charged-on-less]').check()
      check('…choosing "The wall less windows and doors" marks it chosen', (await control.getAttribute('data-basis')) === 'less')
      await sp.getByRole('button', { name: 'These are my prices' }).click()
      await sp.getByRole('button', { name: /Create \d+ services? & finish/ }).click({ timeout: 20_000 })
      // the services are made one after another; the last step follows
      for (let i = 0; i < 60 && !(await rows('services', `tenant_id=eq.${fresh.tenantId}&name=eq.${encodeURIComponent(EXTERIOR)}&select=id`))[0]; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
      const svc = (await rows('services', `tenant_id=eq.${fresh.tenantId}&name=eq.${encodeURIComponent(EXTERIOR)}&select=id`))[0]
      const lines = svc ? await linesOf(String(svc.id), line) : {}
      check('…and finishing setup makes the exterior service with "less windows and doors" on its wall line, in all three places', !!svc && all3(lines, (step) => same(step?.chargedOn, { basis: 'less', less: TAKEN_OFF })), svc ? show(lines) : 'no exterior service was made')
    }
    await sctx.close()
    check('no error was thrown in the browser by any of this', errors.length === 0, errors.slice(0, 3))
  } finally {
    await browser.close()
  }
}
