/**
 * T-229: one phone call with Murph, carried by the worker. Twilio sends the caller's sound here
 * over a WebSocket (Media Streams); it goes on to Gemini Live, and her voice comes back the same
 * way. This is the browser's call (apps/web/src/lib/assistant/call-client.ts) with the phone in
 * place of the microphone and the loudspeaker, and nothing else changed:
 *
 *   - the call is opened by the web app (/api/internal/phone/start), the one way every call is
 *     opened: the same instructions, tools, voice, minutes, strikes and blocks;
 *   - her tools, the referee and the call's transcript and end go to the same public routes with
 *     the call's signed session, as the browser's do;
 *   - the rules are the browser's own modules, imported, not copied: the closing lines, the final
 *     goodbye, the emergency line, real silence, a question asked again (referee.ts, turn-rules.ts,
 *     emergency.ts, call-line.ts in apps/web/src/lib/assistant: pure files that import nothing
 *     else, held so by a unit test there);
 *   - ENDING IS THIS FILE'S JOB (AD-103): the caller's sound stops going up, she is asked for one
 *     closing line, and the line is let go within four seconds of what set the ending off.
 *
 * What the phone changes:
 *   - "her sound" is the time her voice takes to PLAY on the phone, worked out from what has been
 *     sent (8,000 bytes a second), not the moment it is sent;
 *   - when the caller speaks over her (the engine says "interrupted"), Twilio is told to drop what
 *     it still has of her voice (`clear`);
 *   - the caller hanging up ends the call at once. A tool already running is let finish (a booking
 *     is made whole, and is in the call's notes), and any tool not yet started is dropped: it was
 *     never confirmed to the caller. So no booking is ever half made;
 *   - the line is bad (a silence from Twilio, not from the caller): the same silence rules apply,
 *     so a dead line is asked "Are you still there?" and then ended as silent.
 *
 * No audio is kept anywhere: sound passes through, and only the transcript is sent on (kept 90
 * days by the web app, as for every call). Nothing of the caller is logged.
 */
import { CALL_LIMIT_SECONDS, CONNECTED_NOTE, INPUT_MIME, SILENT_NOTE, WRAP_UP_NOTE, WRAP_UP_SECONDS, liveSocketUrl, systemNote } from '../../../web/src/lib/assistant/call-line'
import { emergencyNote, isEmergencyLine, type EmergencyNumbers } from '../../../web/src/lib/assistant/emergency'
import type { EndReason, RefereeLabel } from '../../../web/src/lib/assistant/guard-config'
import { ALREADY_STEERED, ALREADY_WARNED, CHECK_NOTE, CLOSING_NOTE, STEER_NOTE, WARN_NOTE, isFinalGoodbye, wholeSentences, type RefereeAction } from '../../../web/src/lib/assistant/referee'
import { ASKED_AGAIN, CUT_OFF_NOTE, endsCutOff, hasWords, heardText, repeatedQuestion, sameLanguage, silenceDue, spokenText } from '../../../web/src/lib/assistant/turn-rules'
import { base64ToBytes, bytesToBase64, decodeMulaw, downsample24toMulaw, mulawMs, rms, upsample8to16 } from './audio'

/** A piece of the caller's sound is their voice when it is this loud, or three times the line's own noise (the browser's numbers) */
const VOICE_FLOOR = 0.012
const VOICE_RUN = 3
/** The caller's sound goes up in pieces of 40 ms (two of Twilio's frames), as the browser's does */
const FRAMES_PER_PIECE = 2
const REMIND_EVERY_MS = 60_000
const PROGRESS_EVERY_MS = 15_000

/** What the web app answers when it has opened the call */
export interface PhoneStart {
  ok: true
  callId: string
  token: string
  session: string
  referee: string
  model: string
  limits: {
    callSeconds: number; wrapUpSeconds: number; silenceAskSeconds: number; silenceEndSeconds: number
    closingStartSeconds: number; closingLineSeconds: number; emergencyLineSeconds?: number
    refereeTimeoutMs: number; refereeQuietMs: number; refereeEveryMs: number; refereeContextTurns: number
  }
  business: { locale: string; emergency?: EmergencyNumbers }
}

/** The Twilio side of the call */
export interface PhoneLine {
  send(message: Record<string, unknown>): void
  close(): void
}

/** The engine side: a WebSocket to the Live API */
export interface EngineSocket {
  send(text: string): void
  close(): void
}

export interface PhoneDeps {
  /** The web app's address (the APP_URL setting) */
  appUrl: string
  /** The secret the worker and the web app share */
  workerToken: string | undefined
  /** Open the engine's socket at `url`; messages and its close come back through the two callbacks */
  openEngine(url: string, on: { message(text: string): void; close(code: number, reason: string): void }): Promise<EngineSocket | null>
  /** Where the engine is opened, for a token (a local stand-in in checks) */
  engineUrl?(token: string): string
  fetch: typeof fetch
  now(): number
  /** Work that must finish after the phone has hung up (the call's end report) */
  waitUntil(promise: Promise<unknown>): void
}

interface Line {
  who: 'caller' | 'her'
  at: number
  text: string
}

interface HerCall {
  id?: string
  name: string
  args: unknown
}

interface GeminiMessage {
  setupComplete?: unknown
  serverContent?: {
    modelTurn?: { parts?: Array<{ inlineData?: { data?: string } }> }
    inputTranscription?: { text?: string; languageCode?: string }
    outputTranscription?: { text?: string }
    turnComplete?: boolean
    interrupted?: boolean
  }
  toolCall?: { functionCalls?: Array<{ id?: string; name?: string; args?: unknown }> }
  toolCallCancellation?: { ids?: string[] }
  usageMetadata?: Record<string, unknown>
}

/** What a call measured, for the timing check and the owner's own record (no words, no number) */
export interface PhoneTiming {
  /** From Twilio opening the stream to her first sound sent down the line */
  connectMs: number | null
  /** Each of her turns: from the caller's last sound to her first sound */
  turnMs: Array<number | null>
}

type Trigger = 'referee' | 'her_goodbye' | 'her_end_call' | 'her_emergency' | 'silence' | 'time_limit' | 'caller_hung_up' | 'engine' | 'start'

export class PhoneCall {
  private start: PhoneStart | null = null
  private session = ''
  private ticket = ''
  private engine: EngineSocket | null = null
  private streamSid = ''
  private openedAt = 0
  private startedAt = 0
  private ready = false
  private over = false
  private ticker: ReturnType<typeof setInterval> | null = null
  private timers: Array<ReturnType<typeof setTimeout>> = []

  // the caller's sound
  private micOpen = true
  private noise = 0.004
  private loudRun = 0
  private lastVoiceAt: number | null = null
  private pending: Uint8Array[] = []
  private carry = 0
  // her sound, as it plays on the phone
  private playEndsAt = 0
  private herPlaying = false
  private herStoppedAt = 0
  private downRest: Int16Array = new Int16Array(0)
  // her turns
  private turnOpen = false
  private lastTurnAt = 0
  private newLine = false
  private line: { who: 'caller' | 'her'; raw: string; entry: Line | null } | null = null
  private repeatsReadTo = 0
  private repeats = 0
  private blanks = 0
  // her tools, one at a time
  private queue: Promise<void> = Promise.resolve()
  private waiting = 0
  private toolEndedAt = 0
  private cancelled = new Set<string>()
  private soFar = ''
  private remindedAt = 0
  // the referee
  private unjudged = ''
  private unjudgedForeign: boolean | null = null
  private unjudgedSince = 0
  private lastWordAt = 0
  private judging: Promise<void> = Promise.resolve()
  // silence
  private askedAt: number | null = null
  // the ending
  private closing: { lineStartedAt: number | null; afterTool: boolean; lineMs: number } | null = null
  private endReason: EndReason | null = null
  private trigger: Trigger | null = null
  private reportedAt = 0
  private ended: Promise<void> | null = null

  readonly transcript: Line[] = []
  readonly timing: PhoneTiming = { connectMs: null, turnMs: [] }

  constructor(
    private readonly phone: PhoneLine,
    private readonly deps: PhoneDeps
  ) {}

  private now(): number {
    return this.deps.now()
  }

  /** Seconds into the call (from her side's start) */
  private seconds(): number {
    return this.startedAt ? (this.now() - this.startedAt) / 1000 : 0
  }

  private async post<T>(path: string, body: unknown, headers: Record<string, string> = {}, timeoutMs = 20_000): Promise<{ status: number; json: T | null }> {
    try {
      const response = await this.deps.fetch(`${this.deps.appUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })
      return { status: response.status, json: (await response.json().catch(() => null)) as T | null }
    } catch {
      return { status: 0, json: null }
    }
  }

  // ---------- the start ----------

  /** Twilio has opened the stream: the call's ticket asks the web app to open the call, then the engine is connected */
  async begin(ticket: string, streamSid: string): Promise<void> {
    this.streamSid = streamSid
    this.openedAt = this.now()
    const opened = await this.post<PhoneStart | { ok: false }>('/api/internal/phone/start', { ticket }, this.deps.workerToken ? { Authorization: `Bearer ${this.deps.workerToken}` } : {}, 25_000)
    if (this.over) return
    if (!opened.json || opened.json.ok !== true) {
      // the web app has already given Twilio another answer for the caller (the "no minutes" line, or "not taking calls")
      this.over = true
      this.phone.close()
      return
    }
    const start = opened.json
    this.start = start
    this.session = start.session
    this.ticket = start.referee
    const url = this.deps.engineUrl ? this.deps.engineUrl(start.token) : liveSocketUrl(start.token)
    const socket = await this.deps.openEngine(url, {
      message: (text) => {
        try {
          this.fromGemini(JSON.parse(text) as GeminiMessage)
        } catch {
          /* a message that cannot be read is let go */
        }
      },
      close: (code) => this.finish(this.over ? null : `engine closed (${code})`, 'engine'),
    })
    if (!socket) return this.finish('the engine could not be reached', 'engine')
    this.engine = socket
    // The token carries the whole setup; what is sent here is ignored by the Live API. It still needs a first message.
    this.toEngine({ setup: { model: `models/${start.model}` } })
  }

  private toEngine(message: unknown) {
    if (!this.engine) return
    try {
      this.engine.send(JSON.stringify(message))
    } catch {
      /* the socket has closed: its close ends the call */
    }
  }

  private note(text: string) {
    this.toEngine({ realtimeInput: { text: systemNote(text) } })
  }

  private remember(text: string) {
    // A turn that is not complete is added to her memory and starts no answer
    this.toEngine({ clientContent: { turns: [{ role: 'user', parts: [{ text: systemNote(text) }] }], turnComplete: false } })
  }

  private began() {
    if (this.ready) return
    this.ready = true
    this.startedAt = this.now()
    this.ticker = setInterval(() => this.tick(), 250)
    this.note(CONNECTED_NOTE)
    const callSeconds = this.start?.limits.callSeconds ?? CALL_LIMIT_SECONDS
    const wrapUpSeconds = this.start?.limits.wrapUpSeconds ?? WRAP_UP_SECONDS
    this.timers.push(setTimeout(() => this.note(WRAP_UP_NOTE), wrapUpSeconds * 1000))
    this.timers.push(setTimeout(() => this.endCall('time_limit', 'finished', true), callSeconds * 1000))
  }

  // ---------- the caller's sound ----------

  /** A frame of the caller's sound from Twilio (20 ms of μ-law) */
  heard(payload: string) {
    if (!this.ready || this.over || !this.micOpen) return
    const bytes = base64ToBytes(payload)
    const samples = decodeMulaw(bytes)
    const level = rms(samples)
    const loud = level > Math.max(VOICE_FLOOR, this.noise * 3)
    if (loud) {
      this.loudRun += 1
      if (this.loudRun >= VOICE_RUN) this.lastVoiceAt = this.now()
    } else {
      this.loudRun = 0
      this.noise = this.noise * 0.95 + level * 0.05
    }
    this.pending.push(bytes)
    if (this.pending.length < FRAMES_PER_PIECE) return
    const total = this.pending.reduce((n, b) => n + b.length, 0)
    const joined = new Uint8Array(total)
    let at = 0
    for (const b of this.pending) {
      joined.set(b, at)
      at += b.length
    }
    this.pending = []
    const up = upsample8to16(decodeMulaw(joined), this.carry)
    this.carry = up.last
    this.toEngine({ realtimeInput: { audio: { data: bytesToBase64(up.bytes), mimeType: INPUT_MIME } } })
  }

  // ---------- her side ----------

  private fromGemini(m: GeminiMessage) {
    if (m.setupComplete !== undefined) this.began()
    const content = m.serverContent
    if (content) {
      for (const part of content.modelTurn?.parts ?? []) {
        const data = part.inlineData?.data
        // Once her end_call is answered, her goodbye has been said: what follows is not for the caller
        if (!data || this.closing?.afterTool || this.over) continue
        if (!this.turnOpen) this.turnBegan()
        this.play(data)
      }
      if (content.inputTranscription?.text) this.said('caller', content.inputTranscription.text, content.inputTranscription.languageCode)
      if (content.outputTranscription?.text && !this.closing?.afterTool) this.said('her', content.outputTranscription.text)
      if (content.interrupted) {
        // the caller spoke over her: what is still to play is dropped at Twilio
        this.phone.send({ event: 'clear', streamSid: this.streamSid })
        this.playEndsAt = this.now()
        this.turnEnded()
      }
      if (content.turnComplete) this.turnEnded()
    }
    for (const call of m.toolCall?.functionCalls ?? []) this.asked({ id: call.id, name: String(call.name ?? ''), args: call.args ?? {} })
    for (const id of m.toolCallCancellation?.ids ?? []) this.cancelled.add(id)
  }

  /** Her voice, down the line. When it will have finished playing is counted from what has been sent. */
  private play(data: string) {
    const down = downsample24toMulaw(base64ToBytes(data), this.downRest)
    this.downRest = down.rest
    if (down.mulaw.length === 0) return
    const now = this.now()
    if (this.timing.connectMs === null) this.timing.connectMs = Math.round(now - this.openedAt)
    this.phone.send({ event: 'media', streamSid: this.streamSid, media: { payload: bytesToBase64(down.mulaw) } })
    this.playEndsAt = Math.max(this.playEndsAt, now) + mulawMs(down.mulaw.length)
    this.herSound(true)
  }

  private herSound(playing: boolean) {
    if (playing === this.herPlaying) return
    this.herPlaying = playing
    if (playing) this.closingLineStarted()
    else {
      this.herStoppedAt = this.now()
      // her closing line has finished before its time was up: the line is let go now
      if (this.closing?.lineStartedAt != null) this.timers.push(setTimeout(() => !this.herPlaying && this.disconnect(), 250))
    }
  }

  private turnBegan() {
    const at = this.now()
    this.turnOpen = true
    const spoke = this.lastVoiceAt !== null && this.lastVoiceAt > this.lastTurnAt ? this.lastVoiceAt : null
    this.timing.turnMs.push(spoke === null ? null : Math.max(0, Math.round(at - spoke)))
    this.lastTurnAt = at
    if (this.unjudged.trim()) this.judge()
    this.closingLineStarted()
  }

  private turnEnded() {
    this.turnOpen = false
    this.newLine = true
    const last = this.transcript[this.transcript.length - 1]
    // her line telling the caller to hang up and call the emergency number ends the call
    if (!this.closing && !this.over && last?.who === 'her' && isEmergencyLine(last.text, this.start?.business.emergency)) this.endCall('her_emergency', 'emergency', false)
    if (!this.closing && !this.over && this.waiting === 0 && last?.who === 'her' && isFinalGoodbye(last.text)) this.endCall('her_goodbye', 'finished', false)
    this.readForRepeats()
  }

  private readForRepeats() {
    for (let i = Math.max(this.repeatsReadTo, 1); i < this.transcript.length; i++) {
      const entry = this.transcript[i]!
      if (entry.who !== 'her') continue
      const before = this.transcript.slice(0, i)
      const callerSaid = [...before].reverse().find((e) => e.who === 'caller')?.text ?? ''
      const again = repeatedQuestion(before, entry.text, ASKED_AGAIN.test(callerSaid))
      if (!again) continue
      this.repeats += 1
      if (!this.closing && !this.over) this.remember(`for your notes: you have now asked "${again.replace(/"/g, '')}" more than once. Do not ask it again. Wait for the caller to speak.`)
    }
    this.repeatsReadTo = this.transcript.length
  }

  private said(who: 'caller' | 'her', piece: string, heardAs?: string) {
    const carriesOn = this.line !== null && this.line.who === who && !(who === 'her' && this.newLine)
    if (!carriesOn) {
      this.closeLine()
      this.line = { who, raw: '', entry: null }
    }
    const line = this.line!
    line.raw += piece
    const text = who === 'her' ? spokenText(line.raw) : heardText(line.raw)
    if (hasWords(text)) {
      if (line.entry) line.entry.text = text
      else {
        line.entry = { who, at: this.seconds(), text }
        this.transcript.push(line.entry)
      }
    }
    if (who === 'her') this.newLine = false
    else if (this.micOpen && hasWords(piece)) {
      if (!this.unjudged) this.unjudgedSince = this.now()
      this.unjudged += piece
      const foreign = !sameLanguage(heardAs, this.start?.business.locale ?? 'en')
      this.unjudgedForeign = this.unjudgedForeign === null ? foreign : this.unjudgedForeign && foreign
      this.lastWordAt = this.now()
    }
  }

  private closeLine() {
    if (this.line && this.line.who === 'her' && !this.line.entry && this.line.raw.trim()) this.blanks += 1
    this.line = null
  }

  // ---------- four times a second ----------

  private tick() {
    const limits = this.start?.limits
    const at = this.now()
    if (this.herPlaying && at >= this.playEndsAt) this.herSound(false)
    if (!limits || this.over || this.closing) return

    if (this.unjudged.trim()) {
      const paused = at - this.lastWordAt >= limits.refereeQuietMs && (this.lastVoiceAt === null || at - this.lastVoiceAt >= limits.refereeQuietMs)
      if (paused) this.judge()
      else if (at - this.unjudgedSince >= limits.refereeEveryMs) this.judge(at - this.unjudgedSince >= limits.refereeEveryMs * 2 ? 'all' : 'sentences')
    }

    if (at - this.reportedAt >= PROGRESS_EVERY_MS) {
      this.reportedAt = at
      void this.post('/api/public/assistant/progress', { session: this.session, transcript: this.transcript })
    }

    if (this.soFar && !this.herPlaying && this.waiting === 0 && at - this.remindedAt > REMIND_EVERY_MS) {
      this.remindedAt = at
      this.remember(`for your notes, so far in this call: ${this.soFar}`)
    }

    if (this.askedAt === null) {
      if (silenceDue({ now: at, startedAt: this.startedAt, lastVoiceAt: this.lastVoiceAt, lastWordAt: this.lastWordAt, lastTurnAt: this.lastTurnAt, herStoppedAt: this.herStoppedAt, toolEndedAt: this.toolEndedAt, herPlaying: this.herPlaying, waiting: this.waiting, muted: false }, limits.silenceAskSeconds * 1000)) {
        this.askedAt = at
        this.note(SILENT_NOTE)
      }
    } else if ((this.lastVoiceAt !== null && this.lastVoiceAt > this.askedAt) || this.lastWordAt > this.askedAt) {
      this.askedAt = null
    } else if (!this.herPlaying && this.waiting === 0 && at - Math.max(this.askedAt, this.herStoppedAt, this.toolEndedAt) >= limits.silenceEndSeconds * 1000) {
      this.endCall('silence', 'silent', true)
    }
  }

  // ---------- the referee ----------

  private judge(how: 'pause' | 'sentences' | 'all' = 'pause') {
    let said = this.unjudged
    const foreign = this.unjudgedForeign === true
    if (how === 'sentences') {
      const parts = wholeSentences(said)
      if (!parts.ready) return
      said = parts.ready
      this.unjudged = parts.rest
      this.unjudgedSince = this.now()
    } else {
      this.unjudged = ''
      this.unjudgedForeign = null
    }
    const turn = said.replace(/\s+/g, ' ').trim()
    if (!turn || this.closing || this.over) return
    const earlier = this.transcript.slice(-(this.start?.limits.refereeContextTurns ?? 4) - 1, -1).map((e) => ({ who: e.who, text: e.text.trim() }))
    const busy = this.waiting > 0
    this.judging = this.judging.then(() => this.judgeOne(turn, earlier, busy, foreign))
  }

  private async judgeOne(turn: string, earlier: Array<{ who: 'caller' | 'her'; text: string }>, busy: boolean, foreign: boolean) {
    const allowed = this.start?.limits.refereeTimeoutMs ?? 2000
    const answer = await this.post<{ label?: RefereeLabel | null; action?: RefereeAction; ticket?: string }>('/api/public/assistant/referee', { ticket: this.ticket, turn, earlier, busy, foreign }, {}, allowed + 500)
    if (answer.status !== 200 || !answer.json) return
    if (answer.json.ticket) this.ticket = answer.json.ticket
    const action = answer.json.action ?? { kind: 'none' }
    if (this.over || this.closing) return
    if (action.kind === 'end') this.endCall('referee', action.reason, true)
    else if (action.kind === 'warn' || action.kind === 'steer' || action.kind === 'check') this.prompt(action.kind)
  }

  private prompt(kind: 'warn' | 'steer' | 'check') {
    const since = this.transcript.length
    this.timers.push(
      setTimeout(() => {
        if (this.closing || this.over) return
        if (kind === 'check') {
          const spokeSince = this.transcript.slice(since).some((e) => e.who === 'her')
          if (spokeSince || this.herPlaying || this.turnOpen || this.waiting > 0) return
          return this.note(CHECK_NOTE)
        }
        const hers = this.transcript.slice(Math.max(0, since - 1)).filter((e) => e.who === 'her').map((e) => e.text).join(' ')
        if ((kind === 'warn' ? ALREADY_WARNED : ALREADY_STEERED).test(hers)) return
        this.note(kind === 'warn' ? WARN_NOTE : STEER_NOTE)
      }, 1200)
    )
  }

  // ---------- her tools ----------

  private asked(call: HerCall) {
    this.waiting += 1
    this.queue = this.queue.then(() => this.tool(call))
  }

  private async tool(call: HerCall) {
    // The caller has gone: a tool not yet started was never confirmed to them, and is not run
    if (this.over) {
      this.waiting -= 1
      return
    }
    const answer = await this.post<{ ok?: boolean; response?: unknown; end?: EndReason; error?: { message?: string } }>('/api/public/assistant/tool', { session: this.session, name: call.name, args: call.args ?? {} }, {}, 60_000)
    const json = answer.json
    const response = json && typeof json.ok === 'boolean' ? json.response : { error: json?.error?.message ?? `The tool route answered ${answer.status}.` }
    const soFar = (response as { callSoFar?: unknown } | undefined)?.callSoFar
    if (soFar) this.soFar = JSON.stringify(soFar)
    this.newLine = true
    this.waiting -= 1
    this.toolEndedAt = this.now()
    if (this.over) return
    if (!(call.id && this.cancelled.has(call.id))) this.toEngine({ toolResponse: { functionResponses: [{ id: call.id, name: call.name, response }] } })
    // Her own end_call is a second way to the same ending. Her goodbye came before it.
    // T-234: never on a line of hers that stopped part way ("To email you the estimate,"): her turn is not finished
    if (json?.end && endsCutOff(this.saidSinceCaller()[0] ?? '')) this.note(CUT_OFF_NOTE)
    else if (json?.end) this.endCall('her_end_call', json.end, false)
  }

  // ---------- how a call ends ----------

  private endCall(trigger: Trigger, reason: EndReason, askLine: boolean) {
    if (this.closing || this.over) return
    const limits = this.start?.limits
    const emergency = reason === 'emergency'
    const emergencyMs = (limits?.emergencyLineSeconds ?? 9) * 1000
    const startWithin = emergency ? emergencyMs : (limits?.closingStartSeconds ?? 2) * 1000
    const lineLasts = emergency ? 0 : (limits?.closingLineSeconds ?? 2) * 1000
    const at = this.now()
    this.endReason = reason
    this.trigger = trigger

    // 1. Nothing more of the caller is sent: they cannot talk the call open
    this.micOpen = false
    this.unjudged = ''
    this.toEngine({ realtimeInput: { audioStreamEnd: true } })

    // 2. Her one closing line. If she is speaking now, that is the line.
    const speaking = this.herPlaying || (this.turnOpen && at - this.lastTurnAt < 1500)
    const numbers = this.start?.business.emergency
    const lineSaid = emergency && (trigger === 'her_emergency' || this.saidSinceCaller().some((text) => isEmergencyLine(text, numbers)))
    const askEmergency = emergency && !lineSaid
    this.closing = { lineStartedAt: null, afterTool: trigger === 'her_end_call' && !askEmergency, lineMs: emergency ? emergencyMs : lineLasts }
    if (askEmergency) this.note(numbers ? emergencyNote(numbers) : CLOSING_NOTE.emergency)
    else if (speaking) this.closingLineStarted()
    else if (askLine) this.note(CLOSING_NOTE[reason])
    else this.timers.push(setTimeout(() => this.disconnect(), 300))

    // 3. The deadlines. On the phone the line is let go only once what was sent has PLAYED.
    this.timers.push(setTimeout(() => (emergency || this.closing?.lineStartedAt == null) && this.disconnect(), startWithin))
    this.timers.push(setTimeout(() => this.disconnect(), startWithin + lineLasts))
  }

  private saidSinceCaller(): string[] {
    const out: string[] = []
    for (let i = this.transcript.length - 1; i >= 0; i--) {
      const entry = this.transcript[i]!
      if (entry.who === 'caller') break
      out.push(entry.text)
    }
    return out
  }

  private closingLineStarted() {
    if (!this.closing || this.closing.lineStartedAt !== null) return
    this.closing.lineStartedAt = this.now()
    this.timers.push(setTimeout(() => this.disconnect(), this.closing.lineMs))
  }

  /** Let the line go: once what she has said has played out (she is never cut mid-word by our own clock) */
  private disconnect() {
    if (this.over) return
    const left = Math.max(0, this.playEndsAt - this.now())
    if (left > 50) {
      this.timers.push(setTimeout(() => this.disconnect(), Math.min(left, 4000)))
      return
    }
    this.finish(null, this.trigger ?? 'her_goodbye')
  }

  /** Twilio says the caller hung up (or the stream closed) */
  callerHungUp() {
    if (!this.trigger) this.trigger = 'caller_hung_up'
    this.finish('the caller hung up', 'caller_hung_up')
  }

  /**
   * The end of the call, once. The engine and the line are closed; the tool that is running is let
   * finish, then the call's end goes to the web app (its length, the notes, the business's email).
   */
  finish(_because: string | null, trigger: Trigger): Promise<void> {
    if (this.ended) return this.ended
    this.over = true
    if (!this.trigger) this.trigger = trigger
    for (const timer of this.timers) clearTimeout(timer)
    if (this.ticker) clearInterval(this.ticker)
    this.closeLine()
    try {
      this.engine?.close()
    } catch {
      /* already closed */
    }
    this.phone.close()
    this.ended = (async () => {
      if (!this.session) return
      await this.queue.catch(() => undefined)
      const quality = { repeats: this.repeats, blanks: this.blanks, trigger: this.trigger }
      await this.post('/api/public/assistant/progress', { session: this.session, transcript: this.transcript, end: { cards: [], reason: this.endReason ?? this.trigger ?? 'ended', seconds: this.seconds(), quality, timing: this.timing } })
      console.log(`[Phone] call ended (${this.trigger ?? 'ended'}): connect ${this.timing.connectMs ?? '-'} ms, turns ${this.timing.turnMs.map((ms) => (ms === null ? '-' : ms)).join(',')}`)
    })()
    this.deps.waitUntil(this.ended)
    return this.ended
  }
}
