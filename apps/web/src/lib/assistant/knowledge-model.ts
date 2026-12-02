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
 *
 * T-225 (A3, D2): each is asked at most twice inside its own, unchanged limit, and a final failure
 * is logged and the owner alerted (see `ask`).
 */
import { getModelPrice, type AiTask } from '@qolumns/shared'
import { LABEL_SECOND_ASK_MS, askTwice, generateOnce } from '@/lib/ai/ask'
import { geminiModelFor, geminiThinkingConfig } from '@/lib/ai/models'
import { reportNoAnswer } from '@/lib/ai/no-answer'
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
/**
 * T-225: a caller is waiting. With no answer after this long the same question is asked once more
 * beside the first and the first answer wins; never past the 8 seconds above, which are unchanged.
 */
export const LOOKUP_SECOND_ASK_MS = LABEL_SECOND_ASK_MS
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

/**
 * One question to a knowledge model. T-225 (A3, D2): asked at most twice inside the same limit as
 * before (lib/ai/ask.ts): once more at once when the request fails (the network, or the provider
 * busy or broken), once more beside the first when it has not answered after `secondAskAfterMs`.
 * The request itself is unchanged (the key in a header, T-221: an address ends up in logs). With
 * still no answer the caller is told so (`ok: false`), as before, and it is logged and the owner
 * alerted. The use counted is the request whose answer was taken.
 */
async function ask(task: KnowledgeTask, request: { system?: string; parts: Part[]; maxOutputTokens: number; json: boolean; timeoutMs: number; secondAskAfterMs: number; then: string }, deps: { apiKey?: string; fetchImpl?: typeof fetch } = {}): Promise<Asked> {
  const started = Date.now()
  const none = (): Asked => ({ ok: false, text: '', use: usageOf(task, null, Date.now() - started) })
  const apiKey = deps.apiKey ?? assistantAiKey()
  if (!apiKey) return none()
  const body = JSON.stringify({
    ...(request.system && { systemInstruction: { parts: [{ text: request.system }] } }),
    contents: [{ role: 'user', parts: request.parts }],
    generationConfig: { maxOutputTokens: request.maxOutputTokens, ...(request.json && { responseMimeType: 'application/json' }), ...geminiThinkingConfig(task) },
  })
  const asked = await askTwice((signal) => generateOnce(helperModelUrl(task), apiKey, body, signal, deps.fetchImpl ?? fetch), { totalMs: request.timeoutMs, secondAskAfterMs: request.secondAskAfterMs })
  if (asked.answered) return { ok: true, text: asked.value.text, use: usageOf(task, asked.value.usage, Date.now() - started) }
  // the task and the failure's name: nothing of a business's text, a question or an answer
  reportNoAnswer({ area: 'Assistant', task, why: asked.why, then: request.then })
  return none()
}

type Deps = { apiKey?: string; fetchImpl?: typeof fetch }

/** The facts in one source's text. `ok` false: the model could not be asked (the source keeps its text and can be tried again). */
export async function drawFacts(input: { business: string; what: string; sections: Corpus['sections'] }, deps: Deps = {}): Promise<{ ok: boolean; facts: DrawnFact[]; use: ModelUse }> {
  if (input.sections.length === 0) return { ok: true, facts: [], use: usageOf('knowledge_learn', null, 0) }
  const asked = await ask('knowledge_learn', { parts: [{ text: factsPrompt(input) }], maxOutputTokens: 6000, json: true, timeoutMs: FACTS_TIMEOUT_MS, secondAskAfterMs: FACTS_TIMEOUT_MS / 2, then: 'no facts were drawn from the source; it keeps its text and can be tried again' }, deps)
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
  const asked = await ask('knowledge_lookup', { system: prompt.rules, parts: [{ text: prompt.stored }, { text: prompt.ask }], maxOutputTokens: 600, json: true, timeoutMs: LOOKUP_TIMEOUT_MS, secondAskAfterMs: LOOKUP_SECOND_ASK_MS, then: 'the caller was told the team will confirm' }, deps)
  return { answer: asked.ok ? readLookup(asked.text, corpus) : { found: false, why: 'not_found', about: 'other' }, use: asked.use, asked: asked.ok }
}

/** A document with no text of its own (a scan), read by the model. Null: nothing readable, or it could not be asked in time. */
export async function readScan(file: { bytes: Uint8Array; contentType: string }, deps: Deps = {}): Promise<string | null> {
  const asked = await ask('knowledge_learn', { parts: [{ inlineData: { mimeType: file.contentType, data: Buffer.from(file.bytes).toString('base64') } }, { text: SCAN_PROMPT }], maxOutputTokens: 8000, json: false, timeoutMs: SCAN_TIMEOUT_MS, secondAskAfterMs: SCAN_TIMEOUT_MS / 2, then: 'the scanned document was not read' }, deps)
  const text = asked.text.trim()
  return asked.ok && text && text !== 'NONE' ? text : null
}
