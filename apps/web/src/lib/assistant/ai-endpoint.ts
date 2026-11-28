/**
 * T-214: where a call's requests to an outside AI service go, and with which key.
 *
 * In production: Google, with the deployment's own key, and nothing here can change that.
 * In local checks only (ignored in a production build, like every stand-in address):
 * ASSISTANT_AI_BASE_URL names a stand-in, so a check can open a call, have its turns labelled and
 * read its notes without asking a model or a voice engine for anything. Server only.
 */
import type { AiTask } from '@qolumns/shared'
import { geminiUrlFor } from '@/lib/ai/models'
import { LIVE_TOKEN_URL } from './config'

function standIn(): string | null {
  const base = process.env.ASSISTANT_AI_BASE_URL
  return base && process.env.NODE_ENV !== 'production' ? base.replace(/\/+$/, '') : null
}

/** The key the call engine and its two helpers (the referee, the notes) are asked with. Undefined = not set up. */
export const assistantAiKey = (): string | undefined => (standIn() ? 'local-stand-in' : process.env.GEMINI_API_KEY)

/** Where the one-call token for the Live API is asked for */
export const liveTokenUrl = (): string => (standIn() ? `${standIn()}/auth_tokens` : LIVE_TOKEN_URL)

/** Where a helper model is asked (the referee, the notes) */
export const helperModelUrl = (task: Extract<AiTask, 'call_referee' | 'call_notes'>): string => (standIn() ? `${standIn()}/${task}` : geminiUrlFor(task))
