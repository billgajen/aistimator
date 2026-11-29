/**
 * T-210, T-211: the short-lived token a test call's browser opens the Gemini Live API with.
 *
 * The page talks to Google directly (no relay of ours carries the audio), so it needs a
 * credential. It is never the API key. The server mints an ephemeral token for one call, and the
 * token LOCKS the whole session setup: the model, her instructions, her voice and her tools are
 * in the token, and Google takes the setup from the token and ignores what the browser sends
 * (no field mask is set, which is what makes the lock total). Probed on 27 Nov 2026: a browser
 * setup naming another model, other instructions and no tools changed nothing; a second
 * connection with the same token was refused; the plain (unconstrained) service refused it.
 *
 * One use, to be opened within a minute, dead a minute after the call limit.
 *
 * T-211, for speed and cost (the numbers are `LIVE_TUNING`):
 * - the wait for the end of speech is set, shorter than the Live API's own (about 800 ms);
 * - the call's memory slides: once the conversation passes `historyTriggerTokens` the oldest
 *   turns are dropped down to `historyKeepTokens`, so a long call stops costing more a minute
 *   than a short one (each turn is billed for everything still in the context). Her
 *   instructions always stay, and what her tools have answered comes back to her with every
 *   tool answer (tools.ts `callSoFar`), so a price given early is not lost with the old turns;
 * - the caller's speech is transcribed with the business's language as a HINT (Google's reference:
 *   "hints about the languages present"). It is not a lock: in the first live calls a mis-heard
 *   answer still came back as French. T-215 holds the language in her instructions and in the
 *   referee's rules instead, because this model takes no language setting of its own (Google:
 *   native audio models "automatically choose the appropriate language").
 * This model takes no thinking setting (Google's docs say to leave it out), so none is sent.
 */
import { liveTokenUrl } from './ai-endpoint'
import { TOKEN_LIFE_SECONDS, TOKEN_START_SECONDS } from './config'

/** Every number of the Live API session that this ticket chose */
export const LIVE_TUNING = {
  /** How long a silence ends the caller's turn. Google's default is about 800 ms and its advice is 500 to 800. */
  silenceDurationMs: 500,
  /**
   * How long speech must last before the engine takes it as the caller starting to speak. (T-211
   * read this as "sound kept from before speech"; Google's reference says it is the length of
   * speech needed, and that a lower value means more false starts.)
   */
  prefixPaddingMs: 120,
  /**
   * T-215: how readily a sound is taken as the caller starting to speak. The engine's default is
   * HIGH. In the first live calls, sounds that were not speech (a click, her own voice from the
   * loudspeaker) started turns of hers: "I am waiting for your response", a blank turn, a repeated
   * question. LOW is Google's setting for that. If a quiet caller is ever missed, this is the line.
   */
  startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
  /** How much conversation, beyond her instructions and tools, starts a trim… */
  historyTriggerTokens: 3_000,
  /** …and how much conversation is kept after it (about the last minute of a call) */
  historyKeepTokens: 1_500,
  /** Her instructions and tools are text: about this many characters to a token */
  charsPerToken: 4,
} as const

/**
 * The sliding window for one call. The Live API counts the whole context, instructions and all,
 * and always keeps the instructions; so the two numbers are her instructions' own size plus the
 * conversation to allow and to keep.
 */
export function slidingWindow(setup: Pick<LiveSetup, 'instruction' | 'tools'>): { triggerTokens: number; slidingWindow: { targetTokens: number } } {
  const fixed = Math.ceil((setup.instruction.length + JSON.stringify(setup.tools).length) / LIVE_TUNING.charsPerToken)
  return { triggerTokens: fixed + LIVE_TUNING.historyTriggerTokens, slidingWindow: { targetTokens: fixed + LIVE_TUNING.historyKeepTokens } }
}

export interface LiveSetup {
  model: string
  voice: string
  instruction: string
  tools: unknown[]
  /** The language the caller is expected to speak, as a BCP 47 tag */
  language: string
}

/** The session setup the token carries: everything about the call that the browser must not choose */
export function lockedSetup(setup: LiveSetup) {
  return {
    model: `models/${setup.model}`,
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: setup.voice } } } },
    systemInstruction: { parts: [{ text: setup.instruction }] },
    // (a session with no tools at all, the voice preview, is sent none)
    ...(setup.tools.length > 0 && { tools: [{ functionDeclarations: setup.tools }] }),
    realtimeInputConfig: { automaticActivityDetection: { startOfSpeechSensitivity: LIVE_TUNING.startOfSpeechSensitivity, silenceDurationMs: LIVE_TUNING.silenceDurationMs, prefixPaddingMs: LIVE_TUNING.prefixPaddingMs } },
    contextWindowCompression: slidingWindow(setup),
    // Both sides of the call as text, for the page's transcript and its price check
    inputAudioTranscription: { languageCodes: [setup.language] },
    outputAudioTranscription: {},
  }
}

export function tokenRequest(setup: LiveSetup, now: Date, lifeSeconds: number = TOKEN_LIFE_SECONDS) {
  const at = (seconds: number) => new Date(now.getTime() + seconds * 1000).toISOString()
  // No fieldMask: the setup then comes from the token alone
  // T-219: `lifeSeconds` is how long the engine will go on with this token: shorter for the website's demo call
  return { uses: 1, newSessionExpireTime: at(Math.min(TOKEN_START_SECONDS, lifeSeconds)), expireTime: at(lifeSeconds), bidiGenerateContentSetup: lockedSetup(setup) }
}

export type MintResult = { ok: true; token: string } | { ok: false; status: number }

/** Ask Google for the token. The key goes in a header to Google and nowhere else. */
export async function mintLiveToken(apiKey: string, setup: LiveSetup, { now = new Date(), fetchImpl = fetch, lifeSeconds }: { now?: Date; fetchImpl?: typeof fetch; lifeSeconds?: number } = {}): Promise<MintResult> {
  try {
    const response = await fetchImpl(liveTokenUrl(), { method: 'POST', headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' }, body: JSON.stringify(tokenRequest(setup, now, lifeSeconds)), signal: AbortSignal.timeout(15_000) })
    const json = (await response.json().catch(() => null)) as { name?: unknown } | null
    if (!response.ok || typeof json?.name !== 'string' || !json.name) return { ok: false, status: response.status }
    return { ok: true, token: json.name }
  } catch {
    return { ok: false, status: 0 }
  }
}
