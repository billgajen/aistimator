'use client'

import { PlainError, apiFetch, plainError } from '@/lib/api-fetch'
import { questionsSpread } from './step-count'
import { makeSmallPhoto, smallPhotoDeclaration, uploadSmallPhoto } from '@/lib/small-photo-client'
import { useEffect, useState, useRef, useCallback } from 'react'
import { addressHostFrom, onSameAddress, EMBED_NAMES, formatMoney, PRODUCT_NAME, splitMinimum, SLOW_PREPARING_MS, slowPreparingLine, failedRequestLine, OUTSIDE_SERVICE_AREA_CODE, outsideAreaLine, outsideAreaChatLine, startWaitingPoll } from '@qolumns/shared'
import { useSearchParams } from 'next/navigation'
import { useFrameBridge } from '@/lib/embed-frame'
import { assessImageQuality } from '@/lib/image-quality'
import { brandStyleVars } from '@/lib/color'
import { useTurnstile } from '@/components/embed/useTurnstile'
import { AskLink, StartArea, viewOf, type StartView } from '@/components/embed/StartScreen'
import { START_PRESENCE } from '@/components/embed/start-layout'
import { offersAsk, opensOnStart, type StartPick, type StartScreen as StartData } from '@/lib/start-screen'
import { checkContact, contactRequirementOf, descriptionRequired, usableContact } from '@/lib/contact-rules'
import { useUnfinishedLead } from '@/components/embed/useUnfinishedLead'
import { TRY_IT_COPY, limitLine } from '@/lib/try-it-copy'
import { ContactStep } from '@/components/embed/steps/ContactStep'
import { QuestionsStep } from '@/components/embed/steps/QuestionsStep'
import { JobDetailsStep } from '@/components/embed/steps/JobDetailsStep'
import { StepHeadingLevel, StepTitle } from '@/components/embed/StepTitle'
import { MinimumNote } from '@/components/quote/MinimumNote'

/** T-222: what a customer reads under a photo that did not upload (never an error's own text) */
const UPLOAD_FAILED = 'This file did not upload. Check your connection and try again.'

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY

/**
 * The estimate widget — the single implementation (AD-024).
 *
 * Rendered by /embed/[tenantKey] (in an iframe on the business's website)
 * and, from T-149, by the hosted quote page /quote/[slug]. It handles:
 * - TenantKey validation (via the public widget config API)
 * - PostMessage-based height resizing when framed
 * - Full widget functionality, Turnstile and the honeypot
 */

/**
 * T-153: the public demo on /demo. Same widget, with fake contact details
 * filled in, a sample photo on offer, and the result handed to the page.
 */
export interface WidgetDemoOptions {
  contact: { name: string; email: string; phone: string }
  /** Shown on the contact step, e.g. "Example details. No message will be sent." */
  contactNote: string
  /** T-170: the sample photo for each service, by the service's name. A service with none shows no button */
  samplePhotos: Readonly<Record<string, string>>
  onResult: (result: { quoteId: string; quoteViewUrl: string; serviceName: string | null }) => void
  /** The demo is over its limits: the page shows the recorded example */
  onBusy: () => void
}

interface EstimateWidgetProps {
  tenantKey: string
  demo?: WidgetDemoOptions
  /** T-149: the hosted quote page — fills the screen instead of sizing to a frame */
  hosted?: boolean
  /**
   * T-202: the business trying its own form from inside its dashboard (/app/try-it). The form says so
   * when it sends the request; the server makes it a test only if the request also carries that
   * business's signed-in session (lib/test-estimates.ts). Never set from a web address.
   */
  ownTest?: boolean
  /**
   * T-224 (C3): the form's settings, already read on the server by the page that shows the form
   * (lib/widget-config-first.ts). The first read uses them and asks nothing; with none, or on any
   * later read, the form asks the API as it always did.
   */
  initialConfig?: WidgetData | null
  /**
   * T-227: the form is in a website's frame (/embed). It is then exactly as tall as what it shows, so the
   * frame (and a floating panel) can fit it, and it tells the website when it is ready (lib/embed-frame.ts).
   */
  framed?: boolean
}

export interface ServiceMediaConfig {
  minPhotos: number
  maxPhotos: number
  photoGuidance: string | null
  /** Guided capture slots (T-107) — returned by the public widget config API */
  requiredAngles?: Array<{ id: string; label: string; guidance?: string }>
}

export interface MeasurementModel {
  type: 'fixed' | 'per_unit'
  unit: string | null
  unitLabel: string | null
  pricePerUnit: number
  askCustomerForQuantity: boolean
}

export interface WidgetService {
  id: string
  name: string
  mediaConfig: ServiceMediaConfig
  measurementModel: MeasurementModel | null
}

export interface WidgetField {
  fieldId: string
  type: string
  label: string
  required: boolean
  options?: Array<{ value: string; label: string }>
  placeholder?: string
  helpText?: string
}

export interface WidgetData {
  tenantName: string
  /** T-133: regional copy + locale (absent on older API responses) */
  region?: {
    code: string
    locale: string
    postalCodeLabel: string
    postalCodeExample: string
    /** T-151: phone placeholder and hint from the region */
    phoneExample?: string
    phoneHint?: string
  }
  /** T-151: which contact details this business requires */
  contactRequirement?: string
  /** Tenant branding — primary colour override + short-lived logo URL */
  branding?: {
    primaryColor?: string | null
    logoUrl?: string | null
    tagline?: string | null
    showPoweredBy?: boolean
  }
  services: WidgetService[]
  /** @deprecated Use globalFields instead. Kept for backwards compatibility. */
  fields: WidgetField[]
  /** Global fields that apply to all services (service_id = null) */
  globalFields: WidgetField[]
  /** Service-specific fields keyed by service ID */
  serviceFields: Record<string, WidgetField[]>
  files: {
    minPhotos: number
    maxPhotos: number
    maxDocs: number
  }
  /** T-217: the start screen. Present only for a business with more than one thing to offer. */
  start?: StartData
}

interface QuoteResponse {
  quoteId: string
  status: string
  quoteViewUrl: string
}

// T-151 order: service → contact → questions → files (photos) → job (ZIP + description) → submit
type Step = 'loading' | 'service' | 'contact' | 'questions' | 'files' | 'job' | 'submitting' | 'success' | 'error'

// File upload types
interface UploadedFile {
  id: string
  assetId: string
  file: File
  previewUrl: string
  status: 'pending' | 'uploading' | 'complete' | 'error' | 'needs_review'
  progress: number
  error?: string
  /** Which guided-capture slot this photo fills (T-107) */
  angleId?: string
  /** Soft quality issues awaiting the customer's decision (T-107) */
  qualityIssues?: string[]
}

// Helper function to get human-readable unit labels
// ============================================================================
// CONVERSATIONAL CHAT COMPONENT
// ============================================================================

interface ChatMessage {
  role: 'user' | 'assistant'
  text: string
  images?: string[] // preview URLs for user-uploaded images
}

interface ChatUploadedFile {
  assetId: string
  previewUrl: string
  fileName: string
  status: 'uploading' | 'complete' | 'error'
}

/** T-224: how long the first message waits for the human check's token before it is sent without one */
const CHAT_TOKEN_WAIT_MS = 1_500

function ConversationalChat({
  tenantKey,
  widgetData,
  serviceId,
  ownTest,
  onComplete,
}: {
  tenantKey: string
  widgetData: WidgetData
  serviceId?: string | null
  /** T-202: the business's own test, from inside its dashboard */
  ownTest?: boolean
  onComplete: (result: QuoteResponse) => void
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [extractedFields, setExtractedFields] = useState<Record<string, unknown>>({})
  const [fieldAnswers, setFieldAnswers] = useState<Array<{ fieldId: string; value: string }>>([])
  const [submitting, setSubmitting] = useState(false)
  const [uploadedFiles, setUploadedFiles] = useState<ChatUploadedFile[]>([])
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { containerRef: turnstileRef, getToken: getTurnstileToken, warm: warmTurnstile } = useTurnstile(TURNSTILE_SITE_KEY)
  // T-151: save the request as soon as the chat has the service and contact details
  const lead = useUnfinishedLead({ tenantKey, ownTest, honeypot: '', getTurnstileToken })
  const contactRule = contactRequirementOf(widgetData.contactRequirement)
  // T-224: the human check runs as the chat opens, so its token is there when the first message is sent.
  // Until one message has been answered, each one sent carries a token (so trying again after a refusal is checked afresh).
  const chatCheckedRef = useRef(false)
  useEffect(() => {
    warmTurnstile()
  }, [warmTurnstile])

  // Track which service the conversation has resolved to
  const hasMultipleServices = widgetData.services.length > 1
  const initialServiceId = serviceId || (!hasMultipleServices ? widgetData.services[0]?.id : null)
  const resolvedServiceIdRef = useRef<string | null>(initialServiceId || null)

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // Send opening message on mount
  useEffect(() => {
    const serviceName = initialServiceId
      ? widgetData.services.find(s => s.id === initialServiceId)?.name
      : null
    setMessages([{
      role: 'assistant',
      text: serviceName
        ? `Hi! I'm here to help you get a quote for ${serviceName}. Tell me about what you need and I'll gather the details.`
        : `Hi! Welcome! I can help you get a quote. What service are you looking for? We offer ${widgetData.services.map(s => s.name).join(', ')}.`,
    }])
  }, [widgetData, initialServiceId])

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return

    for (const file of files) {
      if (!file.type.startsWith('image/')) continue

      const previewUrl = URL.createObjectURL(file)
      const tempId = `temp-${Date.now()}`

      setUploadedFiles(prev => [...prev, { assetId: tempId, previewUrl, fileName: file.name, status: 'uploading' }])

      try {
        // T-172: a small copy for small pictures; null if the browser cannot make one
        const small = await makeSmallPhoto(file)
        const initRes = await fetch('/api/public/uploads/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenantKey,
            files: [{ fileName: file.name, contentType: file.type, sizeBytes: file.size, ...smallPhotoDeclaration(small) }],
          }),
        })
        const initData = await initRes.json()
        if (!initRes.ok || !initData.uploads?.[0]) throw new Error('Upload init failed')

        const { assetId, uploadUrl, smallUploadUrl } = initData.uploads[0]

        const [uploadRes] = await Promise.all([
          fetch(uploadUrl, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } }),
          uploadSmallPhoto(small, smallUploadUrl),
        ])
        if (!uploadRes.ok) throw new Error('Upload failed')

        setUploadedFiles(prev => {
          const next = prev.map(f => f.assetId === tempId ? { ...f, assetId, status: 'complete' as const } : f)
          lead.update('photos', { assetIds: next.filter(f => f.status === 'complete').map(f => f.assetId) })
          return next
        })
        setMessages(prev => [...prev, { role: 'user', text: `📷 ${file.name}`, images: [previewUrl] }])
      } catch {
        setUploadedFiles(prev => prev.map(f => f.assetId === tempId ? { ...f, status: 'error' as const } : f))
        setMessages(prev => [...prev, { role: 'assistant', text: 'Failed to upload the image. Please try again.' }])
      }
    }
    // Reset input so the same file can be selected again
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  async function handleSend() {
    const text = input.trim()
    if (!text || sending) return

    setMessages(prev => [...prev, { role: 'user', text }])
    setInput('')
    setSending(true)

    try {
      // T-224: the first message of a conversation carries the human-check token. It is never waited for long:
      // a message sent without one still goes through (the check only stops what Cloudflare itself refuses).
      const firstMessage = !chatCheckedRef.current
      const turnstileToken = firstMessage ? await Promise.race([getTurnstileToken(), new Promise<null>(resolve => setTimeout(() => resolve(null), CHAT_TOKEN_WAIT_MS))]) : null
      const res = await fetch('/api/public/widget/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantKey,
          serviceId: resolvedServiceIdRef.current || undefined,
          message: text,
          ...(turnstileToken && { turnstileToken }),
          conversationHistory: messages.map(m => ({
            role: m.role,
            content: m.text,
          })),
          extractedFields,
          fieldAnswers,
        }),
      })

      const data = await res.json()

      if (!res.ok) {
        // T-224: the human check's own refusal says what to do; anything else is as it was
        const refused = res.status === 403 && data?.error?.code === 'VERIFICATION_FAILED' && typeof data.error.message === 'string'
        setMessages(prev => [...prev, { role: 'assistant', text: refused ? data.error.message : 'Sorry, something went wrong. Please try again.' }])
        setSending(false)
        return
      }

      chatCheckedRef.current = true
      setMessages(prev => [...prev, { role: 'assistant', text: data.reply }])
      if (data.extractedFields) {
        setExtractedFields(data.extractedFields)
        // Update resolved service when AI identifies which service the customer wants
        if (!resolvedServiceIdRef.current) {
          let matched: typeof widgetData.services[0] | undefined
          // First: check extractedFields.serviceId from AI
          if (data.extractedFields.serviceId) {
            const sid = data.extractedFields.serviceId as string
            matched = widgetData.services.find(s => s.id === sid)
              || widgetData.services.find(s => s.name.toLowerCase() === sid.toLowerCase())
          }
          // Fallback: scan the AI reply + user message for service name mentions
          if (!matched) {
            const combinedText = (text + ' ' + data.reply).toLowerCase()
            // Sort by name length descending so "Manicure & Pedicure" matches before "Spa Package"
            const sortedServices = [...widgetData.services].sort((a, b) => b.name.length - a.name.length)
            for (const svc of sortedServices) {
              if (combinedText.includes(svc.name.toLowerCase())) {
                matched = svc
                break
              }
            }
          }
          if (matched) {
            resolvedServiceIdRef.current = matched.id
          }
        }
      }
      // T-151: contact details given → save the request now (once)
      const ef = (data.extractedFields || {}) as Record<string, unknown>
      const contact = usableContact(
        { name: String(ef.customerName ?? ''), email: String(ef.customerEmail ?? ''), phone: String(ef.customerPhone ?? '') },
        contactRule
      )
      if (resolvedServiceIdRef.current && !lead.hasLead() && checkContact(contact, contactRule).ok) {
        await lead.start(resolvedServiceIdRef.current, contact)
      }

      // Accumulate field answers across turns
      if (data.fieldAnswers) {
        setFieldAnswers(prev => {
          const map = new Map(prev.map(fa => [fa.fieldId, fa.value]))
          for (const fa of data.fieldAnswers) {
            map.set(fa.fieldId, fa.value)
          }
          const next = Array.from(map, ([fieldId, value]) => ({ fieldId, value }))
          lead.update('questions', { answers: next })
          return next
        })
      }

      // If conversation is complete, submit the quote
      if (data.isComplete && data.formData) {
        // Token must be fetched while the chat UI (and its Turnstile
        // container) is still mounted — the spinner view replaces it
        const turnstileToken = await getTurnstileToken()
        setSubmitting(true)
        const completedAssetIds = uploadedFiles.filter(f => f.status === 'complete').map(f => f.assetId)
        const quoteRes = await fetch('/api/public/quotes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...data.formData,
            ...lead.submitFields(),
            ...(ownTest && { ownTest: true }),
            assetIds: completedAssetIds,
            tenantKey,
            turnstileToken: turnstileToken || undefined,
            source: { type: 'widget', mode: 'conversational' },
          }),
        })
        const quoteData = await quoteRes.json()
        if (quoteRes.ok) {
          onComplete(quoteData)
        } else if (quoteData.error?.code === OUTSIDE_SERVICE_AREA_CODE) {
          // T-204: the conversation is kept; the customer gives the right ZIP or postcode and it is sent again
          setMessages(prev => [...prev, { role: 'assistant', text: outsideAreaChatLine({ businessName: widgetData.tenantName, postalCodeLabel: widgetData.region?.postalCodeLabel }) }])
          setSubmitting(false)
        } else {
          setMessages(prev => [...prev, { role: 'assistant', text: `I've gathered all the details but there was an issue submitting: ${quoteData.error?.message || 'Unknown error'}. Please try again.` }])
          setSubmitting(false)
        }
      }
    } catch {
      setMessages(prev => [...prev, { role: 'assistant', text: 'Connection error. Please try again.' }])
    } finally {
      setSending(false)
    }
  }

  if (submitting) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 px-6 py-12">
        <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-border border-t-primary" />
        <p className="text-sm text-text-secondary">Submitting your quote request...</p>
      </div>
    )
  }

  return (
    <div className="flex h-[500px] flex-col">
      {/* Messages */}
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
        {messages.map((msg, i) => (
          <div
            key={i}
            className={`max-w-[80%] ${msg.role === 'user' ? 'self-end' : 'self-start'}`}
          >
            {msg.images && msg.images.length > 0 && (
              <div className="mb-1 flex justify-end gap-1">
                {msg.images.map((url, j) => (
                  <img key={j} src={url} alt="Upload" className="h-20 w-20 rounded-xl object-cover" />
                ))}
              </div>
            )}
            <div
              className={`px-3.5 py-2.5 text-sm leading-snug ${
                msg.role === 'user'
                  ? 'rounded-xl rounded-br-xs bg-primary text-on-primary'
                  : 'rounded-xl rounded-bl-xs bg-mist text-text-primary'
              }`}
            >
              {msg.text}
            </div>
          </div>
        ))}
        {sending && (
          <div className="self-start rounded-xl rounded-bl-xs bg-mist px-3.5 py-2.5 text-sm text-text-muted">
            Typing...
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Upload previews */}
      {uploadedFiles.length > 0 && (
        <div className="flex flex-wrap gap-2 px-4 pt-2">
          {uploadedFiles.map((f, i) => (
            <div key={i} className="relative h-12 w-12">
              <img
                src={f.previewUrl}
                alt={f.fileName}
                className={`h-12 w-12 rounded-lg object-cover ${f.status === 'uploading' ? 'opacity-50' : ''}`}
              />
              {f.status === 'uploading' && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-primary" />
                </div>
              )}
              {f.status === 'error' && (
                <div className="absolute inset-0 flex items-center justify-center rounded-lg text-base" style={{ background: 'rgba(239,68,68,0.3)' }}>!</div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Turnstile challenge mounts here only if Cloudflare requires interaction */}
      <div ref={turnstileRef} className="flex justify-center empty:hidden" />

      {/* Input */}
      <div className="flex items-center gap-2 border-t border-border px-4 py-3">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={handleFileSelect}
          className="hidden"
        />
        <button
          onClick={() => fileInputRef.current?.click()}
          title="Add photos"
          className="rounded-xl border border-border p-2 text-lg leading-none text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary"
        >
          📷
        </button>
        <input
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && !e.shiftKey && handleSend()}
          placeholder="Type your message..."
          disabled={sending}
          className="flex-1 rounded-xl border border-border bg-white px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-primary"
        />
        <button
          onClick={handleSend}
          disabled={sending || !input.trim()}
          className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:cursor-default disabled:bg-text-muted"
        >
          Send
        </button>
      </div>
    </div>
  )
}

// ============================================================================
// MAIN EMBED PAGE
// ============================================================================

export function EstimateWidget({ tenantKey, hosted = false, ownTest = false, demo, initialConfig = null, framed = false }: EstimateWidgetProps) {
  const toFrame = useFrameBridge(tenantKey)
  // T-227: in a website's frame the page behind the form is see-through, so a full-screen panel on a phone has
  // no strip of paper under a short form (the panel itself is white)
  useEffect(() => {
    if (!framed) return
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
  }, [framed])
  const searchParams = useSearchParams()
  const serviceId = searchParams.get('serviceId')
  const displayMode = searchParams.get('mode')

  const containerRef = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState<Step>('loading')
  const [widgetData, setWidgetData] = useState<WidgetData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [quoteResult, setQuoteResult] = useState<QuoteResponse | null>(null)
  // T-217: what the card shows: the form (as ever), or the start screen and what it leads to. It is 'form'
  // from first to last for a business with no start screen.
  const [view, setView] = useState<StartView>('form')

  // Form state
  const [selectedService, setSelectedService] = useState<string>(serviceId || '')
  const [customerName, setCustomerName] = useState(demo?.contact.name ?? '')
  const [customerEmail, setCustomerEmail] = useState(demo?.contact.email ?? '')
  const [customerPhone, setCustomerPhone] = useState(demo?.contact.phone ?? '')
  const [jobPostcode, setJobPostcode] = useState('')
  // T-204: the business does not cover the ZIP or postcode given: said beside that field, on the step it is on
  const [postcodeError, setPostcodeError] = useState<string | null>(null)
  const [jobDescription, setJobDescription] = useState('')
  const [jobQuantity, setJobQuantity] = useState<number | null>(null)
  const [fieldAnswers, setFieldAnswers] = useState<Record<string, string | number | boolean | string[]>>({})
  const [honeypot, setHoneypot] = useState('')
  const { containerRef: turnstileRef, getToken: getTurnstileToken } = useTurnstile(TURNSTILE_SITE_KEY)
  // T-173: a submission that was held back (too many tries, the human check, a server fault) can be sent again as it is
  const [canResend, setCanResend] = useState(false)
  // T-151: the request is saved as soon as the contact step is done
  const lead = useUnfinishedLead({ tenantKey, ownTest, honeypot, getTurnstileToken })
  const [savingContact, setSavingContact] = useState(false)
  const [contactErrors, setContactErrors] = useState<Partial<Record<'name' | 'email' | 'phone', string>>>({})

  // Get selected service data for media config and measurement model
  const selectedServiceData = widgetData?.services.find((s) => s.id === selectedService)
  const serviceMediaConfig = selectedServiceData?.mediaConfig
  const serviceMeasurementModel = selectedServiceData?.measurementModel

  // File upload state
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([])

  // Send height to parent iframe
  const sendHeight = useCallback(() => {
    if (containerRef.current && window.parent !== window) {
      const height = containerRef.current.scrollHeight
      toFrame({ type: EMBED_NAMES.resizeMessage, height: height + (framed ? 0 : 20) })
    }
  }, [toFrame, framed])

  // Send height on content changes
  useEffect(() => {
    sendHeight()
    // Also send after a short delay to catch any async renders
    const timer = setTimeout(sendHeight, 100)
    return () => clearTimeout(timer)
  }, [step, widgetData, error, sendHeight])

  // Set up resize observer
  useEffect(() => {
    if (!containerRef.current) return

    const resizeObserver = new ResizeObserver(() => {
      sendHeight()
    })

    resizeObserver.observe(containerRef.current)

    return () => {
      resizeObserver.disconnect()
    }
  }, [sendHeight])

  // Load widget config
  const isDemo = Boolean(demo)
  const openedOnce = useRef(false)
  // T-224 (C3): the settings the page arrived with. Used once, by the first read; a later read asks the API.
  const firstConfig = useRef<WidgetData | null>(initialConfig)
  const loadWidgetConfig = useCallback(async () => {
    setStep('loading')
    try {
      let data = firstConfig.current
      firstConfig.current = null
      if (!data) {
        // (a business trying its own form asks for an answer no CDN has kept: it may have just changed something)
        // T-224: the route's answer may be kept for a minute by the CDN in front of it. The browser keeps no
        // copy of its own (`no-store`): without that, a browser reached directly (no CDN: local, a check)
        // served its own stale copy for up to five minutes and refreshed it behind the page's back.
        const response = await fetch(`/api/public/widget/config?tenantKey=${tenantKey}${ownTest ? '&fresh=1' : ''}`, { cache: 'no-store' })
        const answer = await response.json()

        if (!response.ok) {
          // T-227: a website's visitor is never shown this: the script removes the form
          if (response.status !== 429 && response.status < 500) toFrame({ type: EMBED_NAMES.unavailableMessage })
          setError(answer.error?.message || 'Failed to load widget')
          setStep('error')
          return
        }
        data = answer as WidgetData
      }

      setWidgetData(data)
      toFrame({ type: EMBED_NAMES.readyMessage })
      // T-217: a business with more than one thing to offer opens on its choices. Once: if the settings are
      // read a second time (they can be), a visitor who has already picked is not sent back to the choices.
      if (!openedOnce.current && opensOnStart(data.start, { serviceId, mode: displayMode, demo: isDemo, ownTest })) setView('start')
      openedOnce.current = true

      // Skip service selection if only one service or service pre-selected
      if (serviceId) {
        setSelectedService(serviceId)
        setStep('contact')
      } else if (data.services.length === 1) {
        setSelectedService(data.services[0]!.id)
        setStep('contact')
      } else {
        setStep('service')
      }
    } catch {
      setError('Failed to connect to server')
      setStep('error')
    }
  }, [tenantKey, serviceId, displayMode, isDemo, ownTest, toFrame])

  useEffect(() => {
    loadWidgetConfig()
  }, [loadWidgetConfig])

  // ---- T-217: the start screen ----
  // Whether this page has one at all (never for a business with only the form, the demo, a business trying its own
  // form, or an address that names a service or the conversation).
  const start = widgetData?.start && opensOnStart(widgetData.start, { serviceId, mode: displayMode, demo: isDemo, ownTest }) ? widgetData.start : null
  // T-218: "Already have a quote?" is a small link, under the choices and under the form. It never makes a screen.
  const askOffered = offersAsk(widgetData?.start, { serviceId, mode: displayMode, demo: isDemo, ownTest })
  // what the views besides the form are drawn from: the screen's own answer, or (no screen) the link's
  const flows = start ?? (askOffered ? (widgetData?.start ?? null) : null)
  // where "Back" from one of those views leads: the choices when there is a screen, the form when there is none
  const home: StartView = start ? 'start' : 'form'
  // the choices are on show (and not one of the things they lead to)
  const showChoices = Boolean(start) && view === 'start' && Boolean(widgetData) && step !== 'loading' && step !== 'error'
  // Leaving the choices is one step in the browser's history, so the browser's own Back (and a phone's back
  // gesture) returns to them instead of leaving the page. What was typed in the form stays: the form is only
  // put out of sight, never made again.
  const chose = useRef(false)
  const choose = useCallback(
    (choice: StartPick) => {
      const next = viewOf(choice)
      setView(next)
      try {
        window.history.pushState({ startView: next }, '')
        chose.current = true
      } catch {
        // a page that cannot keep history still works: its own Back button does
      }
      // which choice was picked: the form's existing count, nothing about the visitor
      void fetch('/api/public/widget/analytics', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: JSON.stringify({ tenantKey, event: 'start_choice', mode: 'form', metadata: { choice, place: hosted ? 'quote_link' : 'widget' } }) }).catch(() => undefined)
    },
    [tenantKey, hosted]
  )
  const backToStart = useCallback(() => {
    if (chose.current) {
      chose.current = false
      window.history.back()
    } else setView(home)
  }, [home])
  useEffect(() => {
    if (!flows) return
    const onPop = (event: PopStateEvent) => {
      const to = (event.state as { startView?: StartView } | null)?.startView
      chose.current = Boolean(to)
      setView(to ?? home)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [flows, home])
  // the frame is sized again when what the card shows changes
  useEffect(() => {
    sendHeight()
  }, [view, sendHeight])

  async function handleSubmit() {
    setCanResend(false)
    setPostcodeError(null)
    setStep('submitting')

    try {
      const turnstileToken = await getTurnstileToken()
      const response = await fetch('/api/public/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantKey,
          turnstileToken: turnstileToken || undefined,
          website: honeypot || undefined,
          ...(ownTest && { ownTest: true }),
          serviceId: selectedService,
          customer: {
            name: customerName,
            email: customerEmail || undefined,
            phone: customerPhone || undefined,
          },
          ...lead.submitFields(),
          job: {
            postcodeOrZip: jobPostcode || undefined,
            quantity: jobQuantity || undefined,
            answers: [
              // Include project description as a special field
              ...(jobDescription ? [{ fieldId: '_project_description', value: jobDescription }] : []),
              // Include quantity as a special field if provided
              ...(jobQuantity ? [{ fieldId: '_quantity', value: jobQuantity }] : []),
              // Include other field answers
              ...Object.entries(fieldAnswers).map(([fieldId, value]) => ({
                fieldId,
                value,
              })),
            ],
          },
          assetIds: uploadedFiles.filter((f) => f.status === 'complete').map((f) => f.assetId),
          source: {
            type: 'widget',
            pageUrl: document.referrer || undefined,
          },
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        // T-153: over the demo's limits, the page shows the recorded example
        if (demo && response.status === 429) {
          setError('The demo is busy right now. Here is an example estimate instead.')
          setStep('error')
          demo.onBusy()
          return
        }
        // T-204: outside the business's area. Straight back to the ZIP or postcode field with the reason
        // beside it. Nothing typed is touched (contact, answers, photos, the description), and the
        // customer is never told to start over: a mistyped ZIP is the usual cause.
        if (data.error?.code === OUTSIDE_SERVICE_AREA_CODE) {
          setPostcodeError(outsideAreaLine({ businessName: widgetData?.tenantName, postalCodeLabel: widgetData?.region?.postalCodeLabel, postcode: jobPostcode }))
          setStep('job')
          return
        }
        // T-202: the day's test estimates are used up: say when the next one can be made, in this reader's own time
        const testLimit = data.error?.code === 'TEST_LIMIT_REACHED'
        setError(testLimit ? limitLine(data.error?.availableAt) : data.error?.message || 'Failed to submit')
        // T-173: held back, not refused for what was typed: every answer is still here and can be sent again
        setCanResend(response.status === 429 || response.status >= 500 || data.error?.code === 'VERIFICATION_FAILED')
        // (sending the same test again would be refused again until the time given)
        if (testLimit) setCanResend(false)

        // T-178: there is no "switch to another service" any more. The server
        // no longer refuses a request for its description; it keeps it on the
        // chosen service and the business reviews it.

        setStep('error')
        return
      }

      setQuoteResult(data)
      setStep('success')
      demo?.onResult({ quoteId: data.quoteId, quoteViewUrl: data.quoteViewUrl, serviceName: selectedServiceData?.name ?? null })

      // Notify parent of successful submission
      toFrame({ type: EMBED_NAMES.submittedMessage, quoteId: data.quoteId, quoteViewUrl: data.quoteViewUrl })
    } catch {
      setError('We could not reach the server. Check your connection and try again.')
      setCanResend(true)
      setStep('error')
    }
  }

  // Calculate progress step number for indicator
  const showProgress = ['service', 'contact', 'questions', 'files', 'job'].includes(step)
  const hasServiceStep = Boolean(widgetData && widgetData.services.length > 1)
  const showFilesStep = Boolean(widgetData && (widgetData.files.maxPhotos > 0 || widgetData.files.maxDocs > 0))
  const serviceQuestions = widgetData
    ? [...(widgetData.globalFields || widgetData.fields || []), ...(widgetData.serviceFields?.[selectedService] || [])]
    : []
  const asksQuantity = serviceMeasurementModel?.type === 'per_unit' && serviceMeasurementModel.askCustomerForQuantity
  // T-172: before a service is chosen, Questions is counted only when every
  // service leads to it. (It was counted from the business-wide questions
  // alone, so the first step read "Step 1 of 4" and the second "Step 2 of 5".)
  const spread = widgetData ? questionsSpread(widgetData) : 'none'
  const hasQuestionsStep = selectedService
    ? serviceQuestions.length > 0 || Boolean(asksQuantity)
    : spread === 'every'
  // Some services have questions and some do not: on the first step the total
  // is not known, whatever is highlighted there, so that step shows its name only
  const countUnknown = hasServiceStep && step === 'service' && spread === 'some'

  // T-151 order, skipping the steps this service doesn't need
  const flow: Step[] = [
    ...(hasServiceStep ? (['service'] as Step[]) : []),
    'contact',
    ...(hasQuestionsStep ? (['questions'] as Step[]) : []),
    ...(showFilesStep ? (['files'] as Step[]) : []),
    'job',
  ]
  const STEP_LABELS: Partial<Record<Step, string>> = { service: 'Service', contact: 'Contact', questions: 'Questions', files: 'Photos', job: 'Details' }
  const progressSteps = flow.map((s) => STEP_LABELS[s] ?? '')
  const currentProgressIndex = Math.max(0, flow.indexOf(step))
  const nextAfter = (current: Step): Step => flow[flow.indexOf(current) + 1] ?? 'job'
  const backFrom = (current: Step): (() => void) | undefined => {
    const i = flow.indexOf(current)
    return i > 0 ? () => setStep(flow[i - 1]!) : undefined
  }
  const answerList = () => [
    ...(jobQuantity ? [{ fieldId: '_quantity', value: jobQuantity }] : []),
    ...Object.entries(fieldAnswers).map(([fieldId, value]) => ({ fieldId, value })),
  ]

  async function handleContactNext() {
    setSavingContact(true)
    setContactErrors({})
    const result = await lead.start(selectedService, { name: customerName, email: customerEmail, phone: customerPhone })
    setSavingContact(false)
    if (result.fieldErrors) {
      setContactErrors(result.fieldErrors)
      return
    }
    setStep(nextAfter('contact'))
  }

  return (
    <StepHeadingLevel.Provider value={hosted ? 'h2' : 'h3'}>
    <div
      ref={containerRef}
      // T-171: on a phone the form runs edge to edge on white, with no floating card and no empty paper
      // under it; from 640 px it is the card on paper it was
      // T-218: while the choices are on show the quote link page is a column, so they can sit in its upper middle
      className={`${hosted ? 'min-h-screen' : framed ? '' : 'min-h-full'} bg-white font-body sm:bg-background sm:px-6 sm:py-10${showChoices && hosted ? START_PRESENCE.page : ''}`}
      style={brandStyleVars(widgetData?.branding?.primaryColor)}
      data-testid="request-form"
    >
      {ownTest && (
        <p className="mx-3 mt-3 max-w-xl rounded-xl border bg-butter px-4 py-2.5 text-center text-sm text-text-primary sm:mx-auto sm:mb-3 sm:mt-0" role="note" data-testid="test-mode-note">
          {TRY_IT_COPY.banner}{' '}
          <a href="/app" className="font-semibold underline underline-offset-2">
            {TRY_IT_COPY.back}
          </a>
        </p>
      )}
      {/* T-218: the choices sit in the upper middle of the quote link page (two parts of the free height above, three below) */}
      {/* T-219: a soft tint of the business's own colour behind its name, and the block in the middle of a wide screen */}
      {showChoices && hosted && <div className={START_PRESENCE.tint} aria-hidden="true" data-testid="start-tint" />}
      {showChoices && hosted && <div className={START_PRESENCE.above} aria-hidden="true" />}
      {/* T-218: the choices are large and stand on the page itself; everything else is in the card, as it was */}
      <div className={showChoices ? `w-full pb-2 ${START_PRESENCE.over}` : 'bg-white pb-2 sm:mx-auto sm:max-w-xl sm:overflow-hidden sm:rounded-3xl sm:border sm:border-border sm:shadow-warm-lg'} data-testid="form-card">
      {/* T-217: a business with more than one thing to offer opens on its choices. For a business with only the
          form and no quote sent yet, `flows` is null and what follows is the form, exactly as it was. */}
      {flows && view !== 'form' && widgetData && step !== 'loading' && step !== 'error' ? (
        <StartArea
          view={view}
          start={flows}
          business={{ tenantKey, name: widgetData.tenantName, logoUrl: widgetData.branding?.logoUrl, tagline: widgetData.branding?.tagline, contactRequirement: widgetData.contactRequirement, phoneExample: widgetData.region?.phoneExample, services: widgetData.services.map((s) => ({ id: s.id, name: s.name })) }}
          hosted={hosted}
          turnstileSiteKey={TURNSTILE_SITE_KEY}
          honeypot={honeypot}
          getToken={getTurnstileToken}
          onChoose={choose}
          onBack={backToStart}
        />
      ) : (
      <>
      {start && step !== 'loading' && step !== 'error' && step !== 'success' && step !== 'submitting' && (
        <button type="button" onClick={backToStart} className="ml-3 mt-3 inline-flex min-h-[44px] items-center gap-1 px-1 text-sm font-semibold text-text-secondary underline underline-offset-2 sm:ml-5" data-testid="form-back-to-start">
          <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true"><path d="M7.5 3 4.5 6l3 3" strokeLinecap="round" strokeLinejoin="round" /></svg>
          All options
        </button>
      )}
      {/* Widget letterhead — shown in both form and conversational modes. T-171: on the quote link page it is
          the page's h1 (the page had none); inside a business's own page it stays an h2. */}
      {widgetData && step !== 'loading' && step !== 'error' && step !== 'success' && (
        <div className="flex items-start justify-between gap-4 px-4 pt-5 sm:px-6 sm:pt-6">
          <div>
            <Letterhead as={hosted ? 'h1' : 'h2'} name={widgetData.tenantName} />
            {widgetData.branding?.tagline && (
              <p className="mt-0.5 text-xs text-text-muted">{widgetData.branding.tagline}</p>
            )}
          </div>
          {widgetData.branding?.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- signed R2 URL
            <img
              src={widgetData.branding.logoUrl}
              alt=""
              className="h-9 max-w-[120px] object-contain object-right"
            />
          )}
        </div>
      )}

      {/* Progress indicator — form mode only */}
      {displayMode !== 'conversational' && showProgress && (
        <ProgressIndicator steps={progressSteps} currentStep={currentProgressIndex} nameOnly={countUnknown} />
      )}

      {step === 'loading' && <LoadingState />}
      {step === 'error' && (
        <ErrorState
          message={error}
          onRetry={loadWidgetConfig}
          onResend={canResend ? handleSubmit : undefined}
        />
      )}

      {/* Conversational mode — replaces the form steps */}
      {displayMode === 'conversational' && widgetData && step !== 'loading' && step !== 'error' && step !== 'success' && step !== 'submitting' && (
        <ConversationalChat
          tenantKey={tenantKey}
          widgetData={widgetData}
          serviceId={serviceId}
          ownTest={ownTest}
          onComplete={(result) => {
            setQuoteResult(result)
            setStep('success')
          }}
        />
      )}

      {/* Standard form steps — only shown when NOT in conversational mode */}
      {displayMode !== 'conversational' && step === 'service' && widgetData && (
        <ServiceStep
          services={widgetData.services}
          onSelect={(id) => {
            setSelectedService(id)
            setStep('contact')
          }}
        />
      )}
      {displayMode !== 'conversational' && step === 'contact' && widgetData && (
        <ContactStep
          businessName={widgetData.tenantName}
          requirement={contactRequirementOf(widgetData.contactRequirement)}
          phoneExample={widgetData.region?.phoneExample || ''}
          phoneHint={widgetData.region?.phoneHint || ''}
          name={customerName}
          email={customerEmail}
          phone={customerPhone}
          onNameChange={setCustomerName}
          onEmailChange={setCustomerEmail}
          onPhoneChange={setCustomerPhone}
          onBack={backFrom('contact')}
          onNext={handleContactNext}
          saving={savingContact}
          serverErrors={contactErrors}
          note={demo?.contactNote}
        />
      )}
      {displayMode !== 'conversational' && step === 'questions' && widgetData && (
        <QuestionsStep
          requireOneOf={(selectedServiceData as { requireOneOf?: string[] } | undefined)?.requireOneOf ?? []}
          fields={serviceQuestions}
          answers={fieldAnswers}
          jobQuantity={jobQuantity}
          measurementModel={serviceMeasurementModel}
          onFieldChange={(id, val) => setFieldAnswers((prev) => ({ ...prev, [id]: val }))}
          onQuantityChange={setJobQuantity}
          onBack={backFrom('questions')}
          onNext={() => {
            lead.update('questions', { answers: answerList() })
            setStep(nextAfter('questions'))
          }}
        />
      )}
      {displayMode !== 'conversational' && step === 'files' && widgetData && (
        <FileUploadStep
          tenantKey={tenantKey}
          files={uploadedFiles}
          setFiles={setUploadedFiles}
          minPhotos={serviceMediaConfig?.minPhotos ?? widgetData.files.minPhotos}
          maxPhotos={serviceMediaConfig?.maxPhotos ?? widgetData.files.maxPhotos}
          maxDocs={widgetData.files.maxDocs}
          photoGuidance={serviceMediaConfig?.photoGuidance ?? null}
          requiredAngles={serviceMediaConfig?.requiredAngles ?? []}
          samplePhotoUrl={demo && selectedServiceData ? demo.samplePhotos[selectedServiceData.name] : undefined}
          onBack={backFrom('files') ?? (() => setStep('contact'))}
          onNext={() => {
            lead.update('photos', { assetIds: uploadedFiles.filter((f) => f.status === 'complete').map((f) => f.assetId) })
            setStep('job')
          }}
        />
      )}
      {displayMode !== 'conversational' && step === 'job' && widgetData && (
        <JobDetailsStep
          postalCodeLabel={widgetData.region?.postalCodeLabel || 'Postcode'}
          postalCodeExample={widgetData.region?.postalCodeExample || ''}
          postcode={jobPostcode}
          postcodeError={postcodeError}
          description={jobDescription}
          descriptionRequired={descriptionRequired(serviceQuestions.length)}
          onPostcodeChange={(value) => {
            setJobPostcode(value)
            setPostcodeError(null)
          }}
          onDescriptionChange={setJobDescription}
          onBack={backFrom('job')}
          onSubmit={() => {
            lead.update('details', { postcode: jobPostcode })
            handleSubmit()
          }}
        />
      )}
      {displayMode !== 'conversational' && step === 'submitting' && <SubmittingState />}
      {step === 'success' && quoteResult && (
        <SuccessState quoteUrl={quoteResult.quoteViewUrl} quoteId={quoteResult.quoteId} locale={widgetData?.region?.locale} businessName={widgetData?.tenantName || 'The business'} hasEmail={!demo && (displayMode === 'conversational' || Boolean(customerEmail.trim()))} hosted={hosted} shownBelow={Boolean(demo)} />
      )}

      </>
      )}

      {/* Honeypot — off-screen, never shown to humans */}
      <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px', top: 0, height: 0, overflow: 'hidden' }}>
        <label>
          Website
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
          />
        </label>
      </div>

      {/* Turnstile challenge mounts here only if Cloudflare requires interaction */}
      <div ref={turnstileRef} className="flex justify-center empty:hidden px-6 pb-2" />
      </div>
      {/* T-218: "Already have a quote?", under the form, for a business that has sent one */}
      {askOffered && view === 'form' && step !== 'loading' && step !== 'error' && step !== 'success' && step !== 'submitting' && (
        <AskLink onAsk={() => choose('ask')} className="mx-auto max-w-xl sm:pt-2" />
      )}
      {showChoices && hosted && <div className={START_PRESENCE.below} aria-hidden="true" />}
      {widgetData?.branding?.showPoweredBy !== false && (
        // T-171: readable: 12 px in text-muted, which is 4.5:1 on white and on paper (it was 10 px)
        <div className="mx-auto flex max-w-xl items-center justify-center gap-3 px-4 py-4 sm:mt-4 sm:py-0" data-testid="powered-by">
          <div className="tape-rule w-12 opacity-50" aria-hidden="true" />
          <span className="figure text-xs text-text-muted">Powered by {PRODUCT_NAME}</span>
          <div className="tape-rule w-12 opacity-50" aria-hidden="true" />
        </div>
      )}
    </div>
    </StepHeadingLevel.Provider>
  )
}

/**
 * T-171: the business's name at the top of the form. On the quote link page
 * it is the page's h1, with "Instant estimate" as part of it.
 */
function Letterhead({ as: Tag, name }: { as: 'h1' | 'h2'; name: string }) {
  return (
    <Tag className="leading-tight" data-testid="form-heading">
      <span className="mb-0.5 block text-xs font-semibold uppercase tracking-[0.16em] text-tertiary">Instant estimate</span>
      <span className="block font-display text-lg font-bold text-text-primary">{name}</span>
    </Tag>
  )
}

// Step Components

/**
 * T-171: where the customer is in the form. Under 640 px it is one line,
 * "Step 3 of 5" with the step's name, over a bar of that many parts: five
 * labelled dots do not fit a phone (the labels were cut off at 390 px). From
 * 640 px it is the labelled row it was.
 */
function ProgressIndicator({ steps, currentStep, nameOnly = false }: { steps: string[]; currentStep: number; nameOnly?: boolean }) {
  // T-172: the number of steps is not known yet (it depends on the service
  // chosen on this step), so no total is shown in words, in bar parts or in
  // numbered steps: only this step's name. The count starts on the next step.
  if (nameOnly) {
    return (
      <div className="px-4 pt-4 pb-2 sm:px-6 sm:pt-5 sm:pb-3" data-testid="step-bar" data-count="unknown">
        <p className="text-sm font-semibold text-text-primary" data-testid="step-name">{steps[currentStep]}</p>
      </div>
    )
  }
  return (
    <div className="px-4 pt-4 pb-2 sm:px-6 sm:pt-5 sm:pb-3" data-testid="step-bar">
      {/* a phone */}
      <div className="sm:hidden" data-testid="step-bar-compact">
        <p className="flex items-baseline justify-between gap-3 text-sm">
          <span className="font-semibold text-text-primary" data-testid="step-count">
            Step {currentStep + 1} of {steps.length}
          </span>
          <span className="text-text-secondary" data-testid="step-name">{steps[currentStep]}</span>
        </p>
        <div className="mt-2 flex gap-1" aria-hidden="true">
          {steps.map((label, index) => (
            <span key={label} className={`h-1.5 flex-1 rounded-full ${index <= currentStep ? 'bg-primary' : 'bg-border-strong'}`} />
          ))}
        </div>
      </div>
      {/* wider: each step's label sits under its number, in a column of its own, so five labels fit the card
          (in one row beside their numbers they ran past its edge) */}
      <ol className="hidden sm:grid" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }} data-testid="step-bar-full">
        {steps.map((label, index) => {
          const isActive = index === currentStep
          const isCompleted = index < currentStep
          return (
            <li key={label} className="relative flex flex-col items-center text-center" aria-current={isActive ? 'step' : undefined}>
              {/* the line to the next step, from this number's middle to the next one's */}
              {index < steps.length - 1 && (
                <span className="absolute left-1/2 top-3.5 w-full -translate-y-1/2 px-5" aria-hidden="true">
                  <span className={index < currentStep ? 'block h-[3px] rounded-full bg-primary' : 'block tape-rule opacity-60'} />
                </span>
              )}
              <div
                className={`relative w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                  isActive || isCompleted ? 'bg-primary text-on-primary' : 'bg-surface border border-border text-text-muted'
                }`}
              >
                {isCompleted ? (
                  <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                    <path
                      fillRule="evenodd"
                      d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                      clipRule="evenodd"
                    />
                  </svg>
                ) : (
                  index + 1
                )}
              </div>
              <span
                className={`mt-1.5 whitespace-nowrap text-xs font-semibold uppercase tracking-[0.08em] ${
                  isActive ? 'text-text-primary' : isCompleted ? 'text-text-secondary' : 'text-text-muted'
                }`}
                data-testid="step-label"
              >
                {label}
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function LoadingState() {
  return (
    <div className="flex flex-col items-center justify-center py-12">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mb-4"></div>
      <p className="text-text-muted text-sm">Loading...</p>
    </div>
  )
}

function ErrorState({
  message,
  onRetry,
  onResend,
}: {
  message: string | null
  onRetry: () => void
  /** T-173: send the same request again; given only when nothing typed was at fault */
  onResend?: () => void
}) {
  return (
    <div className="text-center py-12 px-4">
      <div className="text-4xl mb-4">⚠️</div>
      <p className="text-text-secondary mb-4">{message || 'Something went wrong'}</p>

      {onResend ? (
        <>
          <p className="text-sm text-text-secondary mb-4" data-testid="answers-kept">Your answers are still here. Nothing you typed has been lost.</p>
          <button
            onClick={onResend}
            data-testid="resend-request"
            className="min-h-[44px] px-5 py-3 text-sm font-semibold bg-primary text-on-primary rounded-xl hover:bg-primary-hover transition"
          >
            Try again
          </button>
        </>
      ) : (
        <button
          onClick={onRetry}
          className="px-5 py-3 text-sm font-semibold text-text-secondary bg-surface border border-border rounded-xl hover:border-border-strong transition"
        >
          Start Over
        </button>
      )}
    </div>
  )
}

function ServiceStep({
  services,
  onSelect,
}: {
  services: Array<{ id: string; name: string }>
  onSelect: (id: string) => void
}) {
  return (
    <div className="p-4 sm:p-6">
      <StepTitle className="mb-4">What do you need?</StepTitle>
      <div className="space-y-2">
        {services.map((service) => (
          <button
            key={service.id}
            onClick={() => onSelect(service.id)}
            className="w-full min-h-[48px] text-left px-5 py-4 text-[15px] font-medium text-text-primary bg-white border border-field rounded-xl hover:border-primary hover:bg-mint transition"
          >
            {service.name}
          </button>
        ))}
      </div>
    </div>
  )
}

function FileUploadStep({
  tenantKey,
  files,
  setFiles,
  minPhotos,
  maxPhotos,
  maxDocs,
  photoGuidance,
  requiredAngles,
  samplePhotoUrl,
  onBack,
  onNext,
}: {
  tenantKey: string
  /** T-153 demo: offer a photo shipped with the app */
  samplePhotoUrl?: string
  files: UploadedFile[]
  setFiles: React.Dispatch<React.SetStateAction<UploadedFile[]>>
  minPhotos: number
  maxPhotos: number
  maxDocs: number
  photoGuidance: string | null
  requiredAngles: Array<{ id: string; label: string; guidance?: string }>
  onBack: () => void
  onNext: () => void
}) {
  const [isUploading, setIsUploading] = useState(false)
  const [rejectMessage, setRejectMessage] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Which guided-capture slot the next selected file should fill (T-107)
  const pendingAngleRef = useRef<string | null>(null)

  const photoCount = files.filter((f) => f.file.type.startsWith('image/')).length
  const docCount = files.filter((f) => f.file.type === 'application/pdf').length
  const canAddPhotos = photoCount < maxPhotos
  const canAddDocs = docCount < maxDocs

  async function startUpload(tempId: string, file: File) {
    try {
      // T-172: a small copy of a photo for small pictures; null for a document, or if the browser cannot make one
      const small = await makeSmallPhoto(file)

      // 1. Initialize upload
      // T-222: read through apiFetch, so a customer is never shown an error's own text under a photo
      const init = await apiFetch<{ uploads?: Array<{ assetId: string; uploadUrl: string; smallUploadUrl?: string }> }>('/api/public/uploads/init', {
        method: 'POST',
        json: { tenantKey, files: [{ fileName: file.name, contentType: file.type, sizeBytes: file.size, ...smallPhotoDeclaration(small) }] },
        fallback: UPLOAD_FAILED,
      })
      if (!init.ok || !init.data.uploads?.[0]) {
        throw new PlainError(init.ok ? UPLOAD_FAILED : init.message)
      }

      const { assetId, uploadUrl, smallUploadUrl } = init.data.uploads[0]

      // Update with assetId
      setFiles((prev) =>
        prev.map((f) =>
          f.id === tempId ? { ...f, assetId, status: 'uploading' as const } : f
        )
      )

      // 2. Upload file to R2 (or fallback endpoint), and the small copy beside it.
      // The small copy never fails the upload (uploadSmallPhoto does not throw).
      const [uploadResponse] = await Promise.all([
        fetch(uploadUrl, {
          method: 'PUT',
          body: file,
          headers: { 'Content-Type': file.type },
        }),
        uploadSmallPhoto(small, smallUploadUrl),
      ])

      if (!uploadResponse.ok) {
        throw new PlainError(UPLOAD_FAILED)
      }

      // Mark as complete
      setFiles((prev) =>
        prev.map((f) =>
          f.id === tempId ? { ...f, status: 'complete' as const, progress: 100 } : f
        )
      )
    } catch (err) {
      // Mark as error
      setFiles((prev) =>
        prev.map((f) =>
          f.id === tempId
            ? { ...f, status: 'error' as const, error: plainError(err, UPLOAD_FAILED) }
            : f
        )
      )
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const selectedFiles = Array.from(e.target.files || [])
    const angleId = pendingAngleRef.current
    pendingAngleRef.current = null
    await addFiles(selectedFiles, angleId)
  }

  /** T-153 demo: the sample photo goes through the same checks and upload */
  async function useSamplePhoto() {
    if (!samplePhotoUrl) return
    setRejectMessage(null)
    try {
      const blob = await (await fetch(samplePhotoUrl)).blob()
      const name = samplePhotoUrl.split('/').pop() || 'sample-photo.png'
      const firstOpenAngle = requiredAngles.find((a) => !filledAngleIds.has(a.id))?.id ?? null
      await addFiles([new File([blob], name, { type: blob.type || 'image/png' })], firstOpenAngle)
    } catch {
      setRejectMessage('The sample photo could not be loaded.')
    }
  }

  async function addFiles(selectedFiles: File[], angleId: string | null) {
    if (selectedFiles.length === 0) return

    setIsUploading(true)
    setRejectMessage(null)

    let currentPhotoCount = photoCount
    let currentDocCount = docCount
    let isFirst = true

    for (const file of selectedFiles) {
      // Check file type
      const isImage = file.type.startsWith('image/')
      const isDoc = file.type === 'application/pdf'
      const fileAngleId = isImage && isFirst ? (angleId ?? undefined) : undefined
      isFirst = false

      if (!isImage && !isDoc) {
        continue // Skip unsupported files
      }

      // Check limits
      if (isImage && currentPhotoCount >= maxPhotos) continue
      if (isDoc && currentDocCount >= maxDocs) continue
      if (isImage) currentPhotoCount++
      if (isDoc) currentDocCount++

      // Quality pre-check for photos (T-107): hard-reject tiny images,
      // hold soft issues (blur/exposure) for the customer's decision
      let qualityIssues: string[] | undefined
      if (isImage) {
        const quality = await assessImageQuality(file)
        if (!quality.ok) {
          setRejectMessage(quality.issues[0]?.message || 'This photo could not be used.')
          currentPhotoCount--
          continue
        }
        if (quality.issues.length > 0) {
          qualityIssues = quality.issues.map((i) => i.message)
        }
      }

      // Create preview
      const previewUrl = URL.createObjectURL(file)
      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`

      // Add to list — photos with soft quality issues wait for the customer's
      // decision (retake vs use anyway) before uploading
      const newFile: UploadedFile = {
        id: tempId,
        assetId: '',
        file,
        previewUrl,
        status: qualityIssues ? 'needs_review' : 'pending',
        progress: 0,
        angleId: fileAngleId,
        qualityIssues,
      }

      setFiles((prev) => [...prev, newFile])

      if (!qualityIssues) {
        await startUpload(tempId, file)
      }
    }

    setIsUploading(false)
    // Reset input
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  function handleUseAnyway(fileId: string) {
    const target = files.find((f) => f.id === fileId)
    if (!target) return
    setFiles((prev) =>
      prev.map((f) => (f.id === fileId ? { ...f, status: 'pending' as const } : f))
    )
    startUpload(fileId, target.file)
  }

  function handleRemove(fileId: string) {
    setFiles((prev) => {
      const file = prev.find((f) => f.id === fileId)
      if (file) {
        URL.revokeObjectURL(file.previewUrl)
      }
      return prev.filter((f) => f.id !== fileId)
    })
  }

  function openPickerForAngle(angleId: string | null) {
    pendingAngleRef.current = angleId
    fileInputRef.current?.click()
  }

  const filledAngleIds = new Set(
    files.filter((f) => f.angleId && f.status !== 'error').map((f) => f.angleId)
  )
  const hasGuidedCapture = requiredAngles.length > 0

  const settledPhotoCount = files.filter(
    (f) => f.file.type.startsWith('image/') && (f.status === 'complete' || f.status === 'uploading' || f.status === 'pending')
  ).length
  const hasUnresolvedReview = files.some((f) => f.status === 'needs_review')
  const hasMinPhotos = settledPhotoCount >= minPhotos
  const canContinue =
    hasMinPhotos && !isUploading && !hasUnresolvedReview && files.every((f) => f.status !== 'uploading')

  return (
    <div className="p-4 sm:p-6">
      <StepTitle className="mb-2">Photos &amp; Documents</StepTitle>
      <p className="text-sm text-text-secondary mb-2">
        {minPhotos > 0
          ? `Add at least ${minPhotos} photo${minPhotos > 1 ? 's' : ''} of the job`
          : 'Add photos or documents (optional)'}
      </p>

      {/* T-153 demo: a photo shipped with the app */}
      {samplePhotoUrl && canAddPhotos && (
        <button
          type="button"
          data-testid="use-sample-photo"
          onClick={useSamplePhoto}
          disabled={isUploading}
          className="mb-4 w-full rounded-xl border-2 border-dashed border-primary bg-mint px-4 py-3 text-sm font-semibold text-primary hover:border-primary disabled:opacity-50"
        >
          Use a sample photo
        </button>
      )}

      {/* Photo guidance from service configuration */}
      {photoGuidance && (
        <div className="mb-4 p-3 bg-primary-light border border-primary/20 rounded-lg">
          <p className="text-sm text-text-primary">{photoGuidance}</p>
        </div>
      )}

      {/* Guided capture slots (T-107): one card per configured angle */}
      {hasGuidedCapture && (
        <div className="mb-4">
          {/* T-171: a list of photos that help, not a check of what a photo shows. An item is marked only
              when the customer taps it and adds a photo for it. */}
          <p className="text-sm font-medium text-text-secondary mb-2" data-testid="photo-list-lead">
            Photos that help. Tap one to add it ({filledAngleIds.size} of {requiredAngles.length} added):
          </p>
          <div className="space-y-2">
            {requiredAngles.map((angle) => {
              const filled = filledAngleIds.has(angle.id)
              const slotFile = files.find((f) => f.angleId === angle.id && f.status !== 'error')
              return (
                <button
                  key={angle.id}
                  type="button"
                  onClick={() => !filled && canAddPhotos && openPickerForAngle(angle.id)}
                  disabled={filled || !canAddPhotos}
                  data-testid="photo-item"
                  data-filled={filled ? 'true' : 'false'}
                  className={`w-full min-h-[56px] flex items-center gap-3 p-3 rounded-lg border text-left transition-colors ${
                    filled
                      ? 'border-secondary-line bg-secondary-light'
                      : 'border-dashed border-field hover:border-primary hover:bg-mint'
                  }`}
                >
                  {filled && slotFile ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={slotFile.previewUrl}
                      alt={angle.label}
                      className="w-10 h-10 rounded-sm object-cover flex-shrink-0"
                    />
                  ) : (
                    <span className="w-10 h-10 rounded-xl bg-surface flex items-center justify-center flex-shrink-0 text-lg">
                      📷
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-text-primary">
                      {angle.label}
                      {filled && (
                        <span className="ml-2 text-secondary">
                          <span aria-hidden="true">✓</span> <span className="text-xs font-semibold">Photo added</span>
                        </span>
                      )}
                    </span>
                    {angle.guidance && !filled && (
                      <span className="block text-xs text-text-muted">{angle.guidance}</span>
                    )}
                  </span>
                  {!filled && <span className="text-xs font-medium text-primary flex-shrink-0">Add photo</span>}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Hard-rejected photo message (too small etc.) */}
      {rejectMessage && (
        <div className="mb-4 p-3 bg-danger-light border border-danger-line rounded-lg">
          <p className="text-sm text-danger">{rejectMessage}</p>
        </div>
      )}

      {/* File grid */}
      <div className="grid grid-cols-3 gap-2 mb-4">
        {files.map((file) => (
          <div
            key={file.id}
            className="relative aspect-square bg-surface rounded-xl overflow-hidden"
          >
            {file.file.type.startsWith('image/') ? (
              <img
                src={file.previewUrl}
                alt={file.file.name}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                <div className="text-center">
                  <span className="text-2xl">📄</span>
                  <p className="text-xs text-text-muted mt-1 px-1 truncate">{file.file.name}</p>
                </div>
              </div>
            )}

            {/* Status overlay */}
            {file.status === 'uploading' && (
              <div className="absolute inset-0 bg-black bg-opacity-50 flex items-center justify-center">
                <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-white"></div>
              </div>
            )}

            {file.status === 'error' && (
              <div className="absolute inset-0 bg-[color-mix(in_srgb,var(--color-danger)_75%,transparent)] flex items-center justify-center">
                <span className="text-white text-xs px-2 text-center">{file.error}</span>
              </div>
            )}

            {/* Quality review overlay (T-107): retake vs use anyway */}
            {file.status === 'needs_review' && (
              <div className="absolute inset-0 bg-black bg-opacity-70 flex flex-col items-center justify-center p-1.5 text-center">
                <span className="text-butter text-[10px] leading-tight mb-1.5">
                  {file.qualityIssues?.[0] || 'This photo may be hard to analyse.'}
                </span>
                <button
                  onClick={() => handleRemove(file.id)}
                  className="w-full mb-1 px-1 py-1 bg-white text-ink rounded-sm text-[10px] font-semibold hover:bg-surface"
                >
                  Retake
                </button>
                <button
                  onClick={() => handleUseAnyway(file.id)}
                  className="w-full px-1 py-1 bg-transparent border border-white/60 text-white rounded-sm text-[10px] hover:bg-white/10"
                >
                  Use anyway
                </button>
              </div>
            )}

            {/* Remove button */}
            {file.status !== 'uploading' && file.status !== 'needs_review' && (
              <button
                onClick={() => handleRemove(file.id)}
                className="absolute top-1 right-1 w-6 h-6 bg-black bg-opacity-50 rounded-full text-white text-sm flex items-center justify-center hover:bg-opacity-75"
              >
                ×
              </button>
            )}
          </div>
        ))}

        {/* T-171: the general Add. It opens the same picker with no item chosen, so a photo added here counts
            toward the total and never toward a named shot. (It was a label around the input: a choice of
            item left over from a cancelled pick could then mark that item for the wrong photo.) */}
        <button
          type="button"
          onClick={() => openPickerForAngle(null)}
          data-testid="add-photo"
          className={`aspect-square bg-surface rounded-xl border-2 border-dashed border-field items-center justify-center hover:bg-mint ${
            canAddPhotos || canAddDocs ? 'flex' : 'hidden'
          }`}
        >
          <span className="text-center">
            <span className="block text-2xl text-text-secondary" aria-hidden="true">+</span>
            <span className="mt-1 block text-xs font-semibold text-text-secondary">Add a photo</span>
          </span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept={[
            ...(canAddPhotos ? ['image/jpeg', 'image/png', 'image/webp'] : []),
            ...(canAddDocs ? ['application/pdf'] : []),
          ].join(',')}
          multiple
          onChange={handleFileSelect}
          className="hidden"
          data-testid="photo-input"
        />
      </div>

      {/* Status text */}
      <p className="text-xs text-text-muted mb-4">
        {photoCount} of {maxPhotos} photos
        {maxDocs > 0 && ` | ${docCount} of ${maxDocs} documents`}
      </p>

      {/* Validation message */}
      {!hasMinPhotos && minPhotos > 0 && (
        <p className="text-xs text-tertiary mb-4" data-testid="photos-needed" role="status">
          Please add at least {minPhotos} photo{minPhotos > 1 ? 's' : ''} to continue
        </p>
      )}

      <div className="flex gap-3 mt-6">
        <button
          onClick={onBack}
          className="px-5 py-3 text-sm font-semibold text-text-secondary bg-surface border border-border rounded-xl hover:border-border-strong transition"
        >
          Back
        </button>
        <button
          onClick={onNext}
          disabled={!canContinue}
          className="flex-1 px-4 py-3.5 text-[15px] font-display font-bold bg-primary text-on-primary rounded-xl hover:bg-primary-hover active:scale-[0.995] disabled:opacity-50 disabled:cursor-not-allowed transition"
        >
          Continue
        </button>
      </div>
    </div>
  )
}

function SubmittingState() {
  return (
    <div className="flex flex-col items-center justify-center py-12">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mb-4"></div>
      <p className="text-text-muted text-sm">Submitting your request...</p>
    </div>
  )
}

/** What the finished screen needs of a priced estimate, from the same poll that watches for it */
interface ShownEstimate {
  total: number
  currency: string
  lines: Array<{ label: string; amount: number }>
  minimumCharge: number | null
  /** T-146: a quote once the business has reviewed it, an estimate before */
  reviewed: boolean
}

/**
 * The finished screen.
 *
 * T-171: nothing here opens a new tab. On the quote link page (`hosted`) the
 * customer is moved straight into what is ready: the question when there is
 * one, the estimate otherwise. Inside a business's own page the screen shows
 * the estimate itself (the total and its lines, from the business's prices),
 * and the link to the whole of it replaces the page it is on, in the same tab
 * (`target="_top"`: the form is in a frame there). On /demo the estimate is
 * shown by the page, just below (`shownBelow`), so this screen only says so.
 */
function SuccessState({
  quoteUrl,
  quoteId,
  locale = 'en-GB',
  businessName,
  hasEmail = true,
  hosted = false,
  shownBelow = false,
}: {
  quoteUrl: string
  quoteId: string
  locale?: string
  /** T-146: "{business} will review and send it shortly" */
  businessName: string
  /** T-151: a phone-only customer can't be emailed the link */
  hasEmail?: boolean
  /** The quote link page: move straight into the estimate or the question */
  hosted?: boolean
  /** /demo: the page shows the estimate under the form */
  shownBelow?: boolean
}) {
  // T-108: poll quote status while the customer is still here — if the quote
  // needs a quick confirmation, route them to it in-flow instead of waiting
  // for an email they may never open.
  const [liveStatus, setLiveStatus] = useState<string | null>(null)
  // T-109: provisional range shown the moment pricing is computed
  const [range, setRange] = useState<{ low: number; high: number; currency: string } | null>(null)
  // T-171: the estimate itself, for the finished screen
  const [estimate, setEstimate] = useState<ShownEstimate | null>(null)

  const token = (() => {
    try {
      return new URL(quoteUrl, window.location.origin).searchParams.get('token')
    } catch {
      return null
    }
  })()
  const clarifyUrl = token ? `/q/${quoteId}/clarify?token=${token}` : null
  // inside a frame, a link replaces the page the frame is on: the same tab, never a new one
  const framed = typeof window !== 'undefined' && window.parent !== window
  const sameTab = framed ? { target: '_top' } : {}

  // Queue processing: past the poll window we stop checking
  const [timedOut, setTimedOut] = useState(false)
  // T-178: after 60 seconds of "Preparing" the customer is told it is slow (the page keeps checking)
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_PREPARING_MS)
    return () => clearTimeout(timer)
  }, [])
  // T-147: priced and visible to the customer, awaiting the business's confirmation
  const [estimateShown, setEstimateShown] = useState(false)

  // T-204: the shared schedule (waiting-poll.ts): every few seconds at first, then less often, for 16
  // minutes in all (it was every 3 seconds for 5 minutes). A request put back for a busy AI provider can
  // take up to 15 (T-203). The screens and their words are unchanged; only how long the page looks.
  useEffect(() => {
    if (!token) return
    let cancelled = false
    const stop = startWaitingPoll(
      async () => {
        const res = await fetch(`/api/public/quotes/${quoteId}?token=${token}&poll=1`)
        if (!res.ok) return false
        const data = await res.json()
        if (cancelled) return true
        if (data.provisional?.rangeLow) {
          setRange({
            low: data.provisional.rangeLow,
            high: data.provisional.rangeHigh,
            currency: data.pricing?.currency || 'GBP',
          })
        }
        if (!['awaiting_clarification', 'pending_review', 'sent', 'viewed', 'failed'].includes(data.status)) return false
        // T-147: an estimate shown while the business reviews it is ready to view
        const shown = data.status === 'pending_review' && data.review?.confirmationPending === true
        if ((shown || data.status === 'sent' || data.status === 'viewed') && !data.provisional && typeof data.pricing?.total === 'number' && data.pricing.total > 0) {
          const split = splitMinimum((data.pricing.breakdown ?? []) as Array<{ label: string; amount: number }>)
          setEstimate({
            total: data.pricing.total,
            currency: data.pricing.currency || 'GBP',
            lines: split.lines.map((l) => ({ label: l.label, amount: l.amount })),
            minimumCharge: split.minimum?.minimumCharge ?? null,
            reviewed: data.review?.state === 'quote',
          })
        }
        setEstimateShown(shown)
        setLiveStatus(data.status)
        // settled: nothing more will change on this screen
        return shown || ['sent', 'viewed', 'failed'].includes(data.status)
      },
      () => {
        if (!cancelled) setTimedOut(true)
      }
    )

    return () => {
      cancelled = true
      stop()
    }
  }, [quoteId, token])

  const isReady = liveStatus === 'sent' || liveStatus === 'viewed'
  // T-171: on the quote link page the customer goes straight on, in this tab
  const destination =
    liveStatus === 'awaiting_clarification' && clarifyUrl ? clarifyUrl : (liveStatus === 'pending_review' && estimateShown) || isReady ? quoteUrl : null
  useEffect(() => {
    if (!hosted || !destination) return
    // T-199: a customer on the business's own address stays on it (the same page, served there)
    const here = { host: window.location.host, origin: window.location.origin }
    window.location.assign(onSameAddress(destination, here, process.env.NEXT_PUBLIC_APP_URL || window.location.origin, addressHostFrom(process.env.NEXT_PUBLIC_OWN_ADDRESS_HOST)))
  }, [hosted, destination])

  // T-133: Intl formatting in the tenant's locale, whole units for a range
  const rangeDisplay = range
    ? `${formatMoney(range.low, range.currency, locale, { decimals: 0 })} – ${formatMoney(range.high, range.currency, locale, { decimals: 0 })}`
    : null
  const linkClass = 'inline-flex min-h-[48px] items-center justify-center px-6 py-3 font-semibold bg-primary text-on-primary rounded-xl hover:bg-primary-hover transition'

  if (hosted && destination) {
    return (
      <div className="text-center py-12 px-6" role="status" aria-live="polite" data-testid="finished-moving">
        <h3 className="font-display text-xl font-bold text-text-primary">
          {liveStatus === 'awaiting_clarification' ? 'One quick check' : 'Your estimate is ready'}
        </h3>
        <div className="tape-rule w-48 mx-auto my-6" aria-hidden="true" />
        <p className="text-sm text-text-secondary">
          Opening it now.{' '}
          <a href={destination} className="font-semibold text-primary underline underline-offset-4" data-testid="finished-link">
            Open it yourself
          </a>
        </p>
      </div>
    )
  }

  // Quote needs a quick confirmation — bring the customer to it now
  if (liveStatus === 'awaiting_clarification' && clarifyUrl) {
    return (
      <div className="text-center py-12 px-6" data-testid="finished-question">
        <h3 className="font-display text-xl font-bold text-text-primary mb-2">One quick check</h3>
        {rangeDisplay && (
          <p className="figure text-2xl font-medium text-text-primary mb-2">{rangeDisplay}</p>
        )}
        <p className="text-sm text-text-secondary mb-6">
          {rangeDisplay
            ? 'That’s our estimated range. Confirm a detail so we can price it for your job.'
            : 'Confirm a detail and your estimate will be ready in seconds.'}
        </p>
        {shownBelow ? null : (
          <a href={clarifyUrl} {...sameTab} className={linkClass} data-testid="finished-link">
            Confirm details
          </a>
        )}
      </div>
    )
  }

  // The estimate is ready: shown early while the business confirms it (T-147), or sent
  if ((liveStatus === 'pending_review' && estimateShown) || isReady) {
    const noun = estimate?.reviewed ? 'quote' : 'estimate'
    return (
      <div className="py-8 px-4 sm:px-6 animate-fade-in-up" data-testid="finished-ready">
        <div className="text-center">
          <h3 className="font-display text-xl font-bold text-text-primary mb-1">Your {noun} is ready</h3>
          <p className="text-sm text-text-secondary">
            {shownBelow ? 'It is shown just below.' : estimateShown ? `${businessName} will confirm it shortly.` : `From ${businessName}, for the job you described.`}
          </p>
        </div>
        {/* the estimate itself: the total and its lines, as the business's prices made them */}
        {estimate && !shownBelow && (
          <div className="mt-5 rounded-2xl border border-border bg-background p-5 text-left" data-testid="finished-estimate">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-text-secondary">Your {noun}</p>
            <p className="figure mt-1 text-4xl font-medium text-text-primary" data-testid="finished-total">
              {formatMoney(estimate.total, estimate.currency, locale)}
            </p>
            {estimate.lines.length > 0 && (
              <ul className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
                {estimate.lines.map((line, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-4">
                    <span className="text-text-secondary">{line.label}</span>
                    <span className="figure whitespace-nowrap text-text-primary">{formatMoney(line.amount, estimate.currency, locale)}</span>
                  </li>
                ))}
              </ul>
            )}
            <MinimumNote minimumCharge={estimate.minimumCharge} currency={estimate.currency} locale={locale} className="mt-3 text-sm text-text-secondary" />
          </div>
        )}
        {!shownBelow && (
          <p className="mt-5 text-center">
            <a href={quoteUrl} {...sameTab} className={linkClass} data-testid="finished-link">
              View your {noun}
            </a>
          </p>
        )}
      </div>
    )
  }

  // T-201: a quote held for the business shows no figure at all. Until T-201 a
  // range the customer had been shown while confirming a detail stayed on the
  // screen here ("being prepared", with a low and a high); the public quote API
  // no longer sends one for a held quote, and this screen no longer keeps one.

  // Failed, held for the business (no figure to show) or unusually slow —
  // the request is safe; email is the channel now
  if (liveStatus === 'failed' || liveStatus === 'pending_review' || timedOut) {
    return (
      <div className="text-center py-12 px-6" data-testid="finished-received">
        <h3 className="font-display text-xl font-bold text-text-primary mb-2">We have your request</h3>
        <p className="text-sm text-text-secondary">
          {liveStatus === 'pending_review'
            ? `Your estimate is being prepared. ${businessName} will review and send it shortly.`
            : liveStatus === 'failed'
              ? failedRequestLine(businessName)
              : slowPreparingLine(hasEmail)}
        </p>
      </div>
    )
  }

  // Queued / generating: the worker is pricing it now
  return (
    <div className="text-center py-12 px-6" role="status" aria-live="polite" data-testid="finished-preparing">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-text-muted mb-3">Request received</p>
      <h3 className="font-display text-xl font-bold text-text-primary">Preparing your estimate</h3>
      <div className="tape-rule tape-measuring w-48 mx-auto my-6" aria-hidden="true" />
      <p className="text-sm text-text-secondary mb-6 max-w-xs mx-auto" data-testid={slow ? 'finished-slow' : 'finished-usual'}>
        {slow
          ? slowPreparingLine(hasEmail)
          : hasEmail ? 'This usually takes a minute or two. Keep this open — or we’ll email you the link when it’s ready.' : 'This usually takes a minute or two. Keep this page open.'}
      </p>
      <a
        href={quoteUrl}
        {...sameTab}
        className="inline-flex min-h-[44px] items-center text-sm font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
        data-testid="finished-link"
      >
        Open the estimate page
      </a>
    </div>
  )
}
