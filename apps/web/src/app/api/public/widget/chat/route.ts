import { checkContact, contactRequirementOf, usableContact } from '@/lib/contact-rules'
import { getRegion } from '@qolumns/shared'
import { createAdminClient } from '@/lib/supabase/server'
import { geminiThinkingConfig, geminiUrlFor } from '@/lib/ai/models'
import { checkPublicRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { DESCRIPTION_FIELD, activeService, chatStandIn, chatSystemPrompt, cleanHistory, cleanMessage, cleanModelAnswers, cleanState, stateBlock, type ChatBusiness, type ChatField } from '@/lib/widget-chat'
import { NextResponse } from 'next/server'
import { jsonRoute } from '@/lib/api-route'

/**
 * POST /api/public/widget/chat
 *
 * Conversational widget endpoint. A registry model drives a chat-based
 * quote intake, extracting structured field values from natural language.
 * Produces the same CreateQuoteRequest when complete.
 *
 * T-221: the instruction is fixed words plus the business's own configuration
 * and nothing else. What the page sends back (what was collected, the earlier
 * turns, the message) is validated against that configuration, cut to length
 * and given to the model as data (lib/widget-chat.ts). The service a request
 * ends on must be one of the business's active services. The model's key
 * travels in a header, and nothing a customer typed is written to a log.
 */


interface ChatRequestBody {
  tenantKey: string
  serviceId?: string
  message: string
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>
  extractedFields?: Record<string, string | number | boolean | null>
  fieldAnswers?: Array<{ fieldId: string; value: string }>
}

interface ExtractedFields {
  [key: string]: string | number | boolean
}

interface ChatAPIResponse {
  reply: string
  extractedFields: ExtractedFields
  fieldAnswers?: Array<{ fieldId: string; value: string }>
  nextQuestion?: string
  isComplete: boolean
  formData?: {
    serviceId: string
    customer: { name: string; email?: string; phone?: string }
    job: {
      address?: string
      postcodeOrZip?: string
      answers: Array<{ fieldId: string; value: string | number | boolean | string[] }>
    }
    assetIds: string[]
  }
}

async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as Partial<ChatRequestBody> | null

    if (!body || typeof body.tenantKey !== 'string' || !body.tenantKey) {
      return NextResponse.json(
        { error: { code: 'MISSING_TENANT_KEY', message: 'tenantKey is required' } },
        { status: 400 }
      )
    }

    const isStart = body.message === '__start__'
    const message = cleanMessage(body.message)
    if (!message) {
      return NextResponse.json(
        { error: { code: 'MISSING_MESSAGE', message: 'message is required' } },
        { status: 400 }
      )
    }

    // Rate limit before any DB access — every turn costs a model call
    const rate = await checkPublicRateLimit('chat', {
      ip: getClientIp(request),
      tenantKey: body.tenantKey,
    })
    if (!rate.allowed) {
      return rateLimitedResponse(rate)
    }

    const supabase = createAdminClient()

    // Validate tenant
    const { data: tenantSite, error: siteError } = await supabase
      .from('tenant_sites')
      .select('tenant_id, is_active')
      .eq('tenant_key', body.tenantKey)
      .single()

    if (siteError || !tenantSite) {
      return NextResponse.json(
        { error: { code: 'INVALID_TENANT_KEY', message: 'Invalid or unknown tenant key' } },
        { status: 400 }
      )
    }

    if (!tenantSite.is_active) {
      return NextResponse.json(
        { error: { code: 'TENANT_INACTIVE', message: 'This tenant is not active' } },
        { status: 403 }
      )
    }

    const tenantId = tenantSite.tenant_id

    // Load tenant info
    const { data: tenant } = await supabase
      .from('tenants')
      .select('name, region, contact_requirement')
      .eq('id', tenantId)
      .single()
    // T-151: which contact details this business requires, and the region's wording
    const contactRule = contactRequirementOf(tenant?.contact_requirement)
    const regionCopy = getRegion(tenant?.region).copy

    // Load active services
    const { data: services } = await supabase
      .from('services')
      .select('id, name')
      .eq('tenant_id', tenantId)
      .eq('active', true)
      .order('name')
    const activeServices = (services || []) as Array<{ id: string; name: string }>
    // T-221: the service a request names counts only when it is one of this business's active services
    const selectedService = activeService(activeServices, body.serviceId)

    // Load widget fields (global + service-specific)
    const { data: widgetConfigs } = await supabase
      .from('widget_configs')
      .select('service_id, config_json')
      .eq('tenant_id', tenantId)

    type ConfigJson = { fields?: ChatField[] }

    const allFields: ChatField[] = []
    for (const cfg of widgetConfigs || []) {
      const configJson = cfg.config_json as ConfigJson | null
      if (!configJson?.fields) continue

      if (cfg.service_id === null) {
        // Global config — include fields that are truly global (no serviceId)
        // or scoped to the selected service via field.serviceId property
        for (const field of configJson.fields) {
          if (!field.serviceId || field.serviceId === selectedService?.id) {
            allFields.push(field)
          }
        }
      } else if (selectedService && cfg.service_id === selectedService.id) {
        // Service-specific config matching the selected service — include all fields
        for (const field of configJson.fields) {
          if (!allFields.some(f => f.fieldId === field.fieldId)) {
            allFields.push(field)
          }
        }
      }
      // Skip service-specific configs for OTHER services entirely
    }

    const geminiKey = process.env.GEMINI_API_KEY
    if (!geminiKey) {
      return NextResponse.json(
        { error: { code: 'AI_UNAVAILABLE', message: 'AI service not configured' } },
        { status: 503 }
      )
    }

    const business: ChatBusiness = {
      name: tenant?.name || '',
      services: activeServices,
      selected: selectedService,
      fields: allFields,
      contactRule,
      postalCodeNoun: regionCopy.postalCodeNoun,
    }
    const requiredFieldIds = allFields.filter(f => f.required).map(f => f.fieldId)
    // T-221: what the page says was collected, held to this business's configuration and cut to length
    const state = cleanState({ extractedFields: body.extractedFields, fieldAnswers: body.fieldAnswers }, business)
    const prevFieldAnswers = state.answers

    // The conversation so far, held to a number of turns and a length
    const geminiMessages: Array<{ role: string; parts: Array<{ text: string }> }> = cleanHistory(body.conversationHistory).map((turn) => ({ role: turn.role, parts: [{ text: turn.text }] }))

    // The customer's turn: what has been collected (fenced data), then their own words
    const collected = stateBlock(state, business, isStart)
    geminiMessages.push({
      role: 'user',
      parts: [...(collected ? [{ text: collected }] : []), { text: isStart ? 'Hi, I would like to get a quote.' : message }],
    })

    // Response schema for structured output
    const responseSchema = {
      type: 'OBJECT',
      properties: {
        reply: { type: 'STRING', description: 'Your conversational response to the customer' },
        extractedFields: {
          type: 'OBJECT',
          properties: {
            customerName: { type: 'STRING', nullable: true },
            customerEmail: { type: 'STRING', nullable: true },
            customerPhone: { type: 'STRING', nullable: true },
            serviceId: { type: 'STRING', nullable: true },
            address: { type: 'STRING', nullable: true },
            postcodeOrZip: { type: 'STRING', nullable: true },
          },
          description: 'Fields extracted from this message. Only include fields the customer explicitly provided.',
        },
        fieldAnswers: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              fieldId: { type: 'STRING' },
              value: { type: 'STRING' },
            },
            required: ['fieldId', 'value'],
          },
          description: 'Service-specific field values extracted from conversation',
        },
        isComplete: {
          type: 'BOOLEAN',
          description: 'True only when ALL required information has been collected: the service, the customer name and the required contact details at minimum.',
        },
      },
      required: ['reply', 'extractedFields', 'isComplete'],
    }

    // T-221: the key travels in a header, never in the address (an address ends up in logs)
    const geminiResponse = await fetch(chatStandIn() ?? geminiUrlFor('chat_widget'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        // fixed words and the business's own configuration: nothing of the request is in it
        systemInstruction: { parts: [{ text: chatSystemPrompt(business) }] },
        contents: geminiMessages,
        generationConfig: {
          maxOutputTokens: 2000,
          temperature: 0.7,
          response_mime_type: 'application/json',
          response_schema: responseSchema,
          ...geminiThinkingConfig('chat_widget'),
        },
      }),
    })

    if (!geminiResponse.ok) {
      // by its status only: the provider's own words can repeat what was sent
      console.error('[Chat] The model answered', geminiResponse.status)

      if (geminiResponse.status === 429) {
        return NextResponse.json(
          { error: { code: 'RATE_LIMITED', message: 'Please try again in a moment' } },
          { status: 429 }
        )
      }

      return NextResponse.json(
        { error: { code: 'AI_ERROR', message: 'Failed to generate response' } },
        { status: 500 }
      )
    }

    const geminiData = await geminiResponse.json()
    const rawText = geminiData.candidates?.[0]?.content?.parts?.[0]?.text || ''

    let parsed: {
      reply: string
      extractedFields: ExtractedFields
      fieldAnswers?: Array<{ fieldId: string; value: string }>
      isComplete: boolean
    }

    try {
      parsed = JSON.parse(rawText)
    } catch {
      // Fallback: treat raw text as reply. T-221: only its length is logged: the text holds what the customer typed.
      console.error(`[Chat] The model's answer was not JSON (${rawText.length} characters)`)
      return NextResponse.json({
        reply: rawText || "I'm sorry, I had trouble understanding. Could you try again?",
        extractedFields: {},
        isComplete: false,
      })
    }

    // T-221: the model's own answers are held to the same rules as the page's: this service's questions only, cut to length
    const modelAnswers = cleanModelAnswers(parsed.fieldAnswers, business)

    // Build response
    const result: ChatAPIResponse = {
      reply: parsed.reply,
      extractedFields: parsed.extractedFields || {},
      isComplete: parsed.isComplete,
    }

    // Include fieldAnswers in response so client can accumulate them
    if (modelAnswers.length > 0) {
      result.fieldAnswers = modelAnswers
    }

    // If complete, assemble formData for submission
    if (parsed.isComplete) {
      const completedFields = parsed.extractedFields || {}
      // T-221: the service a request ends on is one of this business's active services, or the request is not complete
      const resolvedServiceId = (activeService(activeServices, completedFields.serviceId) ?? selectedService)?.id

      // The model may fill an optional field with filler ("not provided"); drop it
      const chatContact = usableContact(
        { name: completedFields.customerName as string, email: completedFields.customerEmail as string, phone: completedFields.customerPhone as string },
        contactRule
      )
      const contactOk = checkContact(chatContact, contactRule).ok
      if (resolvedServiceId && contactOk) {
        // Merge accumulated fieldAnswers from previous turns with new ones
        const answerMap = new Map<string, string>()
        // Previous accumulated answers
        for (const fa of prevFieldAnswers) {
          answerMap.set(fa.fieldId, fa.value)
        }
        // New answers from this turn (override if same fieldId)
        for (const fa of modelAnswers) {
          answerMap.set(fa.fieldId, fa.value)
        }

        const answers: Array<{ fieldId: string; value: string | number | boolean | string[] }> = []
        for (const [fieldId, value] of answerMap) {
          answers.push({ fieldId, value })
        }

        // Verify all required fields are present
        const hasAllRequired = requiredFieldIds.every(fid => answerMap.has(fid))
        // T-151: a service with no questions of its own needs a description
        const missingDescription = allFields.length === 0 && !(answerMap.get(DESCRIPTION_FIELD) || '').trim()
        if ((!hasAllRequired && requiredFieldIds.length > 0) || missingDescription) {
          // Missing required service fields — not actually complete
          result.isComplete = false
        } else {
          result.formData = {
            serviceId: resolvedServiceId,
            customer: {
              name: chatContact.name,
              email: chatContact.email || undefined,
              phone: chatContact.phone || undefined,
            },
            job: {
              address: completedFields.address as string | undefined,
              postcodeOrZip: completedFields.postcodeOrZip as string | undefined,
              answers,
            },
            assetIds: [],
          }
        }
      } else {
        // Missing required fields — not actually complete
        result.isComplete = false
      }
    }

    return NextResponse.json(result)
  } catch (error) {
    // by its name only: an error here can carry the request
    console.error('[Chat] Error:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
