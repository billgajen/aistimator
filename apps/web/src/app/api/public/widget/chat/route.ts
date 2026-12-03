import { checkContact, contactRequirementOf, usableContact } from '@/lib/contact-rules'
import { regionFor } from '@qolumns/shared/src/countries'
import { createAdminClient } from '@/lib/supabase/server'
import { busyAsResponse, busyEarnsSecondTry, failureName } from '@/lib/ai/ask'
import { geminiThinkingConfig, geminiUrlFor } from '@/lib/ai/models'
import { reportNoAnswer } from '@/lib/ai/no-answer'
import { checkPublicRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { DESCRIPTION_FIELD, activeService, chatContents, chatModelRequest, chatStandIn, cleanMessage, cleanModelAnswers, cleanState, firstAnswer, isFirstMessage, mergeExtracted, readChatAnswer, type ChatBusiness, type ChatField } from '@/lib/widget-chat'
import { HUMAN_CHECK_FAILED_MESSAGE, verifyTurnstileToken } from '@/lib/turnstile'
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
 *
 * T-224 (B6), for speed and cost, with the same instruction and the same answers:
 *   - the business, its services and its questions are read together (they were read one after
 *     another), and the human check runs beside them;
 *   - the customer's FIRST message carries the page's human-check token. As on every request form
 *     it stops a request only when Cloudflare itself says the token is bad: no token, no keys or
 *     no answer from Cloudflare lets the message through (lib/turnstile.ts, AD-060);
 *   - the model is sent the last 12 turns as turns; the customer's own words from older turns
 *     still go to it, as data, and what was collected is never dropped (lib/widget-chat.ts).
 *
 * T-225 (D2): a busy or broken answer from the model's service (408, 429, 5xx) used to be handed
 * straight to the customer as "try again". It now earns the one second request `firstAnswer`
 * already had for a slow or failed one, inside the same 30 seconds; a first reply that comes is not
 * touched and not slower. When there is still no answer the customer is told what they were always
 * told, and the failure is logged by its name and the owner is alerted (lib/ai/no-answer.ts).
 */


interface ChatRequestBody {
  tenantKey: string
  serviceId?: string
  message: string
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>
  extractedFields?: Record<string, string | number | boolean | null>
  fieldAnswers?: Array<{ fieldId: string; value: string }>
  /** T-224: the page's human-check token, sent with the first message of a conversation */
  turnstileToken?: string
}

interface ExtractedFields {
  [key: string]: string | number | boolean
}

// T-224: longer than the model is ever given (30 s, lib/widget-chat.ts CHAT_TIMING), so an answer that never comes
// ends as this route's own error and not the host's
export const maxDuration = 45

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
    const ip = getClientIp(request)
    const rate = await checkPublicRateLimit('chat', {
      ip,
      tenantKey: body.tenantKey,
    })
    if (!rate.allowed) {
      return rateLimitedResponse(rate)
    }

    // T-224: the human check, before the first message is answered. It runs beside the reads below and is
    // waited for before the model is asked. A later message is checked only when the page sends a token with
    // it (it does until one message has been answered, so trying again after a refusal is checked afresh).
    const token = typeof body.turnstileToken === 'string' && body.turnstileToken ? body.turnstileToken : undefined
    const humanCheck = isFirstMessage(body.conversationHistory) || token ? verifyTurnstileToken(token, ip) : null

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

    // T-224: the business, its active services and its questions, read together (they were three reads in a row)
    const [{ data: tenant }, { data: services }, { data: widgetConfigs }] = await Promise.all([
      supabase.from('tenants').select('name, region, country, contact_requirement').eq('id', tenantId).single(),
      supabase.from('services').select('id, name').eq('tenant_id', tenantId).eq('active', true).order('name'),
      supabase.from('widget_configs').select('service_id, config_json').eq('tenant_id', tenantId),
    ])
    // T-151: which contact details this business requires, and the region's wording
    const contactRule = contactRequirementOf(tenant?.contact_requirement)
    const regionCopy = regionFor(tenant?.region, tenant?.country).copy

    // The active services
    const activeServices = (services || []) as Array<{ id: string; name: string }>
    // T-221: the service a request names counts only when it is one of this business's active services
    const selectedService = activeService(activeServices, body.serviceId)

    // The widget fields (global + service-specific)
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

    // The conversation so far, held to a number of turns and a length, then the customer's turn: what has
    // been collected (fenced data), their own older words (fenced data), then their own words (lib/widget-chat.ts)
    const geminiMessages = chatContents({ history: body.conversationHistory, state, business, message, isStart })

    // T-224: only Cloudflare's own clear "no" stops a first message; everything else has let it through
    if (humanCheck && !(await humanCheck).ok) {
      return NextResponse.json({ error: { code: 'VERIFICATION_FAILED', message: HUMAN_CHECK_FAILED_MESSAGE } }, { status: 403 })
    }

    // T-221: the key travels in a header, never in the address (an address ends up in logs)
    // the instruction (fixed words and the business's own configuration), the turns, and what the answer must hold
    const modelRequest = JSON.stringify(chatModelRequest(business, geminiMessages, geminiThinkingConfig('chat_widget')))
    // T-224: when the first request has not answered after a few seconds the same request is sent once more beside
    // it, and the first answer is used (lib/widget-chat.ts `firstAnswer`, CHAT_TIMING). The model's whole time is
    // 30 seconds, as before; running out of it ends below as it always did.
    // T-225: a busy or broken answer is a failed try (it earns that second request, once); when both ended so,
    // the status comes back here and is handled below as an error status always was
    const secondTryIfBusy = busyEarnsSecondTry()
    const geminiResponse = await firstAnswer((signal) =>
      fetch(chatStandIn() ?? geminiUrlFor('chat_widget'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
        signal,
        body: modelRequest,
      }).then((response) => secondTryIfBusy(response, signal))
    )
      .catch(busyAsResponse)
      .catch((error: unknown) => {
        // out of time, or no network, twice: said by its name, the owner is alerted, and it ends below as it always did
        reportNoAnswer({ area: 'Chat', task: 'chat_widget', why: failureName(error), then: 'the customer was shown an error and can send the message again' })
        throw error
      })

    if (!geminiResponse.ok) {
      // by its status only: the provider's own words can repeat what was sent
      reportNoAnswer({ area: 'Chat', task: 'chat_widget', why: `ModelStatus${geminiResponse.status}`, then: 'the customer was asked to try again' })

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

    // T-224: the answer is held to its shape here (the provider no longer holds it to a schema: lib/widget-chat.ts).
    // T-221: when it is not an answer, only its length is logged: the text holds what the customer typed.
    const parsed = readChatAnswer(rawText)
    if (!parsed) {
      console.error(`[Chat] The model's answer was not a reply (${rawText.length} characters)`)
      return NextResponse.json({
        reply: "I'm sorry, I had trouble understanding. Could you try again?",
        // nothing the customer gave before is lost by it
        extractedFields: state.extracted,
        isComplete: false,
      })
    }

    // T-221: the model's own answers are held to the same rules as the page's: this service's questions only, cut to length
    const modelAnswers = cleanModelAnswers(parsed.fieldAnswers, business)

    // T-224: what the page is told was collected is what it sent (held to the configuration) with this turn's on
    // top: a field the model did not repeat is never dropped
    const extracted = mergeExtracted(state.extracted, parsed.extractedFields)

    // Build response
    const result: ChatAPIResponse = {
      reply: parsed.reply,
      extractedFields: extracted,
      isComplete: parsed.isComplete,
    }

    // Include fieldAnswers in response so client can accumulate them
    if (modelAnswers.length > 0) {
      result.fieldAnswers = modelAnswers
    }

    // If complete, assemble formData for submission
    if (parsed.isComplete) {
      const completedFields = extracted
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
