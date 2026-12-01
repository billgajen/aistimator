'use client'

import { useState, useRef, type DragEvent } from 'react'
import { readinessLabel, type PricingSource, type ServiceDraftConfig, type ServiceReadiness } from '@qolumns/shared'
import { apiFetch } from '@/lib/api-fetch'
import { uploadDocument } from '@/lib/upload-document'
import { newRequestKey, useSetupJob } from '@/lib/use-setup-job'

interface ExtractedService {
  name: string
  description: string
  draft: ServiceDraftConfig
  selected: boolean
  /** How to create: 'one' keeps category as single service, 'separate' splits each work step into its own service */
  createMode: 'one' | 'separate'
}

interface BulkServiceUploadProps {
  open: boolean
  onClose: () => void
  onServicesCreated: () => void
}

type UploadState = 'idle' | 'uploading' | 'extracting' | 'review' | 'creating' | 'done' | 'error'

const ACCEPTED_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]

const ACCEPTED_EXTENSIONS = '.pdf,.jpg,.jpeg,.png,.webp,.doc,.docx'

/**
 * Build the list of services to create based on createMode.
 * 'one' → single service with all work steps as price breakdown.
 * 'separate' → each work step becomes its own standalone service.
 */
function buildServicesToCreate(
  extracted: ExtractedService[]
): Array<{ name: string; description: string; draft: ServiceDraftConfig }> {
  const result: Array<{ name: string; description: string; draft: ServiceDraftConfig }> = []

  for (const svc of extracted) {
    if (!svc.selected) continue

    if (svc.createMode === 'one') {
      // Keep as single service with all work steps
      result.push({ name: svc.name, description: svc.description, draft: svc.draft })
    } else {
      // Split: each work step becomes its own service
      for (const step of svc.draft.pricing.workSteps) {
        const singleStepDraft: ServiceDraftConfig = {
          ...svc.draft,
          pricing: {
            ...svc.draft.pricing,
            workSteps: [
              {
                ...step,
                id: 'step_1',
              },
            ],
          },
        }
        result.push({
          name: step.name,
          description: step.description || `${step.name} — part of ${svc.name}`,
          draft: singleStepDraft,
        })
      }
    }
  }

  return result
}

export function BulkServiceUpload({ open, onClose, onServicesCreated }: BulkServiceUploadProps) {
  const [state, setState] = useState<UploadState>('idle')
  const [services, setServices] = useState<ExtractedService[]>([])
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [createdCount, setCreatedCount] = useState(0)
  const [totalToCreate, setTotalToCreate] = useState(0)
  const [sourceTab, setSourceTab] = useState<'document' | 'website'>('website')
  const [websiteUrl, setWebsiteUrl] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  // T-222: reading a website or a document is a background job; a failure is one plain sentence
  const siteJob = useSetupJob('site_services')
  const documentJob = useSetupJob('document_services')
  /** What the services on screen were read from, kept with each one that is created */
  const [told, setTold] = useState<PricingSource | null>(null)
  /** Each service's own name for "create this": a second press never makes a second copy */
  const createKeys = useRef<Record<string, string>>({})
  /** What became of the services that were not simply created and switched on */
  const [notReady, setNotReady] = useState<Array<{ name: string; label: string }>>([])
  const [notSaved, setNotSaved] = useState<Array<{ name: string; message: string }>>([])

  if (!open) return null

  const take = (found: Array<{ name: string; description: string; draft: ServiceDraftConfig }>) => {
    setServices(found.map((svc) => ({ ...svc, selected: true, createMode: 'one' as const })))
    createKeys.current = {}
    setState('review')
  }

  /** Extract services from the business's website (T-105) */
  const handleWebsiteExtract = async () => {
    if (!websiteUrl.trim()) return
    setError(null)
    setState('extracting')

    const outcome = await siteJob.run('/api/services/ai-draft/extract-from-website', { url: websiteUrl.trim() })
    if (!outcome.ok) {
      setError(outcome.message)
      setState('idle')
      return
    }
    siteJob.done(outcome.jobId)
    setTold({ kind: 'website', url: websiteUrl.trim(), pages: outcome.result.pagesRead, at: new Date().toISOString(), compiled: true })
    take(outcome.result.services)
  }

  const handleFile = async (file: File) => {
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setError('Unsupported file type. Please upload a PDF, image, or Word document.')
      return
    }

    setError(null)
    setState('uploading')

    // 1 and 2. The file goes to private storage (a plain sentence if it does not arrive)
    const uploaded = await uploadDocument(file)
    if (!uploaded.ok) {
      setError(uploaded.message)
      setState('error')
      return
    }

    // 3. The document is read for its services: a background job, in parts when it is long
    setState('extracting')
    const outcome = await documentJob.run('/api/services/ai-draft/extract-services', { assetId: uploaded.assetId })
    if (!outcome.ok) {
      setError(outcome.message)
      setState('error')
      return
    }
    documentJob.done(outcome.jobId)
    setTold({ kind: 'document', assetId: uploaded.assetId, fileName: file.name, at: new Date().toISOString(), compiled: true })
    take(outcome.result.services)
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFile(file)
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) handleFile(file)
  }

  const toggleService = (index: number) => {
    setServices(prev => prev.map((s, i) => i === index ? { ...s, selected: !s.selected } : s))
  }

  const setCreateMode = (index: number, mode: 'one' | 'separate') => {
    setServices(prev => prev.map((s, i) => i === index ? { ...s, createMode: mode } : s))
  }

  const createServices = async () => {
    const toCreate = buildServicesToCreate(services)
    if (toCreate.length === 0) return

    setState('creating')
    setCreatedCount(0)
    setTotalToCreate(toCreate.length)
    let created = 0

    const off: Array<{ name: string; label: string }> = []
    const failed: Array<{ name: string; message: string }> = []
    for (const [index, svc] of toCreate.entries()) {
      // T-222: each service has its own name for the request, so pressing again after a failure makes nothing twice
      const key = (createKeys.current[`${index}:${svc.name}`] ??= newRequestKey())
      const res = await apiFetch<{ service?: { active: boolean }; readiness?: { state: ServiceReadiness } }>('/api/services', {
        method: 'POST',
        json: {
          createKey: key,
          ...(told && { pricingSource: told }),
          name: svc.name,
          description: svc.description,
          scopeIncludes: svc.draft.scope.included,
          scopeExcludes: svc.draft.scope.excluded,
          defaultAssumptions: svc.draft.scope.assumptions,
          mediaConfig: {
            minPhotos: svc.draft.media.minPhotos,
            maxPhotos: svc.draft.media.maxPhotos,
            photoGuidance: svc.draft.media.photoGuidance,
            // Guided-capture slots (T-107) — same fix as OnboardingFlow
            requiredAngles: svc.draft.media.requiredAngles,
          },
          workSteps: svc.draft.pricing.workSteps,
          expectedSignals: svc.draft.expectedSignals,
          pricingRules: {
            baseFee: svc.draft.pricing.baseFee,
            minimumCharge: svc.draft.pricing.minimumCharge,
            addons: [],
            multipliers: [],
            workSteps: svc.draft.pricing.workSteps,
          },
          draftConfig: svc.draft,
        },
        fallback: 'This service could not be saved.',
      })
      if (res.ok && res.data?.service) {
        created++
        setCreatedCount(created)
        // a service with no working price (or a question to decide) is created switched off, and said so
        const label = res.data.readiness ? readinessLabel(res.data.readiness.state) : null
        if (label) off.push({ name: svc.name, label: label.label })
      } else {
        // nothing is skipped in silence: which one, and why
        failed.push({ name: svc.name, message: res.ok ? 'This service could not be saved.' : res.message })
      }
    }
    setNotReady(off)
    setNotSaved(failed)

    setState('done')
    onServicesCreated()
  }

  const handleClose = () => {
    setState('idle')
    setServices([])
    setError(null)
    setCreatedCount(0)
    setTotalToCreate(0)
    setWebsiteUrl('')
    setTold(null)
    setNotReady([])
    setNotSaved([])
    createKeys.current = {}
    onClose()
  }

  // Count total services that will be created (accounting for separate mode splits)
  const totalServiceCount = buildServicesToCreate(services).length

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-background shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-6 py-5">
          <h2 className="font-display text-xl font-bold text-text-primary">Import Services</h2>
          <button
            onClick={handleClose}
            className="rounded-lg p-1.5 text-text-muted transition-colors hover:bg-surface hover:text-text-primary"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6">
          {/* Idle: source tabs (website / document) */}
          {(state === 'idle' || state === 'error') && (
            <div>
              {/* Source tabs */}
              <div className="mb-4 flex rounded-lg border border-border bg-surface p-1">
                <button
                  type="button"
                  onClick={() => { setSourceTab('website'); setError(null) }}
                  className={`flex-1 rounded-md px-3 py-2 text-sm font-semibold transition-colors ${
                    sourceTab === 'website'
                      ? 'bg-background text-text-primary shadow-sm'
                      : 'text-text-muted hover:text-text-secondary'
                  }`}
                >
                  From your website
                </button>
                <button
                  type="button"
                  onClick={() => { setSourceTab('document'); setError(null) }}
                  className={`flex-1 rounded-md px-3 py-2 text-sm font-semibold transition-colors ${
                    sourceTab === 'document'
                      ? 'bg-background text-text-primary shadow-sm'
                      : 'text-text-muted hover:text-text-secondary'
                  }`}
                >
                  Upload document
                </button>
              </div>

              {sourceTab === 'website' && (
                <div>
                  <p className="mb-4 text-sm text-text-secondary">
                    Paste your website address. We&apos;ll read your services and pricing pages and
                    draft your service catalogue — you review everything before it&apos;s created.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={websiteUrl}
                      onChange={(e) => setWebsiteUrl(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleWebsiteExtract() } }}
                      placeholder="www.yourbusiness.com"
                      className="flex-1 rounded-lg border border-border px-3 py-2.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={handleWebsiteExtract}
                      disabled={!websiteUrl.trim()}
                      className="inline-flex items-center rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Read My Site
                    </button>
                  </div>
                  <p className="mt-2 text-xs text-text-muted">
                    We read up to 4 pages (your homepage plus services/pricing pages). Prices are only
                    imported when your site states them — nothing is invented.
                  </p>
                </div>
              )}

              {sourceTab === 'document' && (
                <p className="mb-4 text-sm text-text-secondary">
                  Upload a pricing document (PDF, image, or Word doc) containing your services and pricing.
                  AI will extract each service with its pricing structure.
                </p>
              )}

              <div
                style={{ display: sourceTab === 'document' ? undefined : 'none' }}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-12 transition-colors ${
                  dragOver
                    ? 'border-primary bg-primary-light'
                    : 'border-border hover:border-primary/50 hover:bg-surface'
                }`}
              >
                <svg className="mb-3 h-10 w-10 text-text-muted" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                </svg>
                <span className="text-sm font-medium text-text-primary">
                  Drop your pricing document here
                </span>
                <span className="mt-1 text-xs text-text-muted">
                  or click to browse — PDF, JPG, PNG, Word
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPTED_EXTENSIONS}
                  onChange={handleFileSelect}
                  className="hidden"
                />
              </div>

              {error && (
                <div className="mt-4 rounded-lg border border-danger/30 bg-danger-light p-3 text-sm text-danger">
                  {error}
                </div>
              )}
            </div>
          )}

          {/* Uploading / Extracting */}
          {(state === 'uploading' || state === 'extracting') && (
            <div className="flex flex-col items-center py-12">
              <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
              <p className="mt-4 text-sm font-medium text-text-primary">
                {state === 'uploading'
                  ? 'Uploading document...'
                  : sourceTab === 'website'
                    ? 'Reading your website...'
                    : 'AI is extracting services...'}
              </p>
              <p className="mt-1 text-xs text-text-muted">
                {state === 'extracting' &&
                  (sourceTab === 'website'
                    ? 'Reading your homepage and services/pricing pages — this may take up to 30 seconds'
                    : 'This may take 10-20 seconds for large documents')}
              </p>
            </div>
          )}

          {/* Review extracted services */}
          {state === 'review' && (
            <div>
              <p className="mb-4 text-sm text-text-secondary">
                Found <span className="font-semibold text-text-primary">{services.length}</span> categories.
                For each, choose whether to create one service or separate services per item:
              </p>

              <div className="space-y-4">
                {services.map((svc, index) => (
                  <div
                    key={index}
                    className={`rounded-lg border transition-colors ${
                      svc.selected ? 'border-primary' : 'border-border opacity-60'
                    }`}
                  >
                    {/* Category header */}
                    <label className="flex cursor-pointer items-start gap-3 p-4">
                      <input
                        type="checkbox"
                        checked={svc.selected}
                        onChange={() => toggleService(index)}
                        className="mt-0.5 h-4 w-4 rounded-sm border-border text-primary"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-text-primary">{svc.name}</div>
                        {svc.description && (
                          <div className="mt-0.5 text-sm text-text-muted">{svc.description}</div>
                        )}
                      </div>
                    </label>

                    {/* Work steps preview + create mode toggle */}
                    {svc.selected && (
                      <div className="border-t border-border bg-surface/50 px-4 py-3">
                        {/* Items list */}
                        <div className="mb-3 space-y-1">
                          {svc.draft.pricing.workSteps.length === 0 && (
                            <p className="text-sm italic text-text-muted">
                              No prices found for this service — you&apos;ll add pricing after import
                              by describing it in plain English.
                            </p>
                          )}
                          {svc.draft.pricing.workSteps.map((step, si) => (
                            <div key={si} className="flex items-center justify-between text-sm">
                              <span className="text-text-secondary">{step.name}</span>
                              <span className="font-medium text-text-primary">
                                ${step.defaultCost}
                                {step.costType === 'per_unit' && '/unit'}
                                {step.costType === 'per_hour' && '/hr'}
                              </span>
                            </div>
                          ))}
                        </div>

                        {/* Create mode toggle — only show if there are multiple work steps */}
                        {svc.draft.pricing.workSteps.length > 1 && (
                          <div className="flex gap-2 rounded-lg bg-background p-1">
                            <button
                              type="button"
                              onClick={() => setCreateMode(index, 'one')}
                              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                                svc.createMode === 'one'
                                  ? 'bg-primary text-white shadow-sm'
                                  : 'text-text-muted hover:text-text-secondary'
                              }`}
                            >
                              One service with {svc.draft.pricing.workSteps.length} items in breakdown
                            </button>
                            <button
                              type="button"
                              onClick={() => setCreateMode(index, 'separate')}
                              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                                svc.createMode === 'separate'
                                  ? 'bg-primary text-white shadow-sm'
                                  : 'text-text-muted hover:text-text-secondary'
                              }`}
                            >
                              {svc.draft.pricing.workSteps.length} separate services
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Creating services */}
          {state === 'creating' && (
            <div className="flex flex-col items-center py-12">
              <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
              <p className="mt-4 text-sm font-medium text-text-primary">
                Creating services... ({createdCount}/{totalToCreate})
              </p>
            </div>
          )}

          {/* Done */}
          {state === 'done' && (
            <div className="flex flex-col items-center py-12">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-secondary-light">
                <svg className="h-8 w-8 text-secondary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <p className="mt-4 text-sm font-medium text-text-primary" data-testid="bulk-created">
                Created {createdCount} of {totalToCreate} service{totalToCreate !== 1 ? 's' : ''}
              </p>
              <p className="mt-1 text-xs text-text-muted">
                You can edit each service individually from the list
              </p>
              {/* T-222: what is not switched on, and what was not saved, by name */}
              {notReady.length > 0 && (
                <div className="mt-4 w-full rounded-lg border border-tertiary-line bg-background p-3 text-left text-sm text-text-primary" role="note" data-testid="bulk-not-ready">
                  <p className="font-medium text-tertiary">{notReady.length === 1 ? 'One is switched off until you set it up' : `${notReady.length} are switched off until you set them up`}</p>
                  <ul className="mt-1 space-y-0.5">
                    {notReady.map((item) => (
                      <li key={item.name}>
                        {item.name}: <span className="font-medium">{item.label}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs text-text-muted">Customers do not see these, and no price is sent for them, until then.</p>
                </div>
              )}
              {notSaved.length > 0 && (
                <div className="mt-4 w-full rounded-lg border border-danger-line bg-danger-light p-3 text-left text-sm text-danger" role="alert" data-testid="bulk-not-saved">
                  <p className="font-medium">{notSaved.length === 1 ? 'One service was not saved' : `${notSaved.length} services were not saved`}</p>
                  <ul className="mt-1 space-y-0.5">
                    {notSaved.map((item) => (
                      <li key={item.name}>
                        {item.name}: {item.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 border-t border-border bg-surface/50 px-6 py-4">
          {state === 'review' && (
            <>
              <button
                onClick={handleClose}
                className="rounded-lg border border-border bg-background px-4 py-2 text-sm font-semibold text-text-secondary hover:text-text-primary"
              >
                Cancel
              </button>
              <button
                onClick={createServices}
                disabled={totalServiceCount === 0}
                className="rounded-lg bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Create {totalServiceCount} Service{totalServiceCount !== 1 ? 's' : ''}
              </button>
            </>
          )}
          {state === 'done' && (
            <button
              onClick={handleClose}
              className="rounded-lg bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary-hover"
            >
              Done
            </button>
          )}
          {(state === 'idle' || state === 'error') && (
            <button
              onClick={handleClose}
              className="rounded-lg border border-border bg-background px-4 py-2 text-sm font-semibold text-text-secondary hover:text-text-primary"
            >
              Cancel
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
