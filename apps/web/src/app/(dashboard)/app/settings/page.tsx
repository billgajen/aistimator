'use client'

import { CustomerContactSettings } from '@/components/settings/CustomerContactSettings'
import { BenchmarkSharing } from '@/components/settings/BenchmarkSharing'
import { ChangePassword } from '@/components/settings/ChangePassword'
import { CustomerReminderSetting } from '@/components/settings/CustomerReminderSetting'
import { PDF_ONLY_LINE, PdfOnlyTag } from '@/components/dashboard/PdfOnlyTag'
import { contactRequirementOf } from '@/lib/contact-rules'
import { areaInputHint, formatAreaInput, parseAreaInput } from '@/lib/service-area-input'
import { useState, useEffect, useCallback } from 'react'
import type { ServiceAreaMode, RegionCode, UnitSystem } from '@qolumns/shared'
import { DATA_DELETION_PATH, getRegion, listRegions, regionForTimeZone } from '@qolumns/shared'

export const dynamic = 'force-dynamic'

const CURRENCIES = [
  { code: 'USD', label: 'USD - US Dollar', symbol: '$' },
  { code: 'GBP', label: 'GBP - British Pound', symbol: '£' },
  { code: 'EUR', label: 'EUR - Euro', symbol: '€' },
  { code: 'CAD', label: 'CAD - Canadian Dollar', symbol: '$' },
  { code: 'AUD', label: 'AUD - Australian Dollar', symbol: '$' },
  { code: 'NZD', label: 'NZD - New Zealand Dollar', symbol: '$' },
]

const SERVICE_AREA_MODES: { value: ServiceAreaMode; label: string; description: string }[] = [
  { value: 'none', label: 'No restrictions', description: 'Accept quotes from anywhere' },
  {
    value: 'postcode_allowlist',
    label: 'Postcode/ZIP allowlist',
    description: 'Only accept quotes from specific postcodes or ZIP codes',
  },
  {
    value: 'county_state',
    label: 'County/State',
    description: 'Only accept quotes from specific states, or counties with their state',
  },
]

interface TenantTemplate {
  showLineItems: boolean
  includeAssumptions: boolean
  includeExclusions: boolean
  validityDays: number
}

interface TenantSettings {
  id: string
  name: string
  region: RegionCode
  unitSystem: UnitSystem | null
  currency: string
  taxEnabled: boolean
  taxLabel: string | null
  taxRate: number
  serviceAreaMode: ServiceAreaMode
  serviceAreaValues: string[]
  notificationEmail: string | null
  defaultTermsText: string | null
  templateJson: TenantTemplate
}

/**
 * Settings → Business (T-152: the first tab of the Settings area).
 * Notifications moved to its own tab (/app/settings/notifications).
 */
export default function SettingsPage() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [settings, setSettings] = useState<TenantSettings | null>(null)
  const [userEmail, setUserEmail] = useState<string>('')

  // Form state
  const [name, setName] = useState('')
  const [currency, setCurrency] = useState('USD')
  const [region, setRegion] = useState<RegionCode>('US')
  const [unitSystem, setUnitSystem] = useState<UnitSystem | null>(null)
  // T-214: shown only for a business the calendar or the assistant is open for (the answer carries them only then)
  const [timeZone, setTimeZone] = useState<string | null>(null)
  // T-220: the region that time zone belongs to, where that is certain (the notice under Region)
  const zoneRegion = regionForTimeZone(timeZone)
  const [basedIn, setBasedIn] = useState<string | null>(null)
  // T-220: the business's own phone number (optional)
  const [businessPhone, setBusinessPhone] = useState('')
  const [taxEnabled, setTaxEnabled] = useState(false)
  const [taxLabel, setTaxLabel] = useState('')
  const [taxRatePercent, setTaxRatePercent] = useState('0')
  const [serviceAreaMode, setServiceAreaMode] = useState<ServiceAreaMode>('none')
  const [serviceAreaInput, setServiceAreaInput] = useState('')

  // Quote Template state
  const [showLineItems, setShowLineItems] = useState(true)
  const [includeAssumptions, setIncludeAssumptions] = useState(true)
  const [includeExclusions, setIncludeExclusions] = useState(true)
  const [validityDays, setValidityDays] = useState('30')
  const [defaultTermsText, setDefaultTermsText] = useState('')


  const fetchSettings = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const res = await fetch('/api/tenant')
      const data = await res.json()

      if (!res.ok) {
        throw new Error(data.error?.message || 'Failed to fetch settings')
      }

      const tenant = data.tenant as TenantSettings
      setSettings(tenant)
      setUserEmail(data.user?.email || '')

      // Populate form
      setName(tenant.name)
      setCurrency(tenant.currency)
      setRegion(tenant.region)
      setUnitSystem(tenant.unitSystem)
      const more = tenant as unknown as { timeZone?: string | null; basedIn?: string; businessPhone?: string }
      setBusinessPhone(more.businessPhone ?? '')
      setTimeZone(more.timeZone === undefined ? null : (more.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone))
      setBasedIn(more.basedIn === undefined ? null : more.basedIn)
      setTaxEnabled(tenant.taxEnabled)
      setTaxLabel(tenant.taxLabel || '')
      setTaxRatePercent(((tenant.taxRate || 0) * 100).toString())
      setServiceAreaMode(tenant.serviceAreaMode)
      setServiceAreaInput(formatAreaInput(tenant.serviceAreaValues, tenant.serviceAreaMode))

      // Quote Template fields
      const template = tenant.templateJson || {
        showLineItems: true,
        includeAssumptions: true,
        includeExclusions: true,
        validityDays: 30,
      }
      setShowLineItems(template.showLineItems)
      setIncludeAssumptions(template.includeAssumptions)
      setIncludeExclusions(template.includeExclusions)
      setValidityDays(template.validityDays.toString())
      setDefaultTermsText(tenant.defaultTermsText || '')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch settings')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchSettings()
  }, [fetchSettings])

  const handleSave = async (
    section: 'business' | 'tax' | 'serviceArea' | 'quoteTemplate'
  ) => {
    setSaving(true)
    setError(null)
    setSuccess(false)

    try {
      let updates: Record<string, unknown> = {}

      if (section === 'business') {
        if (!/^[A-Za-z]{3}$/.test(currency.trim())) {
          throw new Error('Currency must be a 3-letter ISO code, e.g. USD')
        }
        updates = { name, region, unitSystem, currency: currency.trim().toUpperCase(), businessPhone, ...(basedIn !== null && { basedIn }), ...(timeZone !== null && { timeZone }) }
      } else if (section === 'tax') {
        updates = {
          taxEnabled,
          taxLabel: taxLabel || null,
          taxRate: parseFloat(taxRatePercent) / 100 || 0,
        }
      } else if (section === 'serviceArea') {
        // T-201: a "County/State" entry may hold a comma ("Harris County, TX"), so those are one to a line
        const values = parseAreaInput(serviceAreaInput, serviceAreaMode)
        updates = {
          serviceAreaMode,
          serviceAreaValues: values,
        }
      } else if (section === 'quoteTemplate') {
        updates = {
          templateJson: {
            showLineItems,
            includeAssumptions,
            includeExclusions,
            validityDays: parseInt(validityDays) || 30,
          },
          defaultTermsText: defaultTermsText || null,
        }
      }

      const res = await fetch('/api/tenant', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      })

      const data = await res.json()

      if (!res.ok) {
        throw new Error(data.error?.message || 'Failed to save settings')
      }

      setSettings(data.tenant)
      setSuccess(true)
      setTimeout(() => setSuccess(false), 3000)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div>
        <div className="flex min-h-[400px] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      </div>
    )
  }

  return (
    <div>

      {/* Success message */}
      {success && (
        <div className="mb-4 rounded-xl bg-secondary-light p-4">
          <div className="flex">
            <svg className="h-5 w-5 text-secondary" viewBox="0 0 20 20" fill="currentColor">
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                clipRule="evenodd"
              />
            </svg>
            <p className="ml-3 text-sm text-secondary">Settings saved successfully</p>
          </div>
        </div>
      )}

      {/* Error message */}
      {error && (
        <div className="mb-4 rounded-xl bg-danger-light p-4">
          <div className="flex">
            <svg className="h-5 w-5 text-danger" viewBox="0 0 20 20" fill="currentColor">
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
                clipRule="evenodd"
              />
            </svg>
            <p className="ml-3 text-sm text-danger">{error}</p>
            <button
              onClick={() => setError(null)}
              className="ml-auto text-danger hover:text-danger"
            >
              <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                  clipRule="evenodd"
                />
              </svg>
            </button>
          </div>
        </div>
      )}

      <div className="space-y-6">
        {/* Business Info */}
        <div className="rounded-xl bg-surface p-6 shadow-warm">
          <h2 className="text-lg font-medium text-text-primary">Business Information</h2>
          <p className="mt-1 text-sm text-text-muted">Basic information about your business</p>

          <div className="mt-6 grid gap-6 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-text-secondary">Business Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border px-3 py-2 focus:border-primary focus:outline-none focus:ring-2"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-text-secondary">Contact Email</label>
              <input
                type="email"
                value={userEmail}
                className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-text-muted"
                disabled
              />
              <p className="mt-1 text-xs text-text-muted">Email is managed through your account</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-text-secondary">Region</label>
              <select
                value={region}
                onChange={(e) => {
                  // Choosing a region applies its defaults; each stays overridable
                  const next = getRegion(e.target.value)
                  setRegion(next.code)
                  setCurrency(next.currency)
                  setUnitSystem(null)
                }}
                className="mt-1 w-full rounded-xl border border-border px-3 py-2 focus:border-primary focus:outline-none focus:ring-2"
              >
                {listRegions().map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.name}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-text-muted">
                Sets currency, units, tax wording and {getRegion(region).copy.postalCodeLabel} format on your estimates
              </p>
              {/* T-220: a business whose time zone is another region's than the one saved here: its prices and
                  dates are written that region's way everywhere (estimates, emails, calls) */}
              {zoneRegion && zoneRegion !== region ? (
                <p className="mt-2 rounded-xl border border-border-strong bg-surface px-3 py-2 text-sm text-text-primary" role="status" data-testid="region-mismatch">
                  Your time zone is in {getRegion(zoneRegion).name}, and this says {getRegion(region).name}. Your prices are shown in {getRegion(region).currency} and your dates are written the {getRegion(region).name} way, on estimates, in emails and on calls. If your business is in {getRegion(zoneRegion).name}, choose it here and save.
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor="business-phone" className="block text-sm font-medium text-text-secondary">Business phone <span className="font-normal text-text-muted">(optional)</span></label>
              <input id="business-phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={30} value={businessPhone} onChange={(e) => setBusinessPhone(e.target.value)} className="mt-1 w-full rounded-xl border border-border px-3 py-2 focus:border-primary focus:outline-none focus:ring-2" data-testid="business-phone" />
              <p className="mt-1 text-xs text-text-muted">When you add one, your customers see it in the emails about their bookings and about anything passed on to you, and your assistant gives it to a caller who asks for a number. Leave it empty and nothing mentions a phone.</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-text-secondary">Currency</label>
              <input
                type="text"
                list="currency-options"
                value={currency}
                maxLength={3}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className="mt-1 w-full rounded-xl border border-border px-3 py-2 uppercase focus:border-primary focus:outline-none focus:ring-2"
              />
              <datalist id="currency-options">
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </datalist>
              <p className="mt-1 text-xs text-text-muted">Any 3-letter ISO currency code</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-text-secondary">Units</label>
              <select
                value={unitSystem ?? ''}
                onChange={(e) =>
                  setUnitSystem(e.target.value === '' ? null : (e.target.value as UnitSystem))
                }
                className="mt-1 w-full rounded-xl border border-border px-3 py-2 focus:border-primary focus:outline-none focus:ring-2"
              >
                <option value="">
                  Region default ({getRegion(region).unitSystem === 'imperial' ? 'feet, sq ft' : 'metres, sqm'})
                </option>
                <option value="imperial">Imperial (feet, sq ft, gallons)</option>
                <option value="metric">Metric (metres, sqm, litres)</option>
              </select>
            </div>
          </div>

          {(timeZone !== null || basedIn !== null) && (
            <div className="mt-6 grid gap-6 sm:grid-cols-2" data-testid="business-location">
              {basedIn !== null && (
                <div>
                  <label htmlFor="based-in" className="block text-sm font-medium text-text-secondary">Based in</label>
                  <input id="based-in" type="text" maxLength={80} value={basedIn} onChange={(e) => setBasedIn(e.target.value)} placeholder="Your town or city" className="mt-1 w-full rounded-xl border border-border px-3 py-2 focus:border-primary focus:outline-none focus:ring-2" />
                  <p className="mt-1 text-xs text-text-muted">Your assistant says where you are based when a caller asks whether you cover a place and you have set no service area.</p>
                </div>
              )}
              {timeZone !== null && (
                <div>
                  <label htmlFor="time-zone" className="block text-sm font-medium text-text-secondary">Time zone</label>
                  <select id="time-zone" value={timeZone} onChange={(e) => setTimeZone(e.target.value)} className="mt-1 w-full rounded-xl border border-border px-3 py-2 focus:border-primary focus:outline-none focus:ring-2">
                    {[timeZone, ...((Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []).filter((z) => z !== timeZone)].map((z) => (
                      <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-text-muted">Your working hours and every booked time are shown in this zone. Changing it moves how booked times are shown, not when they are.</p>
                </div>
              )}
            </div>
          )}

          <div className="mt-6 flex justify-end">
            <button
              onClick={() => handleSave('business')}
              disabled={saving}
              className="inline-flex items-center rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Business Info'}
            </button>
          </div>
        </div>

        {/* Tax Settings */}
        <div className="rounded-xl bg-surface p-6 shadow-warm">
          <h2 className="text-lg font-medium text-text-primary">Tax Settings</h2>
          <p className="mt-1 text-sm text-text-muted">Configure how taxes are calculated on quotes</p>

          <div className="mt-6">
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={taxEnabled}
                onChange={(e) => setTaxEnabled(e.target.checked)}
                className="h-4 w-4 rounded-sm border-border text-primary"
              />
              <span className="text-sm font-medium text-text-secondary">Enable tax on quotes</span>
            </label>
          </div>

          {taxEnabled && (
            <div className="mt-6 grid gap-6 sm:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-text-secondary">Tax Label</label>
                <input
                  type="text"
                  value={taxLabel}
                  onChange={(e) => setTaxLabel(e.target.value)}
                  placeholder={`${getRegion(region).copy.taxLabel} (region default)`}
                  className="mt-1 w-full rounded-xl border border-border px-3 py-2 focus:border-primary focus:outline-none focus:ring-2"
                />
                <p className="mt-1 text-xs text-text-muted">
                  This label appears on quotes (e.g., VAT, GST, Sales Tax)
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium text-text-secondary">Tax Rate (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={taxRatePercent}
                  onChange={(e) => setTaxRatePercent(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border px-3 py-2 focus:border-primary focus:outline-none focus:ring-2"
                />
                <p className="mt-1 text-xs text-text-muted">Enter as percentage (e.g., 20 for 20%)</p>
              </div>
            </div>
          )}

          <div className="mt-6 flex justify-end">
            <button
              onClick={() => handleSave('tax')}
              disabled={saving}
              className="inline-flex items-center rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Tax Settings'}
            </button>
          </div>
        </div>

        {/* Service Area */}
        <div className="rounded-xl bg-surface p-6 shadow-warm">
          <h2 className="text-lg font-medium text-text-primary">Service Area</h2>
          <p className="mt-1 text-sm text-text-muted">Define where you provide services</p>

          <div className="mt-6 space-y-4">
            {SERVICE_AREA_MODES.map((mode) => (
              <label key={mode.value} className="flex items-start gap-3">
                <input
                  type="radio"
                  name="serviceArea"
                  value={mode.value}
                  checked={serviceAreaMode === mode.value}
                  onChange={(e) => setServiceAreaMode(e.target.value as ServiceAreaMode)}
                  className="mt-1 h-4 w-4 border-border text-primary"
                />
                <div>
                  <span className="text-sm font-medium text-text-secondary">{mode.label}</span>
                  <p className="text-xs text-text-muted">{mode.description}</p>
                </div>
              </label>
            ))}
          </div>

          {serviceAreaMode !== 'none' && (
            <div className="mt-6">
              <label className="block text-sm font-medium text-text-secondary">
                {serviceAreaMode === 'postcode_allowlist'
                  ? 'Allowed Postcodes/ZIP Codes'
                  : 'Allowed Counties/States'}
              </label>
              <textarea
                value={serviceAreaInput}
                onChange={(e) => setServiceAreaInput(e.target.value)}
                placeholder={
                  serviceAreaMode === 'postcode_allowlist'
                    ? 'Enter postcodes separated by commas or one per line\ne.g., SW1A, W1, EC1, 10001, 90210'
                    : 'One per line\ne.g.\nTexas\nHarris County, TX'
                }
                rows={4}
                className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2"
              />
              <p className="mt-1 text-xs text-text-muted">
                {areaInputHint(serviceAreaMode)}
              </p>
            </div>
          )}

          <div className="mt-6 flex justify-end">
            <button
              onClick={() => handleSave('serviceArea')}
              disabled={saving}
              className="inline-flex items-center rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Service Area'}
            </button>
          </div>
        </div>

        {/* Quote Template Settings */}
        <div className="rounded-xl bg-surface p-6 shadow-warm">
          <h2 className="text-lg font-medium text-text-primary">Quote Template</h2>
          {/* T-201: says which settings reach the customer's page and which only the PDF */}
          <p className="mt-1 text-sm text-text-muted" data-testid="quote-template-intro">
            {PDF_ONLY_LINE}
          </p>

          <div className="mt-6 space-y-4">
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={showLineItems}
                onChange={(e) => setShowLineItems(e.target.checked)}
                className="h-4 w-4 rounded-sm border-border text-primary"
              />
              <div>
                <span className="text-sm font-medium text-text-secondary">Show line items</span>
                <PdfOnlyTag />
                <p className="text-xs text-text-muted">Print the price lines on the PDF</p>
              </div>
            </label>

            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={includeAssumptions}
                onChange={(e) => setIncludeAssumptions(e.target.checked)}
                className="h-4 w-4 rounded-sm border-border text-primary"
              />
              <div>
                <span className="text-sm font-medium text-text-secondary">Include assumptions</span>
                <PdfOnlyTag />
                <p className="text-xs text-text-muted">
                  Print the assumptions on the PDF (e.g., &quot;Clear access to work area&quot;)
                </p>
              </div>
            </label>

            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={includeExclusions}
                onChange={(e) => setIncludeExclusions(e.target.checked)}
                className="h-4 w-4 rounded-sm border-border text-primary"
              />
              <div>
                <span className="text-sm font-medium text-text-secondary">Include exclusions</span>
                <PdfOnlyTag />
                <p className="text-xs text-text-muted">
                  Print the exclusions on the PDF (e.g., &quot;Materials not included&quot;)
                </p>
              </div>
            </label>
          </div>

          <div className="mt-6 grid gap-6 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-text-secondary">
                Quote Validity (days)
              </label>
              <input
                type="number"
                min="1"
                max="365"
                value={validityDays}
                onChange={(e) => setValidityDays(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border px-3 py-2 focus:border-primary focus:outline-none focus:ring-2"
              />
              <p className="mt-1 text-xs text-text-muted">
                How long quotes remain valid before expiring
              </p>
            </div>
          </div>

          <div className="mt-6">
            <label className="block text-sm font-medium text-text-secondary">
              Default Terms & Conditions
            </label>
            <textarea
              value={defaultTermsText}
              onChange={(e) => setDefaultTermsText(e.target.value)}
              placeholder="Your terms and conditions, as your customer should read them"
              rows={4}
              className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2"
            />
            <p className="mt-1 text-xs text-text-muted">
              {/* T-201: it is printed now (it was saved and shown nowhere) */}
              Printed on your customer’s estimate page and on the PDF, below the price. Leave it empty to print nothing.
            </p>
          </div>

          <div className="mt-6 flex justify-end">
            <button
              onClick={() => handleSave('quoteTemplate')}
              disabled={saving}
              className="inline-flex items-center rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Quote Template'}
            </button>
          </div>
        </div>

        {/* T-151: which contact details customers must give */}
        {settings && (
          <CustomerContactSettings
            initial={contactRequirementOf((settings as { contactRequirement?: string }).contactRequirement)}
          />
        )}

        {/* T-201: the one automatic reminder to a customer, on or off */}
        {settings && <CustomerReminderSetting initial={(settings as { customerReminder?: boolean }).customerReminder !== false} />}

        {/* T-201: sharing rates, without a name, in the benchmarks on Analytics */}
        {settings && <BenchmarkSharing initial={(settings as { benchmarksOptIn?: boolean }).benchmarksOptIn === true} />}

        {/* T-201: change the password (the email address is not changed here) */}
        <ChangePassword />

        {/* Account Info (read-only) */}
        <div className="rounded-xl bg-background p-6">
          <h2 className="text-lg font-medium text-text-primary">Account Information</h2>
          <p className="mt-1 text-sm text-text-muted">Your account details</p>

          <div className="mt-4 text-sm text-text-secondary">
            <p>
              <span className="font-medium">Tenant ID:</span> {settings?.id}
            </p>
          </div>
        </div>

        {/* Danger Zone */}
        <div className="rounded-xl border border-danger/20 bg-danger-light p-6">
          <h2 className="text-lg font-medium text-danger">Danger Zone</h2>
          <p className="mt-1 text-sm text-danger">Irreversible actions that affect your account</p>

          <div className="mt-6">
            {/* T-191: the same page the app's "Delete your account" opens (DATA_DELETION_PATH) */}
            <a
              href={DATA_DELETION_PATH}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-danger-line bg-surface px-4 py-2 text-sm font-medium text-danger hover:bg-danger-light"
              data-testid="delete-account"
            >
              Delete your account
            </a>
            <p className="mt-2 text-xs text-danger">The steps to close your account and have its data deleted.</p>
          </div>
        </div>
      </div>
    </div>
  )
}
