/**
 * T-214: opening a call. ONE way, for all three kinds of call (a customer's, the owner's own test,
 * the platform's test page): her instructions are built from the business's configuration, each
 * service's typical price is worked out by the pricing engine, and the call is opened on the
 * deployment's engine with the model, the instructions, the voice and the tools FIXED BY THE
 * SERVER. The page gets what it needs to connect and a signed session that pins the business; it
 * never gets an API key, and nothing it sends can change her instructions, tools, voice or business.
 *
 * Server only. The caller of this has already decided that the call may start (who is asking, the
 * bot check, blocks and limits, minutes).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { comparisonReasoning, getLiveMinutePrice, getLivePrice, getModelPrice, resolveComparisonModel, resolveModelRoute } from '@qolumns/shared'
import { previewPriceNow } from '@/lib/pricing-preview'
import { assistantAiKey } from './ai-endpoint'
import type { VoiceBusiness } from './business'
import { CALL_LIMIT_SECONDS, SESSION_LIFE_SECONDS, WRAP_UP_SECONDS, callNotice, type Engine } from './config'
import type { GuardStatus } from './guard'
import { VOICE_GUARD } from './guard-config'
import { areaRule, buildBackendInstruction, buildInstruction, buildVoiceInstruction, type CallSetup } from './instructions'
export type { PhoneSetup } from './instructions'
import { LIVE_TUNING, mintLiveToken, slidingWindow } from './live-token'
import { createLiveSession } from './openai-live'
import { newTicket, signTicket } from './referee-ticket'
import { NO_NOTES, signSession, type CallContact, type SessionKind } from './session'
import { functionTools, toolDeclarations, toolsFor } from './tools'
import { keepOnService, typicalPricesFor } from './typical-store'

export interface OpenCall {
  kind: SessionKind
  business: VoiceBusiness
  engine: Engine
  voice: string
  contact: CallContact
  /** The signed-in user (an admin test, the owner's own); empty for a customer */
  userId: string
  visitor: { deviceId: string | null; ipHash: string | null }
  callId: string
  secret: string
  /** What the business's configuration does not say: its switches, the caller's estimate, the test page's own choices */
  setup: Omit<CallSetup, 'hasEmail' | 'hasPhone' | 'typical' | 'noTypical'>
  quoteId?: string | null
  quoteToken?: string | null
  /** The WebRTC engine's offer */
  sdp?: string
  guard: GuardStatus
  humanCheck: string
  now?: Date
  /** T-219: a shorter call than the usual one (the website's demo): its seconds, when she is told time is short, and what she is told then */
  shorter?: { callSeconds: number; wrapUpSeconds: number; wrapUpNote: string }
  /**
   * T-224 (B1): where a typical price that had to be worked out as this call started is kept, so the
   * next call does not work it out again. Absent (the platform's test page): nothing is kept.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
  db?: SupabaseClient<any, any, any>
}

export type OpenCallResult = { ok: true; payload: Record<string, unknown>; model: string } | { ok: false; status: number; code: string; message: string }

export const CALL_LIMITS = {
  callSeconds: CALL_LIMIT_SECONDS,
  wrapUpSeconds: WRAP_UP_SECONDS,
  silenceAskSeconds: VOICE_GUARD.silenceAskSeconds,
  silenceEndSeconds: VOICE_GUARD.silenceEndSeconds,
  closingStartSeconds: VOICE_GUARD.closingStartSeconds,
  closingLineSeconds: VOICE_GUARD.closingLineSeconds,
  emergencyLineSeconds: VOICE_GUARD.emergencyLineSeconds,
  refereeTimeoutMs: VOICE_GUARD.refereeTimeoutMs,
  refereeQuietMs: VOICE_GUARD.refereeQuietMs,
  refereeEveryMs: VOICE_GUARD.refereeEveryMs,
  refereeContextTurns: VOICE_GUARD.refereeContextTurns,
}

export async function openCall(input: OpenCall): Promise<OpenCallResult> {
  const { business, engine, voice, contact, kind } = input
  const now = input.now ?? new Date()
  const nowSeconds = Math.floor(now.getTime() / 1000)
  const notSetUp = { ok: false as const, status: 503, code: 'NOT_CONFIGURED', message: 'Calls are not set up on this server.' }

  // Each service's typical price, from the pricing engine, before the call: she then needs no tool for it.
  // (None are worked out when the business gives no prices on a call.)
  // T-224 (B1): the one kept on the service is used when everything it was worked out from is as it was; only
  // a service with none, or with one from something since changed, is worked out now (as before), and then kept.
  const typical = input.setup.prices === 'off' ? { given: [], missing: [] } : await typicalPricesFor(business, { price: previewPriceNow }, { ...(input.db && { keep: keepOnService(input.db, business.id) }) })
  const setup: CallSetup = { ...input.setup, hasEmail: !!contact.email, hasPhone: !!contact.phone, typical: typical.given, noTypical: typical.missing }
  const instruction = engine === 'gemini' ? buildInstruction(business, setup) : buildVoiceInstruction(business, setup)
  // T-216: look_up is one of her tools only on a real call of a business that has given her something to read
  // T-221: find_visit and change_visit are among her tools only on a call from the customer's own estimate page
  // T-224 (B2): and on the product's own engine a tool the business has switched off (full estimates, booking) is
  // not among them either. The comparison engine keeps those two: its backend's instructions name them on every
  // call, and a tool she is told of must be one she has.
  const tools = toolsFor(setup)

  let connect: Record<string, unknown>
  let model: string
  if (engine === 'gemini') {
    const route = resolveModelRoute('voice_call', process.env)
    const apiKey = assistantAiKey()
    if (!apiKey || route.provider !== 'gemini') return notSetUp
    model = route.model
    const live = { model, voice, instruction, tools: toolDeclarations(tools), language: business.speechLanguage }
    // a shorter call has a shorter token: the engine itself stops soon after the page's own limit
    const minted = await mintLiveToken(apiKey, live, { now, ...(input.shorter && { lifeSeconds: input.shorter.callSeconds + 45 }) })
    if (!minted.ok) {
      console.error(`[Assistant] The Live API did not give a token (status ${minted.status})`)
      return { ok: false, status: 502, code: 'NO_TOKEN', message: 'The call could not be started. Try again in a moment.' }
    }
    connect = { token: minted.token, prices: getLivePrice(model), tuning: { endOfSpeechMs: LIVE_TUNING.silenceDurationMs, memory: slidingWindow(live) } }
  } else {
    const apiKey = process.env.OPENAI_API_KEY
    model = resolveComparisonModel('voice_call_openai', process.env).model
    const backendModel = resolveComparisonModel('voice_call_openai_backend', process.env).model
    if (!apiKey || !input.sdp) return notSetUp
    const backendReasoning = comparisonReasoning('voice_call_openai_backend', process.env)
    const made = await createLiveSession(apiKey, { model, backendModel, backendReasoning, voice, voiceInstruction: instruction, backendInstruction: buildBackendInstruction(business, setup), tools: functionTools({ lookUp: tools.lookUp, visits: tools.visits }), sdp: input.sdp })
    if (!made.ok) {
      console.error(`[Assistant] OpenAI did not open a session (status ${made.status})`)
      return { ok: false, status: 502, code: 'NO_SESSION', message: 'The call could not be started. Try again in a moment.' }
    }
    connect = { sdp: made.sdp, backendModel, backendReasoning, minutePrice: getLiveMinutePrice(model), backendPrice: getModelPrice(backendModel) }
  }

  const session = signSession(
    {
      v: 2,
      callId: input.callId,
      tenantId: business.id,
      adminId: input.userId,
      kind,
      quoteId: input.quoteId ?? null,
      ...(input.quoteToken && { quoteToken: input.quoteToken }),
      engine,
      voice,
      contact,
      deviceId: input.visitor.deviceId,
      ipHash: input.visitor.ipHash,
      notes: NO_NOTES,
      // …and a shorter session: her tools stop answering soon after it too
      exp: nowSeconds + (input.shorter ? input.shorter.callSeconds + 45 : SESSION_LIFE_SECONDS),
    },
    input.secret
  )
  // The referee's own signed record of the call: what it is told of the business, and its counts
  const referee = signTicket(newTicket({ callId: input.callId, tenantId: business.id, adminId: input.userId, deviceId: input.visitor.deviceId, ipHash: input.visitor.ipHash, brief: { business: business.name, services: business.services.map((s) => s.name) }, exp: nowSeconds + SESSION_LIFE_SECONDS }), input.secret)
  const test = kind === 'admin_test'
  return {
    ok: true,
    model,
    payload: {
      engine,
      ...connect,
      session,
      referee,
      // The typical prices she was given, for the test page's price check. A customer's page is not sent them.
      typical: test ? typical.given : [],
      model,
      voice,
      contact,
      notice: callNotice(business.name),
      limits: input.shorter ? { ...CALL_LIMITS, ...input.shorter } : CALL_LIMITS,
      guard: input.guard,
      humanCheck: input.humanCheck,
      area: areaRule(business, input.setup.basedIn).kind,
      // T-226: the emergency number of the business's country: the page ends the call once she has told the caller to call it
      business: { id: business.id, name: business.name, currency: business.currency, locale: business.locale, timeZone: business.timeZone, services: business.services.map((s) => ({ id: s.id, name: s.name })), emergency: { number: business.emergencyNumber, ...(business.emergencyAmbulance && { ambulance: business.emergencyAmbulance }) } },
      // Shown on the test page so a report can quote what she was told; never sent to a customer's page
      instruction: test ? instruction : '',
    },
  }
}
