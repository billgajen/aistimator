/**
 * T-212: asking the referee's model. Server only.
 *
 * The model is the registry's `call_referee` (a small, fast one). It is given the prompt and
 * answers one word. It is given no tools. Never throws, and never waits longer than the referee
 * is allowed: any failure is "no label", and a call with no label carries on untouched.
 * Nothing of the caller's words is logged.
 *
 * T-225 (A3): a failure is logged (the status or the error's name). There is no second request:
 * the referee has two seconds on a live call, and a retry would not fit in them.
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
    if (!response.ok) {
      // T-225 (A3): the call carries on untouched, as before (a protection that fails open), but no longer without a word
      console.error('[Assistant] the referee gave no label:', response.status)
      return none()
    }
    const json = (await response.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } }
    const tokensIn = json.usageMetadata?.promptTokenCount ?? 0
    const tokensOut = (json.usageMetadata?.candidatesTokenCount ?? 0) + (json.usageMetadata?.thoughtsTokenCount ?? 0)
    const price = getModelPrice(geminiModelFor('call_referee'))
    return { label: readRefereeAnswer(json.candidates?.[0]?.content?.parts?.[0]?.text), ms: Date.now() - began, tokensIn, tokensOut, usd: price ? (tokensIn * price.inputPerMTok + tokensOut * price.outputPerMTok) / 1_000_000 : null }
  } catch (error) {
    // the error's name only (TimeoutError is the referee's own limit): nothing of the caller's words
    console.error('[Assistant] the referee gave no label:', error instanceof Error ? error.name : 'unknown error')
    return none()
  }
}
