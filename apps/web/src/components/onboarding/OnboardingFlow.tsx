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
 */

import { Fragment, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { ServiceDraftConfig, AddonConfig, MultiplierConfig, RegionCode } from '@qolumns/shared'
import { DEFAULT_REGION, getRegion, regionForTimeZone, currencySymbol as symbolFor } from '@qolumns/shared'
import { describePricingRules } from '@/lib/pricing-describe'
import type { LeftOut } from '@/lib/pricing-left-out'
import { LeftOutNote } from '@/components/services/LeftOutNote'
import { PricingFlagsNote } from '@/components/services/PricingFlagsNote'
import type { PricingFlag } from '@qolumns/shared'
import { listPacks, getPack } from '@/lib/vertical-packs'
import { isUnpriced, packServices, servicePayload, type DraftService } from '@/lib/onboarding-service'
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
  initialCurrency: string
  initialTaxEnabled: boolean
  /** DB decimal rate (0.2 = 20%) or null */
  initialTaxRate: number | null
  /** T-150: a previous answer to "What kind of work do you do?" */
  initialTrade: string | null
  initialTradeOther: string
}

type Step = 'trade' | 'source' | 'extracting' | 'services' | 'pricing' | 'prices' | 'basics' | 'creating' | 'test'

export function OnboardingFlow({
  businessName,
  quoteLink,
  initialRegion,
  initialCurrency,
  initialTaxEnabled,
  initialTaxRate,
  initialTrade,
  initialTradeOther,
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
  const regionDef = getRegion(region)
  // T-113: vertical pack templates for this region
  const availablePacks = listPacks(region).filter((p) => p.region === region)

  // Extracted services
  const [services, setServices] = useState<DraftService[]>([])

  // Pricing interview
  const [pricingQueue, setPricingQueue] = useState<number[]>([])
  const [pricingIndex, setPricingIndex] = useState(0)
  const [pricingText, setPricingText] = useState('')
  const [compiling, setCompiling] = useState(false)
  const [compileResult, setCompileResult] = useState<{
    updatedConfig: ServiceDraftConfig
    addons: AddonConfig[]
    multipliers: MultiplierConfig[]
    ambiguities: string[]
    /** T-201: what did not fit in one service, by name */
    leftOut?: LeftOut
    /** T-204: what is still loose in the compiled prices */
    flags?: PricingFlag[]
  } | null>(null)

  // Basics
  const [currency, setCurrency] = useState(initialCurrency || 'USD')
  const [taxEnabled, setTaxEnabled] = useState(initialTaxEnabled)
  const [taxLabel, setTaxLabel] = useState(getRegion(initialRegion).copy.taxLabel)
  const [taxRatePct, setTaxRatePct] = useState(
    initialTaxRate !== null ? Math.round(initialTaxRate * 100) : 20
  )
  const [serviceArea, setServiceArea] = useState('')
  // T-152: optional logo, uploaded straight away (the Branding upload)
  const [logoUrl, setLogoUrl] = useState<string | null>(null)
  const [logoError, setLogoError] = useState<string | null>(null)

  // Creation
  const [createdCount, setCreatedCount] = useState(0)

  const currencySymbol = symbolFor(currency, regionDef.locale)

  /** T-133: choosing a region applies its defaults (all still editable) */
  const handleRegionChange = (code: string) => {
    const next = getRegion(code)
    setRegion(next.code)
    setCurrency(next.currency)
    setTaxLabel(next.copy.taxLabel)
  }

  // T-220: a business that has not started setup begins on the region its own time zone says (a business
  // in London was being set up as United States, the default, and quoted in dollars). It is only where the
  // choice starts: the business sees it, and can change it, before anything is saved.
  useEffect(() => {
    if (initialTrade !== null || initialRegion !== DEFAULT_REGION) return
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
      setCurrency(next.currency)
      setTaxLabel(next.copy.taxLabel)
    }
  }, [initialTrade, initialRegion])

  /** T-150: save the trade answer, then go to its template or to "tell us about it" */
  const handleChooseTrade = async (trades: string[], otherText: string) => {
    const isOther = trades[0] === OTHER_TRADE
    setSavingTrade(true)
    setError(null)
    try {
      const res = await fetch('/api/tenant', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        // T-204: every trade picked, in the order picked
        body: JSON.stringify({ trades, tradeOther: isOther ? otherText : null }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error?.message || 'Could not save your answer')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your answer')
      setSavingTrade(false)
      return
    }
    setSavingTrade(false)
    if (isOther) {
      setFromTemplate(false)
      setStep('source')
    } else {
      handleApplyPacks(trades)
    }
  }

  /** T-150: set up by hand instead; the dashboard stops sending them here */
  const handleSkip = async () => {
    await fetch('/api/onboarding/skip', { method: 'POST' }).catch(() => undefined)
    router.push('/app/services')
  }

  /**
   * T-113: apply a vertical pack — no network, no AI, instant.
   * T-204: every picked trade's services are offered, trade by trade (`packServices`).
   */
  const handleApplyPacks = (packIds: string[]) => {
    const offered = packServices(packIds.map((id) => getPack(id)).filter((pack): pack is VerticalPack => Boolean(pack)))
    if (offered.length === 0) return
    setFromTemplate(true)
    setServices(offered)
    setError(null)
    setStep('services')
  }

  /** Step 1 → 2: extract services from website or description */
  const handleExtract = async () => {
    setError(null)
    setStep('extracting')
    try {
      const res = await fetch('/api/services/ai-draft/extract-from-website', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          sourceMode === 'website'
            ? { url: websiteUrl.trim() }
            : { text: businessDescription.trim() }
        ),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error?.message || 'Extraction failed')
      if (!data.services?.length) {
        throw new Error(
          sourceMode === 'website'
            ? 'No services found on that site. Try describing your services instead.'
            : 'No services could be identified. Try adding more detail about what you offer.'
        )
      }
      setServices(
        data.services.map(
          (svc: { name: string; description: string; draft: ServiceDraftConfig }) => ({
            ...svc,
            addons: [],
            multipliers: [],
            selected: true,
          })
        )
      )
      setStep('services')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
      setStep('source')
    }
  }

  /** Step 2 → 3: confirm service selection, queue unpriced ones for interview */
  const handleConfirmServices = () => {
    const queue = services
      .map((svc, i) => ({ svc, i }))
      .filter(({ svc }) => svc.selected && isUnpriced(svc))
      .map(({ i }) => i)
    setPricingQueue(queue)
    setPricingIndex(0)
    setPricingText('')
    setCompileResult(null)
    setStep(queue.length > 0 ? 'pricing' : 'prices')
  }

  /** Pricing interview: compile the plain-language description for the current service */
  const handleCompilePricing = async () => {
    const svcIndex = pricingQueue[pricingIndex]
    if (svcIndex === undefined || !pricingText.trim() || compiling) return
    const svc = services[svcIndex]
    if (!svc) return
    setCompiling(true)
    setError(null)
    try {
      const res = await fetch('/api/services/ai-draft/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: pricingText,
          serviceName: svc.name,
          serviceDescription: svc.description,
          currentConfig: svc.draft,
          currency,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error?.message || 'Failed to compile pricing')
      setCompileResult(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compile pricing')
    } finally {
      setCompiling(false)
    }
  }

  /** Accept compiled pricing and advance the interview */
  const handleAcceptPricing = () => {
    const svcIndex = pricingQueue[pricingIndex]
    if (svcIndex === undefined || !compileResult) return
    setServices((prev) =>
      prev.map((svc, i) =>
        i === svcIndex
          ? {
              ...svc,
              draft: compileResult.updatedConfig,
              addons: compileResult.addons,
              multipliers: compileResult.multipliers,
            }
          : svc
      )
    )
    advancePricing()
  }

  const advancePricing = () => {
    setCompileResult(null)
    setPricingText('')
    setError(null)
    if (pricingIndex + 1 < pricingQueue.length) {
      setPricingIndex(pricingIndex + 1)
    } else {
      // T-150: every path checks its prices before the basics
      setStep('prices')
    }
  }

  /** Step 4 → 5: save tenant basics, then create all services */
  const handleFinish = async () => {
    setError(null)
    setStep('creating')
    setCreatedCount(0)

    try {
      // Tenant basics. NOTE: API expects tax rate as DECIMAL 0-1 (see CHANGELOG tax lessons)
      const areaValues = serviceArea
        .split(',')
        .map((v) => v.trim())
        .filter((v) => v.length > 0)
      const tenantRes = await fetch('/api/tenant', {
        method: 'PUT', // the tenant route exports PUT (verified: PATCH 405s)
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          region,
          currency,
          taxEnabled,
          ...(taxEnabled && { taxLabel, taxRate: Math.min(100, Math.max(0, taxRatePct)) / 100 }),
          serviceAreaMode: areaValues.length > 0 ? 'postcode_allowlist' : 'none',
          serviceAreaValues: areaValues,
          // T-152: they pressed "These are my prices" to get here
          pricesChecked: true,
        }),
      })
      if (!tenantRes.ok) {
        // Guard: error responses may have no JSON body (e.g. 405)
        const data = await tenantRes.json().catch(() => null)
        throw new Error(data?.error?.message || `Failed to save business settings (${tenantRes.status})`)
      }

      // Create services (same payload shape as bulk import; lib/onboarding-service)
      let created = 0
      for (const svc of services.filter((s) => s.selected)) {
        const res = await fetch('/api/services', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(servicePayload(svc)),
        })
        if (res.ok) {
          created++
          setCreatedCount(created)
        }
      }

      if (created === 0) {
        throw new Error('No services could be created — please try again')
      }
      setStep('test')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
      setStep('basics')
    }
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
          region={region}
          onRegionChange={handleRegionChange}
          packs={availablePacks}
          initialTrade={initialTrade}
          initialOther={initialTradeOther}
          saving={savingTrade}
          error={error}
          onChoose={handleChooseTrade}
          onSkip={handleSkip}
        />
      )}

      {/* STEP: source ("Something else") */}
      {step === 'source' && (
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
      {step === 'extracting' && (
        <div className="flex flex-col items-center py-16">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          <p className="mt-4 font-medium text-text-primary">
            {sourceMode === 'website'
              ? 'Reading your website...'
              : 'Understanding your services...'}
          </p>
          <p className="mt-1 text-sm text-text-muted">This takes up to 30 seconds</p>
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
                onChange={(e) => setPricingText(e.target.value)}
                rows={5}
                placeholder={`e.g. "${currencySymbol}120 call-out covers the first hour, then ${currencySymbol}45/hour. Add 20% for weekend jobs. Minimum charge ${currencySymbol}150."`}
                className="mt-4 w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
                autoFocus
                disabled={compiling}
              />
              <div className="mt-4 flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleCompilePricing}
                  disabled={!pricingText.trim() || compiling}
                  className="inline-flex items-center rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {compiling ? 'Compiling…' : 'Set Pricing'}
                </button>
                <button
                  type="button"
                  onClick={advancePricing}
                  className="text-sm text-text-muted hover:text-text-secondary"
                >
                  Skip for now
                </button>
              </div>
            </>
          )}

          {compileResult && (
            <div className="mt-4 space-y-4">
              <div className="rounded-xl border border-border bg-surface p-4">
                <h3 className="mb-3 text-sm font-bold text-text-primary">
                  Here&apos;s what your pricing will do:
                </h3>
                <div className="space-y-3">
                  {describePricingRules(
                    {
                      baseFee: compileResult.updatedConfig.pricing.baseFee,
                      minimumCharge: compileResult.updatedConfig.pricing.minimumCharge,
                      workSteps: compileResult.updatedConfig.pricing.workSteps,
                      addons: compileResult.addons,
                      multipliers: compileResult.multipliers,
                      suggestedFields: compileResult.updatedConfig.suggestedFields,
                      expectedSignals: compileResult.updatedConfig.expectedSignals,
                    },
                    currencySymbol
                  ).map((section) => (
                    <div key={section.title}>
                      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">
                        {section.title}
                      </p>
                      <ul className="space-y-1">
                        {section.lines.map((line, i) => (
                          <li key={i} className="flex items-start gap-2 text-sm text-text-primary">
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-secondary" />
                            {line}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>

              <LeftOutNote leftOut={compileResult.leftOut} />
              {/* T-204: what is still loose in the compiled prices; it never blocks carrying on */}
              <PricingFlagsNote
                flags={compileResult.flags}
                testId="compile-flags"
                title="Worth a look"
                hint="Say in your description what each one depends on and try again, or carry on and link them later on Services."
              />

              {compileResult.ambiguities.length > 0 && (
                <div className="rounded-lg border border-tertiary-line bg-tertiary-light p-4">
                  <h4 className="mb-2 text-sm font-bold text-tertiary">
                    A few things weren&apos;t clear:
                  </h4>
                  <ul className="list-inside list-disc space-y-1 text-sm text-tertiary">
                    {compileResult.ambiguities.map((q, i) => (
                      <li key={i}>{q}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleAcceptPricing}
                  className="inline-flex items-center rounded-lg bg-secondary px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                >
                  That&apos;s right
                </button>
                <button
                  type="button"
                  onClick={() => setCompileResult(null)}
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
                className="w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
              >
                <option value="USD">USD — US Dollar</option>
                <option value="GBP">GBP — British Pound</option>
                <option value="EUR">EUR — Euro</option>
                <option value="CAD">CAD — Canadian Dollar</option>
                <option value="AUD">AUD — Australian Dollar</option>
                <option value="NZD">NZD — New Zealand Dollar</option>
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
      {step === 'test' && (
        <TestQuoteStep
          createdCount={createdCount}
          quoteLink={quoteLink}
          locale={regionDef.locale}
          fallbackCurrency={currency}
        />
      )}
    </div>
  )
}
