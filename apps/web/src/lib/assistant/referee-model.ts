/**
 * T-212: asking the referee's model. Server only.
 *
 * The model is the registry's `call_referee` (a small, fast one). It is given the prompt and
 * answers one word. It is given no tools. Never throws, and never waits longer than the referee
 * is allowed: any failure is "no label", and a call with no label carries on untouched.
 * Nothing of the caller's words is logged.
 */
import { getModelPrice } from '@qolumns/shared'
import { geminiModelFor, geminiThinkingConfig } from '@/lib/ai/models'
import { assistantAiKey, helperModelUrl } from './ai-endpoint'
import { VOICE_GUARD, type RefereeLabel } from './guard-config'
import { readRefereeAnswer } from './referee'

export interface RefereeAnswer {
  label: RefereeLabel | null
  /** How long the model took, in milliseconds */
  ms: number
  tokensIn: number
  tokensOut: number
  /** What that one label cost, at the registry's prices; null when the registry has none for the model */
  usd: number | null
}

export async function askReferee(prompt: string, apiKey: string | undefined = assistantAiKey(), { fetchImpl = fetch, timeoutMs = VOICE_GUARD.refereeTimeoutMs }: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<RefereeAnswer> {
  const began = Date.now()
  const none = (): RefereeAnswer => ({ label: null, ms: Date.now() - began, tokensIn: 0, tokensOut: 0, usd: null })
  if (!apiKey) return none()
  try {
    // T-221: the key travels in a header, never in the address
    const response = await fetchImpl(helperModelUrl('call_referee'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 200, ...geminiThinkingConfig('call_referee') } }),
    })
    if (!response.ok) return none()
    const json = (await response.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } }
    const tokensIn = json.usageMetadata?.promptTokenCount ?? 0
    const tokensOut = (json.usageMetadata?.candidatesTokenCount ?? 0) + (json.usageMetadata?.thoughtsTokenCount ?? 0)
    const price = getModelPrice(geminiModelFor('call_referee'))
    return { label: readRefereeAnswer(json.candidates?.[0]?.content?.parts?.[0]?.text), ms: Date.now() - began, tokensIn, tokensOut, usd: price ? (tokensIn * price.inputPerMTok + tokensOut * price.outputPerMTok) / 1_000_000 : null }
  } catch {
    return none()
  }
}
