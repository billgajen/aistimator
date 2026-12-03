'use client'

/**
 * Onboarding interview (T-106) — conversational setup that replaces the
 * 5-step wizard for the default path. Scripted flow with AI at the seams
 * (service extraction T-105, pricing compilation T-104); flow control is
 * deterministic. Target: signup → first test quote in under 10 minutes.
 *
 * T-150 flow: "What kind of work do you do?" (trade template, or "Something
 * else" → website / describe) → tick services → price the unpriced ones →
 * "Check your prices" (every path) → basics → create → a guided test quote.
 *
 * T-222: nothing here can fail silently any more.
 *   - Reading a website and compiling prices are background jobs (lib/use-setup-job): the page
 *     shows what is happening, and a failure is one plain sentence with "Try again". Every answer
 *     of our API is read through `apiFetch`, which never shows an error's own text.
 *   - What the business has typed and chosen is kept in this tab (sessionStorage), so a reload
 *     comes back to the same step, and a job that was running is picked up again.
 *   - The pricing review is the shared one (CompileReview): what cannot work, what must be
 *     decided, two worked examples. "Skip for now" says what it means: the service is saved as
 *     "Not priced", hidden from customers, and its typed words are kept with it.
 *   - Creating the services is safe to repeat: each has its own name for the request, so a
 *     second try never makes a second copy. The last step says, service by service, what was
 *     created and which ones are "Not priced".
 */

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { CompileResult, PricingSource, RegionCode, ServiceReadiness } from '@qolumns/shared'
import { countryCurrency, marketOf, regionFor, taxLabelOf } from '@qolumns/shared/src/countries'
import { useCurrencyChoices } from '@/components/country/use-choice-lists'
import { DEFAULT_REGION, NOT_PRICED_LABEL, SETUP_JOB_STEPS, SKIP_PRICING_EXPLAINED, getRegion, readinessLabel, regionForTimeZone, reviewBlocker, currencySymbol as symbolFor } from '@qolumns/shared'
import { apiFetch } from '@/lib/api-fetch'
import { newRequestKey, useSetupJob } from '@/lib/use-setup-job'
import { CompileReview } from '@/components/services/CompileReview'
import { packForBusiness, packsForBusiness, pricedForCountry } from '@/lib/vertical-packs'
import { applyCompile, isUnpriced, packServices, servicePayload, type DraftService } from '@/lib/onboarding-service'
import { OTHER_TRADE } from '@/lib/trades'
import type { VerticalPack } from '@/lib/vertical-packs/types'
import { TradeStep } from './TradeStep'
import { CheckPricesStep } from './CheckPricesStep'
import { TestQuoteStep } from './TestQuoteStep'
import { LogoUpload } from '@/components/settings/LogoUpload'

interface OnboardingFlowProps {
  businessName: string
  tenantKey: string
  appOrigin: string
  /** T-149: the business's own quote page, shown first on the last step */
  quoteLink: string | null
  /** T-133: tenant region (US for new signups, GB for legacy tenants) */
  initialRegion: RegionCode
  /** T-226: where the business is (ISO 3166), and whether it chose it on the sign-up form */
  initialCountry: string
  countryChosen?: boolean
  initialCurrency: string
  initialTaxEnabled: boolean
  /** DB decimal rate (0.2 = 20%) or null */
  initialTaxRate: number | null
  /** T-150: a previous answer to "What kind of work do you do?" */
  initialTrade: string | null
  initialTradeOther: string
  /** T-225: a template picked on the site before signing up; it starts ticked on the first screen, nothing more */
  pickedTemplate?: string | null
}

type Step = 'trade' | 'source' | 'extracting' | 'services' | 'pricing' | 'prices' | 'basics' | 'creating' | 'test'

/** T-222: what the last step says about each service it tried to create */
interface CreatedService {
  name: string
  /** 'failed' = it could not be saved (the sentence says why); otherwise what it is now */
  state: ServiceReadiness | 'failed'
  message?: string
}

/** T-222: what of setup is kept in this tab, so a reload comes back to the same place */
interface KeptSetup {
  step: Step
  sourceMode: 'website' | 'describe'
  websiteUrl: string
  businessDescription: string
  fromTemplate: boolean
  services: DraftService[]
  pricingQueue: number[]
  pricingIndex: number
  pricingText: string
  createKeys: Record<string, string>
  /** The basics: the region the business was shown (it follows its time zone before anything is saved), and what it changed */
  region: RegionCode
  /** T-226 */
  country?: string
  currency: string
  taxEnabled: boolean
  taxLabel: string
  taxRatePct: number
  serviceArea: string
}
const KEPT_VERSION = 'qolumns-setup-v1'
/** A step that only exists while something works: after a reload the page comes back to the step before it */
const settledStep = (step: Step): Step => (step === 'extracting' ? 'source' : step === 'creating' ? 'basics' : step)

export function OnboardingFlow({
  businessName,
  tenantKey,
  quoteLink,
  initialRegion,
  initialCountry,
  countryChosen = false,
  initialCurrency,
  initialTaxEnabled,
  initialTaxRate,
  initialTrade,
  initialTradeOther,
  pickedTemplate = null,
}: OnboardingFlowProps) {
  const router = useRouter()
  const [step, setStep] = useState<Step>('trade')
  const [error, setError] = useState<string | null>(null)
  const [savingTrade, setSavingTrade] = useState(false)
  // T-150: services came from a trade template (their rates are starting points)
  const [fromTemplate, setFromTemplate] = useState(false)

  // Source step ("Something else")
  const [sourceMode, setSourceMode] = useState<'website' | 'describe'>('website')
  const [websiteUrl, setWebsiteUrl] = useState('')
  const [businessDescription, setBusinessDescription] = useState('')
  // T-133: region first — it decides currency, units and which packs fit
  const [region, setRegion] = useState<RegionCode>(initialRegion)
  // T-226: the country (money, dates, postcode, tax word); region is its market (which templates)
  const [country, setCountry] = useState(initialCountry)
  const regionDef = regionFor(region, country)
  // Extracted services
  const [services, setServices] = useState<DraftService[]>([])

  // Pricing interview
  const [pricingQueue, setPricingQueue] = useState<number[]>([])
  const [pricingIndex, setPricingIndex] = useState(0)
  const [pricingText, setPricingText] = useState('')
  const [compileResult, setCompileResult] = useState<CompileResult | null>(null)
  const [compileJobId, setCompileJobId] = useState<string | null>(null)
  /** The words the result on screen was made from */
  const [compiledFrom, setCompiledFrom] = useState('')

  // Basics
  const [currency, setCurrency] = useState(initialCurrency || 'USD')
  // T-226: the market's templates; for a country other than the template's own, without its prices ("Set your prices")
  const availablePacks = useMemo(() => packsForBusiness(region, country, currency), [region, country, currency])
  const [taxEnabled, setTaxEnabled] = useState(initialTaxEnabled)
  const [taxLabel, setTaxLabel] = useState(regionFor(initialRegion, initialCountry).copy.taxLabel)
  const [taxRatePct, setTaxRatePct] = useState(
    initialTaxRate !== null ? Math.round(initialTaxRate * 100) : 20
  )
  const [serviceArea, setServiceArea] = useState('')
  // T-152: optional logo, uploaded straight away (the Branding upload)
  const [logoUrl, setLogoUrl] = useState<string | null>(null)
  const [logoError, setLogoError] = useState<string | null>(null)

  // Creation
  const [createdCount, setCreatedCount] = useState(0)
  /** T-222: what became of each service on the last step, by name */
  const [created, setCreated] = useState<CreatedService[]>([])
  /** T-222: each service's own name for "create this", kept so that a second try never makes a second copy */
  const createKeys = useRef<Record<string, string>>({})

  /** The services a website or a description gave, as setup holds them */
  const takeServices = (found: Array<{ name: string; description: string; draft: DraftService['draft'] }>, pagesRead: string[]) => {
    const told: PricingSource =
      sourceMode === 'website'
        ? { kind: 'website', url: websiteUrl.trim(), pages: pagesRead, at: new Date().toISOString(), compiled: true }
        : { kind: 'typed', text: businessDescription.trim(), at: new Date().toISOString(), compiled: true }
    setServices(found.map((svc) => ({ ...svc, addons: [], multipliers: [], selected: true, told })))
    setError(null)
    setStep('services')
  }

  // T-222: the two pieces of AI work of setup are background jobs
  const extractJob = useSetupJob('site_services', {
    slot: 'setup:services',
    // after a reload: the services of the job that was reading, or its plain failure
    onResumed: (outcome) => {
      if (outcome.ok) {
        takeServices(outcome.result.services, outcome.result.pagesRead)
        extractJob.done(outcome.jobId)
      } else setError(outcome.message)
    },
  })
  const pricingSlot = step === 'pricing' && pricingQueue[pricingIndex] !== undefined ? `setup:pricing:${pricingQueue[pricingIndex]}` : null
  const pricingJob = useSetupJob('compile', {
    slot: pricingSlot,
    onResumed: (outcome) => {
      if (!outcome.ok) return
      setCompileResult(outcome.result)
      setCompileJobId(outcome.jobId)
    },
  })
  const compiling = pricingJob.state.working

  // T-222: setup is kept in this tab. A reload comes back to the same step with everything typed.
  const keptKey = `${KEPT_VERSION}:${tenantKey}`
  const restored = useRef(false)
  /** The basics came back from what was kept: the time zone does not choose the region a second time */
  const keptBasics = useRef(false)
  useEffect(() => {
    if (restored.current) return
    restored.current = true
    try {
      const raw = window.sessionStorage.getItem(keptKey)
      if (!raw) return
      const kept = JSON.parse(raw) as Partial<KeptSetup>
      if (!kept || !Array.isArray(kept.services) || typeof kept.step !== 'string') return
      setSourceMode(kept.sourceMode === 'describe' ? 'describe' : 'website')
      setWebsiteUrl(typeof kept.websiteUrl === 'string' ? kept.websiteUrl : '')
      setBusinessDescription(typeof kept.businessDescription === 'string' ? kept.businessDescription : '')
      setFromTemplate(kept.fromTemplate === true)
      setServices(kept.services)
      setPricingQueue(Array.isArray(kept.pricingQueue) ? kept.pricingQueue : [])
      setPricingIndex(typeof kept.pricingIndex === 'number' ? kept.pricingIndex : 0)
      setPricingText(typeof kept.pricingText === 'string' ? kept.pricingText : '')
      createKeys.current = kept.createKeys && typeof kept.createKeys === 'object' ? kept.createKeys : {}
      // the currency a price was typed and shown in must be the one it comes back in
      if (typeof kept.region === 'string') setRegion(getRegion(kept.region).code)
      if (typeof kept.country === 'string' && kept.country) setCountry(kept.country)
      if (typeof kept.currency === 'string' && kept.currency) setCurrency(kept.currency)
      if (typeof kept.taxEnabled === 'boolean') setTaxEnabled(kept.taxEnabled)
      if (typeof kept.taxLabel === 'string') setTaxLabel(kept.taxLabel)
      if (typeof kept.taxRatePct === 'number') setTaxRatePct(kept.taxRatePct)
      if (typeof kept.serviceArea === 'string') setServiceArea(kept.serviceArea)
      keptBasics.current = true
      // the last step is not come back to: its services are made, and the services page shows them
      if (kept.step !== 'test') setStep(settledStep(kept.step as Step))
    } catch {
      // nothing kept, or it cannot be read: setup starts from the top
    }
  }, [keptKey])
  useEffect(() => {
    if (!restored.current) return
    try {
      if (step === 'test') window.sessionStorage.removeItem(keptKey)
      else if (step !== 'trade' || services.length > 0) {
        const kept: KeptSetup = { step, sourceMode, websiteUrl, businessDescription, fromTemplate, services, pricingQueue, pricingIndex, pricingText, createKeys: createKeys.current, region, country, currency, taxEnabled, taxLabel, taxRatePct, serviceArea }
        window.sessionStorage.setItem(keptKey, JSON.stringify(kept))
      }
    } catch {
      // a full or switched-off store: setup works, it is only not kept over a reload
    }
  }, [keptKey, step, sourceMode, websiteUrl, businessDescription, fromTemplate, services, pricingQueue, pricingIndex, pricingText, region, country, currency, taxEnabled, taxLabel, taxRatePct, serviceArea])

  const currencySymbol = symbolFor(currency, regionDef.locale)
  // T-226: every ISO 4217 currency, named in the visitor's language (a currency is chosen, never typed)
  // T-226: the full list once the page has loaded (use-choice-lists.ts says why)
  const currencyChoices = useCurrencyChoices(currency)

  /** T-226: choosing a country applies its market, currency and tax word (all still editable) */
  const handleCountryChange = (code: string) => {
    setCountry(code)
    setRegion(marketOf(code))
    setCurrency(countryCurrency(code))
    setTaxLabel(taxLabelOf(code))
  }

  // T-220: a business that has not started setup begins on the region its own time zone says (a business
  // in London was being set up as United States, the default, and quoted in dollars). It is only where the
  // choice starts: the business sees it, and can change it, before anything is saved.
  useEffect(() => {
    // T-222: a setup that came back from what was kept in this tab already has its region
    if (keptBasics.current) return
    if (initialTrade !== null || initialRegion !== DEFAULT_REGION) return
    // T-226: a country chosen on the sign-up form is the business's own choice: the time zone never overrides it
    if (countryChosen) return
    let zone: string | null = null
    try {
      zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    } catch {
      zone = null
    }
    const fromZone = regionForTimeZone(zone)
    if (fromZone && fromZone !== initialRegion) {
      const next = getRegion(fromZone)
      setRegion(next.code)
      setCountry(next.code)
      setCurrency(next.currency)
      setTaxLabel(next.copy.taxLabel)
    }
  }, [initialTrade, initialRegion, countryChosen])

  /** T-150: save the trade answer, then go to its template or to "tell us about it" */
  const handleChooseTrade = async (trades: string[], otherText: string) => {
    const isOther = trades[0] === OTHER_TRADE
    setSavingTrade(true)
    setError(null)
    // T-204: every trade picked, in the order picked
    const res = await apiFetch('/api/tenant', { method: 'PUT', json: { trades, tradeOther: isOther ? otherText : null }, fallback: 'Your answer could not be saved. Try again.' })
    setSavingTrade(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    if (isOther) {
      setFromTemplate(false)
      setStep('source')
    } else {
      handleApplyPacks(trades)
    }
  }

  /** T-150: set up by hand instead; the dashboard stops sending them here */
  const handleSkip = async () => {
    await apiFetch('/api/onboarding/skip', { method: 'POST', timeoutMs: 10_000 })
    router.push('/app/services')
  }

  /**
   * T-113: apply a vertical pack — no network, no AI, instant.
   * T-204: every picked trade's services are offered, trade by trade (`packServices`).
   */
  const handleApplyPacks = (packIds: string[]) => {
    const offered = packServices(packIds.map((id) => packForBusiness(id, region, country, currency)).filter((pack): pack is VerticalPack => Boolean(pack)))
    if (offered.length === 0) return
    setFromTemplate(true)
    setServices(offered)
    setError(null)
    setStep('services')
  }

  /** Step 1 → 2: the business's services, from its website or its own description (a background job) */
  const handleExtract = async () => {
    setError(null)
    setStep('extracting')
    const outcome = await extractJob.run('/api/services/ai-draft/extract-from-website', sourceMode === 'website' ? { url: websiteUrl.trim() } : { text: businessDescription.trim() })
    if (!outcome.ok) {
      // a plain sentence; what was typed is still in its box, and the button reads "Try again"
      setError(outcome.message)
      setStep('source')
      return
    }
    extractJob.done(outcome.jobId)
    takeServices(outcome.result.services, outcome.result.pagesRead)
  }

  /** Step 2 → 3: confirm service selection, queue unpriced ones for interview */
  const handleConfirmServices = () => {
    // T-226: a template without prices for this country (structure only) goes straight to "Set your prices",
    // where every line is filled in; asking "How do you charge…?" for each of its services first was a detour
    const blankTemplate = fromTemplate && !pricedForCountry({ region }, country)
    const queue = services
      .map((svc, i) => ({ svc, i }))
      .filter(({ svc }) => svc.selected && isUnpriced(svc) && !blankTemplate)
      .map(({ i }) => i)
    setPricingQueue(queue)
    setPricingIndex(0)
    setPricingText('')
    setCompileResult(null)
    setStep(queue.length > 0 ? 'pricing' : 'prices')
  }

  /** Pricing interview: compile the plain-language description for the current service (a background job) */
  const handleCompilePricing = async () => {
    const svcIndex = pricingQueue[pricingIndex]
    if (svcIndex === undefined || !pricingText.trim() || compiling) return
    const svc = services[svcIndex]
    if (!svc) return
    setError(null)
    const typed = pricingText
    const outcome = await pricingJob.run('/api/services/ai-draft/compile', {
      description: typed,
      serviceName: svc.name,
      serviceDescription: svc.description,
      currentConfig: svc.draft,
      currency,
      // the drafts beside this one are not saved yet: their names go with the request, for the overlap note
      otherServiceNames: services.filter((other, i) => i !== svcIndex && other.selected).map((other) => other.name),
    })
    if (!outcome.ok) return // the plain sentence is in pricingJob.state.error; the words stay in the box
    setCompiledFrom(typed)
    setCompileResult(outcome.result)
    setCompileJobId(outcome.jobId)
  }

  /** Accept compiled pricing and advance the interview */
  const handleAcceptPricing = () => {
    const svcIndex = pricingQueue[pricingIndex]
    if (svcIndex === undefined || !compileResult || reviewBlocker(compileResult)) return
    const told: PricingSource = { kind: 'typed', text: compiledFrom || pricingText, at: new Date().toISOString(), compiled: true }
    setServices((prev) => prev.map((svc, i) => (i === svcIndex ? applyCompile(svc, compileResult, told) : svc)))
    pricingJob.done(compileJobId)
    advancePricing()
  }

  /**
   * "Skip for now", or giving up after a failure: the service stays as it is (it will be saved as
   * "Not priced"), and whatever the business typed about its prices is kept with it, so the words
   * are never lost and can be run again from the service's pricing page.
   */
  const handleSkipPricing = () => {
    const svcIndex = pricingQueue[pricingIndex]
    const typed = pricingText.trim()
    if (svcIndex !== undefined && typed) {
      const told: PricingSource = { kind: 'typed', text: typed, at: new Date().toISOString(), compiled: false }
      setServices((prev) => prev.map((svc, i) => (i === svcIndex ? { ...svc, told } : svc)))
    }
    pricingJob.done(compileJobId)
    advancePricing()
  }

  const advancePricing = () => {
    setCompileResult(null)
    setCompileJobId(null)
    setCompiledFrom('')
    setPricingText('')
    setError(null)
    pricingJob.clear()
    if (pricingIndex + 1 < pricingQueue.length) {
      setPricingIndex(pricingIndex + 1)
    } else {
      // T-150: every path checks its prices before the basics
      setStep('prices')
    }
  }

  /** Step 4 → 5: save tenant basics, then create all services. Safe to press again: nothing is made twice. */
  const handleFinish = async () => {
    setError(null)
    setStep('creating')
    setCreatedCount(0)

    // Tenant basics. NOTE: API expects tax rate as DECIMAL 0-1 (see CHANGELOG tax lessons)
    const areaValues = serviceArea
      .split(',')
      .map((v) => v.trim())
      .filter((v) => v.length > 0)
    const tenantRes = await apiFetch('/api/tenant', {
      method: 'PUT', // the tenant route exports PUT (verified: PATCH 405s)
      json: {
        country,
        currency,
        taxEnabled,
        ...(taxEnabled && { taxLabel, taxRate: Math.min(100, Math.max(0, taxRatePct)) / 100 }),
        serviceAreaMode: areaValues.length > 0 ? 'postcode_allowlist' : 'none',
        serviceAreaValues: areaValues,
        // T-152: they pressed "These are my prices" to get here
        pricesChecked: true,
      },
      fallback: 'Your business settings could not be saved. Try again.',
    })
    if (!tenantRes.ok) {
      setError(tenantRes.message)
      setStep('basics')
      return
    }

    // Create services (same payload shape as bulk import; lib/onboarding-service). Each has its own
    // name for the request (T-222), so a second press after a failure makes nothing twice.
    const results: CreatedService[] = []
    let made = 0
    for (const [index, svc] of services.entries()) {
      if (!svc.selected) continue
      const key = (createKeys.current[String(index)] ??= newRequestKey())
      const res = await apiFetch<{ service?: { id: string; active: boolean }; readiness?: { state: ServiceReadiness; problem: string | null } }>('/api/services', {
        method: 'POST',
        json: servicePayload(svc, key),
        fallback: 'This service could not be saved.',
      })
      if (res.ok && res.data?.service) {
        made++
        setCreatedCount(made)
        results.push({ name: svc.name, state: res.data.readiness?.state ?? (res.data.service.active ? 'ready' : 'not_priced'), message: res.data.readiness?.problem ?? undefined })
      } else {
        results.push({ name: svc.name, state: 'failed', message: res.ok ? 'This service could not be saved.' : res.message })
      }
    }
    setCreated(results)

    const failed = results.filter((r) => r.state === 'failed')
    if (failed.length > 0) {
      // nothing is hidden: which ones, and why. Pressing the button again tries only what is missing.
      setError(
        `${failed.length === 1 ? `"${failed[0]!.name}" could not be saved` : `${failed.length} services could not be saved (${failed.map((f) => `"${f.name}"`).join(', ')})`}: ${failed[0]!.message ?? 'Try again.'} ${made > 0 ? 'The others were saved. ' : ''}Press the button again to try again; nothing is created twice.`
      )
      setStep('basics')
      return
    }
    setStep('test')
  }

  const currentPricingService =
    step === 'pricing' && pricingQueue[pricingIndex] !== undefined
      ? services[pricingQueue[pricingIndex]!]
      : undefined

  const selectedCount = services.filter((s) => s.selected).length

  return (
    <div className="mx-auto max-w-2xl">
      {/* Progress */}
      <div className="mb-8 flex items-center gap-2">
        {(['trade', 'services', 'prices', 'basics', 'test'] as const).map((s, i) => {
          const stepOrder: Step[] = ['trade', 'services', 'prices', 'basics', 'test']
          const shown: Step =
            step === 'source' || step === 'extracting' ? 'trade'
              : step === 'pricing' ? 'prices'
                : step === 'creating' ? 'basics'
                  : step
          const currentIdx = stepOrder.indexOf(shown)
          return (
            <div
              key={s}
              className={`h-1.5 flex-1 rounded-full transition-colors ${
                i <= currentIdx ? 'bg-secondary' : 'bg-border'
              }`}
            />
          )
        })}
      </div>

      {error && step !== 'source' && step !== 'trade' && (
        <div className="mb-6 rounded-lg border border-danger-line bg-danger-light p-3 text-sm text-danger">
          {error}
        </div>
      )}

      {/* STEP: trade (T-150) */}
      {step === 'trade' && (
        <TradeStep
          businessName={businessName}
          country={country}
          onCountryChange={handleCountryChange}
          packs={availablePacks}
          initialTrade={initialTrade ?? pickedTemplate}
          initialOther={initialTradeOther}
          saving={savingTrade}
          error={error}
          onChoose={handleChooseTrade}
          onSkip={handleSkip}
        />
      )}

      {/* STEP: source ("Something else") */}
      {step === 'source' && !extractJob.state.working && (
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-text-primary">
            Tell us about {businessName}
          </h1>
          <p className="mt-2 text-text-secondary">Where should we learn about your services?</p>

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setSourceMode('website')}
              className={`rounded-xl border p-4 text-left transition-colors ${
                sourceMode === 'website' ? 'border-primary bg-surface' : 'border-border hover:border-border-strong'
              }`}
            >
              <div className="font-semibold text-text-primary">Read my website</div>
              <div className="mt-1 text-sm text-text-secondary">We&apos;ll read your services and pricing pages</div>
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('describe')}
              className={`rounded-xl border p-4 text-left transition-colors ${
                sourceMode === 'describe' ? 'border-primary bg-surface' : 'border-border hover:border-border-strong'
              }`}
            >
              <div className="font-semibold text-text-primary">I&apos;ll describe it</div>
              <div className="mt-1 text-sm text-text-secondary">Tell us what you offer in your own words</div>
            </button>
          </div>

          <div className="mt-4">
            {sourceMode === 'website' ? (
              <input
                type="url"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && websiteUrl.trim()) handleExtract()
                }}
                placeholder="www.yourbusiness.com"
                className="w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
                autoFocus
              />
            ) : (
              <textarea
                value={businessDescription}
                onChange={(e) => setBusinessDescription(e.target.value)}
                rows={5}
                placeholder="Say what you offer and how you usually charge for it, the way you'd explain it to a customer."
                className="w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
                autoFocus
              />
            )}
          </div>

          {error && (
            <div className="mt-3 rounded-lg border border-danger-line bg-danger-light p-3 text-sm text-danger">{error}</div>
          )}

          <div className="mt-4 flex items-center justify-between">
            <button
              type="button"
              onClick={handleExtract}
              disabled={sourceMode === 'website' ? !websiteUrl.trim() : !businessDescription.trim()}
              className="inline-flex items-center rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Continue
            </button>
            <button
              type="button"
              onClick={() => {
                setStep('trade')
                setError(null)
              }}
              className="text-sm text-text-muted hover:text-text-secondary"
            >
              Back
            </button>
          </div>
        </div>
      )}

      {/* STEP: extracting */}
      {(step === 'extracting' || (step === 'source' && extractJob.state.working)) && (
        <div className="flex flex-col items-center py-16" aria-live="polite" data-testid="setup-extracting">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          <p className="mt-4 font-medium text-text-primary">
            {extractJob.state.step ?? (sourceMode === 'website' ? SETUP_JOB_STEPS.site_services[0] : 'Understanding your services…')}
          </p>
          <p className="mt-1 text-sm text-text-muted">This usually takes less than a minute. If you reload this page, it carries on from here.</p>
        </div>
      )}

      {/* STEP: services review */}
      {step === 'services' && (
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-text-primary">
            Here&apos;s what we found
          </h1>
          <p className="mt-2 text-text-secondary">
            Untick anything you don&apos;t offer. You can edit everything later.
          </p>

          <div className="mt-6 space-y-3">
            {services.map((svc, index) => (
              <Fragment key={index}>
              {/* T-204: with more than one trade picked, each trade's services sit under its name */}
              {svc.trade && svc.trade !== services[index - 1]?.trade && new Set(services.map((s) => s.trade)).size > 1 && (
                <h2 className="pt-2 text-sm font-semibold text-text-secondary first:pt-0" data-testid="setup-trade-heading">{svc.trade}</h2>
              )}
              <label
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
                  svc.selected ? 'border-primary' : 'border-border opacity-60'
                }`}
              >
                <input
                  type="checkbox"
                  checked={svc.selected}
                  onChange={() =>
                    setServices((prev) =>
                      prev.map((s, i) => (i === index ? { ...s, selected: !s.selected } : s))
                    )
                  }
                  className="mt-1 h-4 w-4 rounded-sm border-border text-primary"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-text-primary">{svc.name}</div>
                  {svc.description && (
                    <div className="mt-0.5 text-sm text-text-secondary">{svc.description}</div>
                  )}
                  <div className="mt-1 text-xs text-text-muted">
                    {isUnpriced(svc)
                      ? "No pricing found — we'll ask you next"
                      : `${svc.draft.pricing.workSteps.length} priced item${svc.draft.pricing.workSteps.length === 1 ? '' : 's'}. You'll check the prices next`}
                  </div>
                </div>
              </label>
              </Fragment>
            ))}
          </div>

          <div className="mt-6 flex items-center gap-3">
            <button
              type="button"
              onClick={handleConfirmServices}
              disabled={selectedCount === 0}
              className="inline-flex items-center rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Looks right — continue
            </button>
            <button
              type="button"
              onClick={() => {
                setStep('trade')
                setError(null)
              }}
              className="text-sm text-text-muted hover:text-text-secondary"
            >
              Start over
            </button>
          </div>
        </div>
      )}

      {/* STEP: pricing interview */}
      {step === 'pricing' && currentPricingService && (
        <div>
          <p className="text-sm font-medium text-text-muted">
            Pricing {pricingIndex + 1} of {pricingQueue.length}
          </p>
          <h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight text-text-primary">
            How do you charge for {currentPricingService.name}?
          </h1>
          <p className="mt-2 text-text-secondary">
            Explain it the way you would to a customer — rates, extras, minimums. We&apos;ll turn it
            into pricing rules and show you exactly what they&apos;ll do.
          </p>

          {!compileResult && (
            <>
              <textarea
                value={pricingText}
                onChange={(e) => {
                  setPricingText(e.target.value)
                  if (pricingJob.state.error) pricingJob.clear()
                }}
                rows={5}
                placeholder={`e.g. "${currencySymbol}120 call-out covers the first hour, then ${currencySymbol}45/hour. Add 20% for weekend jobs. Minimum charge ${currencySymbol}150."`}
                className="mt-4 w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
                autoFocus
                disabled={compiling}
                data-testid="pricing-text"
              />
              {compiling && (
                <p className="mt-3 text-sm font-medium text-text-primary" aria-live="polite" data-testid="compile-steps">
                  {pricingJob.state.step ?? SETUP_JOB_STEPS.compile[0]}{' '}
                  <span className="font-normal text-text-muted">This usually takes less than half a minute. If you reload this page, it carries on from here.</span>
                </p>
              )}
              {pricingJob.state.error && !compiling && (
                <div className="mt-3 rounded-lg border border-danger-line bg-danger-light p-3 text-sm text-danger" role="alert" data-testid="compile-error">
                  {pricingJob.state.error} What you typed is still here.
                </div>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleCompilePricing}
                  disabled={!pricingText.trim() || compiling}
                  className="inline-flex items-center rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  data-testid="set-pricing"
                >
                  {compiling ? 'Working…' : pricingJob.state.error ? 'Try again' : 'Set Pricing'}
                </button>
                <button
                  type="button"
                  onClick={handleSkipPricing}
                  disabled={compiling}
                  className="inline-flex min-h-11 items-center text-sm text-text-secondary underline underline-offset-2 hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50"
                  data-testid="skip-pricing"
                >
                  Skip for now
                </button>
              </div>
              {/* T-222: what skipping means, in so many words */}
              <p className="mt-2 text-xs text-text-muted" data-testid="skip-explained">{SKIP_PRICING_EXPLAINED}</p>
            </>
          )}

          {compileResult && (
            <div className="mt-4 space-y-4">
              <CompileReview
                result={compileResult}
                serviceName={currentPricingService.name}
                serviceDescription={currentPricingService.description}
                currencySymbol={currencySymbol}
                otherServiceNames={services.filter((other) => other !== currentPricingService && other.selected).map((other) => other.name)}
                onChange={setCompileResult}
                rephraseHint={'Press "Let me rephrase", say it in your description, and try again.'}
              />

              {reviewBlocker(compileResult) && (
                <p className="text-sm text-tertiary" role="status" data-testid="review-blocker">
                  {reviewBlocker(compileResult)}
                </p>
              )}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleAcceptPricing}
                  disabled={Boolean(reviewBlocker(compileResult))}
                  className="inline-flex items-center rounded-lg bg-secondary px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  data-testid="accept-pricing"
                >
                  That&apos;s right
                </button>
                <button
                  type="button"
                  onClick={() => {
                    // the words come back into the box, to be changed
                    if (compiledFrom) setPricingText(compiledFrom)
                    pricingJob.done(compileJobId)
                    setCompileResult(null)
                    setCompileJobId(null)
                  }}
                  className="inline-flex items-center rounded-lg border border-border px-5 py-2.5 text-sm font-medium text-text-secondary hover:bg-surface"
                >
                  Let me rephrase
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP: check your prices (T-150) */}
      {step === 'prices' && (
        <CheckPricesStep
          services={services.map((svc, index) => ({ index, svc })).filter(({ svc }) => svc.selected)}
          fromTemplate={fromTemplate}
          blankPrices={fromTemplate && !pricedForCountry({ region }, country)}
          currency={currency}
          locale={regionDef.locale}
          currencySymbol={currencySymbol}
          onChange={(index, next) => setServices((prev) => prev.map((s, i) => (i === index ? next : s)))}
          onConfirm={() => {
            setError(null)
            setStep('basics')
          }}
          onBack={() => setStep('services')}
        />
      )}

      {/* STEP: basics */}
      {step === 'basics' && (
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-text-primary">
            Last step — the basics
          </h1>

          <div className="mt-6 space-y-5">
            <div>
              <label className="mb-1 block text-sm font-medium text-text-secondary">Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                data-testid="currency-select"
                className="w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
              >
                {currencyChoices.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-xl border border-border p-4">
              <label className="flex cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  checked={taxEnabled}
                  onChange={(e) => setTaxEnabled(e.target.checked)}
                  className="h-4 w-4 rounded-sm border-border text-primary"
                />
                <span className="text-sm font-medium text-text-primary">
                  Add {regionDef.copy.taxLabel.toLowerCase()} to estimates
                </span>
              </label>
              {taxEnabled && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-text-muted">Tax name</label>
                    <input
                      type="text"
                      value={taxLabel}
                      onChange={(e) => setTaxLabel(e.target.value)}
                      placeholder={regionDef.copy.taxLabel}
                      className="w-full rounded-lg border border-border px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-text-muted">Rate (%)</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={taxRatePct}
                      onChange={(e) => setTaxRatePct(parseFloat(e.target.value) || 0)}
                      className="w-full rounded-lg border border-border px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2"
                    />
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium text-text-secondary">
                Service area <span className="font-normal text-text-muted">(optional)</span>
              </label>
              <input
                type="text"
                value={serviceArea}
                onChange={(e) => setServiceArea(e.target.value)}
                placeholder={`${regionDef.copy.postalCodeLabel}s or prefixes, comma-separated — e.g. ${regionDef.copy.postalPrefixExample}`}
                className="w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
              />
              <p className="mt-1 text-xs text-text-muted">
                Leave blank to accept quote requests from anywhere
              </p>
            </div>

            {/* T-152: optional, skippable */}
            <div data-testid="setup-logo">
              <span className="mb-1 block text-sm font-medium text-text-secondary">
                Your logo <span className="font-normal text-text-muted">(optional)</span>
              </span>
              <p className="text-xs text-text-muted">
                Shown on your quote page and estimates. You can skip this and add it later in Settings → Branding.
              </p>
              <LogoUpload logoUrl={logoUrl} onChange={(_, url) => setLogoUrl(url)} onError={setLogoError} />
              {logoError && (
                <p className="mt-2 text-sm text-danger" role="alert">
                  {logoError}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleFinish}
            className="mt-6 inline-flex items-center rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90"
          >
            Create {selectedCount} service{selectedCount === 1 ? '' : 's'} &amp; finish
          </button>
        </div>
      )}

      {/* STEP: creating */}
      {step === 'creating' && (
        <div className="flex flex-col items-center py-16">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          <p className="mt-4 font-medium text-text-primary">
            Creating your services… {createdCount}/{selectedCount}
          </p>
        </div>
      )}

      {/* STEP: guided test quote (T-150) */}
      {step === 'test' && created.some((c) => c.state !== 'ready') && (
        <div className="mb-6 rounded-xl border border-tertiary-line bg-background p-4" role="note" data-testid="setup-not-ready">
          <h2 className="text-sm font-bold text-tertiary">
            {created.filter((c) => c.state !== 'ready').length === 1 ? 'One service is not switched on yet' : `${created.filter((c) => c.state !== 'ready').length} services are not switched on yet`}
          </h2>
          <ul className="mt-2 space-y-1.5 text-sm text-text-primary">
            {created
              .filter((c) => c.state !== 'ready')
              .map((c) => (
                <li key={c.name} data-testid="setup-not-ready-item">
                  <span className="font-medium">{c.name}</span>{' '}
                  <span className="rounded-sm border border-tertiary-line px-1.5 py-0.5 text-xs font-medium text-tertiary">{c.state === 'failed' ? 'Not saved' : (readinessLabel(c.state as ServiceReadiness)?.label ?? NOT_PRICED_LABEL)}</span>
                  <span className="text-text-secondary"> {c.state === 'not_priced' ? 'Customers do not see it, and no price is sent for it, until you set its prices.' : (c.message ?? '')}</span>
                </li>
              ))}
          </ul>
          <a href="/app/services" className="mt-3 inline-flex min-h-11 items-center rounded-lg border border-field bg-white px-4 text-sm font-medium text-text-primary hover:bg-surface" data-testid="setup-set-prices">
            Set prices
          </a>
        </div>
      )}
      {step === 'test' && created.length > 0 && created.every((c) => c.state !== 'ready') && (
        <p className="text-sm text-text-secondary" data-testid="setup-none-ready">
          None of your services is switched on yet, so there is nothing for a customer to ask for. Set the prices of at least one, and your request form is ready.
        </p>
      )}
      {step === 'test' && (created.length === 0 || created.some((c) => c.state === 'ready')) && (
        <TestQuoteStep
          createdCount={created.length > 0 ? created.filter((c) => c.state === 'ready').length : createdCount}
          quoteLink={quoteLink}
          locale={regionDef.locale}
          fallbackCurrency={currency}
        />
      )}
    </div>
  )
}
