/**
 * T-216: the two knowledge models, asked. Server only.
 *
 * `knowledge_learn` draws facts from one source's text (and reads a scanned document);
 * `knowledge_lookup` answers one caller's question from a business's stored text. Each is a
 * registry model (never a name typed here), asked with text and answering with text: neither has
 * a tool, and neither can do anything but answer. What they answer is read by
 * knowledge-prompts.ts, which holds it to the rules whatever was written.
 *
 * Nothing of a business's text, a question or an answer is logged: only that a request failed.
 */
import { getModelPrice, type AiTask } from '@qolumns/shared'
import { geminiModelFor, geminiThinkingConfig } from '@/lib/ai/models'
import { assistantAiKey, helperModelUrl } from './ai-endpoint'
import { SCAN_PROMPT, factsPrompt, lookupPrompt, readFacts, readLookup, type DrawnFact, type LookupAnswer } from './knowledge-prompts'
import type { Corpus } from './knowledge-rules'

type KnowledgeTask = Extract<AiTask, 'knowledge_learn' | 'knowledge_lookup'>
type Part = { text: string } | { inlineData: { mimeType: string; data: string } }

export interface ModelUse {
  ms: number
  /** Tokens in (all of them), how many of those the provider served from its cache, and tokens out (thinking included) */
  tokensIn: number
  cachedIn: number
  tokensOut: number
  /** What it cost us at the registry's prices; null when the model has no price there */
  usd: number | null
}

export const FACTS_TIMEOUT_MS = 40_000
export const LOOKUP_TIMEOUT_MS = 8_000
export const SCAN_TIMEOUT_MS = 45_000

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0)

/** What a request cost, from what the provider says it used. A cached token is charged at the cached price when the registry has one. Pure. */
export function usageOf(task: KnowledgeTask, usage: unknown, ms: number): ModelUse {
  const u = (usage ?? {}) as { promptTokenCount?: unknown; cachedContentTokenCount?: unknown; candidatesTokenCount?: unknown; thoughtsTokenCount?: unknown }
  const tokensIn = count(u.promptTokenCount)
  const cachedIn = Math.min(tokensIn, count(u.cachedContentTokenCount))
  const tokensOut = count(u.candidatesTokenCount) + count(u.thoughtsTokenCount)
  const price = getModelPrice(geminiModelFor(task))
  const usd = price ? ((tokensIn - cachedIn) * price.inputPerMTok + cachedIn * (price.cachedInputPerMTok ?? price.inputPerMTok) + tokensOut * price.outputPerMTok) / 1_000_000 : null
  return { ms, tokensIn, cachedIn, tokensOut, usd }
}

interface Asked {
  ok: boolean
  text: string
  use: ModelUse
}

async function ask(task: KnowledgeTask, request: { system?: string; parts: Part[]; maxOutputTokens: number; json: boolean; timeoutMs: number }, deps: { apiKey?: string; fetchImpl?: typeof fetch } = {}): Promise<Asked> {
  const started = Date.now()
  const none = (): Asked => ({ ok: false, text: '', use: usageOf(task, null, Date.now() - started) })
  const apiKey = deps.apiKey ?? assistantAiKey()
  if (!apiKey) return none()
  try {
    // T-221: the key travels in a header, never in the address (an address ends up in logs)
    const response = await (deps.fetchImpl ?? fetch)(helperModelUrl(task), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(request.timeoutMs),
      body: JSON.stringify({
        ...(request.system && { systemInstruction: { parts: [{ text: request.system }] } }),
        contents: [{ role: 'user', parts: request.parts }],
        generationConfig: { maxOutputTokens: request.maxOutputTokens, ...(request.json && { responseMimeType: 'application/json' }), ...geminiThinkingConfig(task) },
      }),
    })
    if (!response.ok) {
      console.error(`[Assistant] the ${task} model answered ${response.status}`)
      return none()
    }
    const json = (await response.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>; usageMetadata?: unknown }
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
    return { ok: true, text, use: usageOf(task, json.usageMetadata, Date.now() - started) }
  } catch (error) {
    console.error(`[Assistant] the ${task} model could not be asked:`, error instanceof Error ? error.name : 'unknown error')
    return none()
  }
}

type Deps = { apiKey?: string; fetchImpl?: typeof fetch }

/** The facts in one source's text. `ok` false: the model could not be asked (the source keeps its text and can be tried again). */
export async function drawFacts(input: { business: string; what: string; sections: Corpus['sections'] }, deps: Deps = {}): Promise<{ ok: boolean; facts: DrawnFact[]; use: ModelUse }> {
  if (input.sections.length === 0) return { ok: true, facts: [], use: usageOf('knowledge_learn', null, 0) }
  const asked = await ask('knowledge_learn', { parts: [{ text: factsPrompt(input) }], maxOutputTokens: 6000, json: true, timeoutMs: FACTS_TIMEOUT_MS }, deps)
  return { ok: asked.ok, facts: asked.ok ? readFacts(asked.text, input.sections) : [], use: asked.use }
}

/**
 * One look-up on a call. T-221: the system part is the fixed rules only; the business's stored
 * text is fenced data in the user message, first and the same for every question of a business,
 * and the question is last. A model that cannot be asked, or is slow, is "not found": she then
 * says the team will confirm, as she always has.
 */
export async function lookUp(corpus: Corpus, question: string, deps: Deps = {}): Promise<{ answer: LookupAnswer; use: ModelUse; asked: boolean }> {
  if (corpus.sections.length === 0) return { answer: { found: false, why: 'not_found', about: 'other' }, use: usageOf('knowledge_lookup', null, 0), asked: false }
  const prompt = lookupPrompt(corpus, question)
  const asked = await ask('knowledge_lookup', { system: prompt.rules, parts: [{ text: prompt.stored }, { text: prompt.ask }], maxOutputTokens: 600, json: true, timeoutMs: LOOKUP_TIMEOUT_MS }, deps)
  return { answer: asked.ok ? readLookup(asked.text, corpus) : { found: false, why: 'not_found', about: 'other' }, use: asked.use, asked: asked.ok }
}

/** A document with no text of its own (a scan), read by the model. Null: nothing readable, or it could not be asked in time. */
export async function readScan(file: { bytes: Uint8Array; contentType: string }, deps: Deps = {}): Promise<string | null> {
  const asked = await ask('knowledge_learn', { parts: [{ inlineData: { mimeType: file.contentType, data: Buffer.from(file.bytes).toString('base64') } }, { text: SCAN_PROMPT }], maxOutputTokens: 8000, json: false, timeoutMs: SCAN_TIMEOUT_MS }, deps)
  const text = asked.text.trim()
  return asked.ok && text && text !== 'NONE' ? text : null
}
