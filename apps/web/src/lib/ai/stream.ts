/**
 * T-198: one model answer, as it is written (the web app's own path to the
 * model, the one the chat task uses: Gemini over REST, the model taken from
 * the registry by task, never named here).
 *
 * Yields the answer's text piece by piece. Throws when the model cannot be
 * reached, refuses, or the caller's signal is aborted; the caller decides
 * what a business is told. Nothing of the question or the answer is logged here.
 *
 * T-225 (D2): the request is made at most twice. When the model's service
 * cannot be reached or answers busy or broken (408, 429, 5xx) BEFORE any of
 * the answer has arrived, it is asked once more after a moment, inside the
 * caller's own time limit (its signal). An answer that has begun is never
 * asked for again. When the second try fails too, that is logged by its name
 * and the owner is alerted (lib/ai/no-answer.ts), and it is thrown as before.
 */
import type { AiTask } from '@qolumns/shared'
import { BUSY_PAUSE_MS, dropBody, failureName, isTransientStatus, pause } from './ask'
import { GEMINI_API_BASE, geminiModelFor, geminiThinkingConfig } from './models'
import { reportNoAnswer } from './no-answer'

export interface StreamRequest {
  system: string
  prompt: string
  signal?: AbortSignal
  maxOutputTokens?: number
}

export class ModelUnavailable extends Error {
  constructor(name: string) {
    super(name)
    this.name = name
  }
}

interface StreamChunk {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
}

/** The text of one server-sent chunk: the answer's own parts, never the model's thinking */
export function chunkText(chunk: StreamChunk): string {
  return (chunk.candidates?.[0]?.content?.parts ?? []).filter((part) => !part.thought && typeof part.text === 'string').map((part) => part.text).join('')
}

/** Read a server-sent stream ("data: {...}" lines) into its JSON chunks */
export async function* sseChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamChunk> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      pending += decoder.decode(value, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        const data = line.startsWith('data:') ? line.slice(5).trim() : ''
        if (!data || data === '[DONE]') continue
        try {
          yield JSON.parse(data) as StreamChunk
        } catch {
          // a piece that is not JSON carries no text
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
}

/** Open the stream: one request, and one more when the first could not be made or was answered busy or broken */
async function openStream(task: AiTask, url: string, init: RequestInit, signal: AbortSignal | undefined): Promise<Response & { body: ReadableStream<Uint8Array> }> {
  for (let attempt = 1; ; attempt++) {
    let failure: unknown
    try {
      const response = await fetch(url, init)
      if (response.ok && response.body) return response as Response & { body: ReadableStream<Uint8Array> }
      dropBody(response)
      failure = new ModelUnavailable(`ModelStatus${response.status}`)
      // a refusal that asking again cannot mend ends here
      if (!isTransientStatus(response.status)) attempt = 2
    } catch (error) {
      // the caller stopped waiting: that is its own outcome, not the model's
      if (signal?.aborted) throw error
      failure = error
    }
    if (attempt >= 2) {
      reportNoAnswer({ area: 'AI stream', task, why: failureName(failure), then: 'the caller was told there is no answer' })
      throw failure
    }
    await pause(BUSY_PAUSE_MS, signal ?? new AbortController().signal)
    if (signal?.aborted) throw failure
  }
}

export async function* streamModel(task: AiTask, request: StreamRequest): AsyncGenerator<string> {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new ModelUnavailable('NoModelKey')
  const response = await openStream(
    task,
    `${GEMINI_API_BASE}/${geminiModelFor(task)}:streamGenerateContent?alt=sse`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      signal: request.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: request.system }] },
        contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
        generationConfig: { maxOutputTokens: request.maxOutputTokens ?? 1200, ...geminiThinkingConfig(task) },
      }),
    },
    request.signal
  )
  for await (const chunk of sseChunks(response.body)) {
    const text = chunkText(chunk)
    if (text) yield text
  }
}
