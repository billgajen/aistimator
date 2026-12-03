/**
 * T-210 to T-212: one test call, in the browser.
 *
 * The page's microphone goes straight to the voice engine and her voice comes straight back: no
 * server of ours carries the audio (that is what this test measures). The server's part is
 * opening the call (which fixes the model, her instructions, her voice and her tools), running
 * her tools, and (T-212) refereeing the caller's words.
 *
 * Two engines, one call. What differs between them is how sound and events travel:
 *   - Gemini Live: a WebSocket. The microphone goes up as 16 kHz PCM and her voice comes down as
 *     24 kHz PCM, both through the two small worklets.
 *   - OpenAI GPT-Live: WebRTC. Sound travels on media tracks and events on a data channel. The
 *     offer is made here and answered through our server, which holds the key.
 * Everything else is the same code: the delay of each turn, the transcript, her tool calls, the
 * referee, the silence prompts, the wrap-up note, the 8-minute stop, and how a call ends.
 *
 * T-212: ENDING A CALL IS THIS FILE'S JOB, NOT THE MODEL'S (AD-103). Whatever sets an ending off
 * (the referee, her own goodbye, her end_call, silence), the same thing happens, in this order:
 *   1. the caller's microphone stops being sent, so nothing they say can keep the call open;
 *   2. she is asked for one short closing line (unless she is already saying her goodbye);
 *   3. the page disconnects 2 seconds after that line starts, or when it finishes if sooner, or
 *      2 seconds after the trigger if it never starts: whatever either side is doing.
 * So a call is over within 4 seconds of what set its ending off.
 *
 * What is timed: the delay of each of her turns, from the caller's last sound to her first sound.
 * "The caller's last sound" is heard here, from the loudness of the microphone, because that is
 * the moment a caller starts waiting; the engine's own end-of-speech wait is inside the delay.
 *
 * T-215, from the first live calls:
 *   - what is kept of her words is speech only: the engine's way of declining to answer a noise
 *     ("...", "<!-- Silence -->") never becomes a line of the transcript (turn-rules `spokenText`);
 *   - the silence check-in is counted from the END of her turn, never while a tool runs, and asks
 *     one fixed thing;
 *   - a "goodbye" label ends nothing by itself (referee.ts): the rules may answer `check`, and she
 *     then asks whether there is anything else, unless she is already saying something;
 *   - a question she asks again with no answer in between is counted, and she is told, quietly,
 *     not to ask it a third time.
 *
 * Browser only. Nothing is stored: the results are in memory until the page is left.
 */
import type { LiveMinutePrice, LiveModelPrice, ModelPrice } from '@qolumns/shared'
import { CALL_LIMIT_SECONDS, CONNECTED_NOTE, DEVICE_COOKIE, DEVICE_KEY, INPUT_MIME, INPUT_SAMPLE_RATE, OUTPUT_SAMPLE_RATE, SILENT_NOTE, SILENT_SAY, WRAP_UP_NOTE, WRAP_UP_SECONDS, liveSocketUrl, type Engine } from './config'
import { NO_MINUTES, NO_TOKENS, addUsage, type LiveUsage } from './cost'
import type { GuardStatus } from './guard'
import type { EndReason, RefereeLabel } from './guard-config'
import { systemNote } from './instructions'
import { ALREADY_STEERED, ALREADY_WARNED, CHECK_NOTE, CHECK_SAY, CLOSING_NOTE, CLOSING_SAY, STEER_NOTE, STEER_SAY, WARN_NOTE, WARN_SAY, isFinalGoodbye, wholeSentences, type RefereeAction } from './referee'
import { emergencyNote, emergencySay, isEmergencyLine, type EmergencyNumbers } from './emergency'
import { ASKED_AGAIN, hasWords, heardText, repeatedQuestion, sameLanguage, silenceDue, spokenText } from './turn-rules'
import { CARD_SETTLE_MS, CardHold } from './card-hold'
import type { CallCard } from './tools'
import type { CallPrices, CallResults, Ending, ToolRecord, TranscriptEntry } from './results'
import type { CallContact } from './session'
import type { EngineFigures } from './spoken'
import { VOICE_WORKLETS } from './worklets'

/** What the session route answers */
export interface CallStart {
  engine: Engine
  session: string
  /** The referee's signed record of the call */
  referee: string
  model: string
  voice: string
  contact: CallContact
  notice: string
  limits: {
    callSeconds: number; wrapUpSeconds: number; silenceAskSeconds: number; silenceEndSeconds: number
    /** T-219: what she is told when time is short, where the call is shorter than the usual one (the website's demo) */
    wrapUpNote?: string
    closingStartSeconds: number; closingLineSeconds: number
    /** T-226: how long an emergency's line is given, from the moment the ending is set off */
    emergencyLineSeconds?: number
    refereeTimeoutMs: number; refereeQuietMs: number; refereeEveryMs: number; refereeContextTurns: number
  }
  guard: GuardStatus
  humanCheck: string
  area: string
  /** T-226: `emergency`, the number of the business's country (and its ambulance's when that differs) */
  business: { id: string; name: string; currency: string; locale: string; timeZone: string; services: Array<{ id: string; name: string }>; emergency?: EmergencyNumbers }
  /** Each service's typical price, as she was given it */
  typical: Array<{ serviceId: string; service: string; currency: string; total: number; say: string; basis: string; lines: number[] }>
  instruction: string
  // Gemini Live
  token?: string
  prices?: LiveModelPrice | null
  tuning?: { endOfSpeechMs: number; memory: { triggerTokens: number; slidingWindow: { targetTokens: number } } }
  // OpenAI GPT-Live
  sdp?: string
  backendModel?: string
  backendReasoning?: string | null
  minutePrice?: LiveMinutePrice | null
  backendPrice?: ModelPrice | null
}

export const pricesOf = (start: CallStart | null): CallPrices => ({ live: start?.prices ?? null, minute: start?.minutePrice ?? null, backend: start?.backendPrice ?? null })

/** The id this browser is counted by: kept in localStorage and in a cookie, so that clearing one does not make a new visitor */
export function deviceId(): string {
  const fromCookie = document.cookie.split('; ').find((c) => c.startsWith(`${DEVICE_COOKIE}=`))?.slice(DEVICE_COOKIE.length + 1)
  let id: string | null = null
  try {
    id = localStorage.getItem(DEVICE_KEY)
  } catch {
    /* storage is off: the cookie alone */
  }
  id = id || fromCookie || crypto.randomUUID()
  try {
    localStorage.setItem(DEVICE_KEY, id)
  } catch {
    /* storage is off */
  }
  document.cookie = `${DEVICE_COOKIE}=${id}; path=/; max-age=${400 * 24 * 60 * 60}; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`
  return id
}

/** Microphone pieces of 40 ms */
const CHUNK_SAMPLES = (INPUT_SAMPLE_RATE * 40) / 1000
/** A piece is the caller's voice when it is this loud, or three times the room's own noise, whichever is more */
const VOICE_FLOOR = 0.012
/** …and that many loud pieces in a row are speech, not a click */
const VOICE_RUN = 3
/** Her voice on a WebRTC track: this loud is her speaking, and this long quiet is the end of her turn */
const HER_FLOOR = 0.006
const HER_QUIET_MS = 700
/** How often what her tools have answered is put back in her memory */
const REMIND_EVERY_MS = 60_000
/** The ring while the call connects: two soft notes, then a rest (seconds) */
const RING = { hertz: [440, 480], level: 0.035, on: 0.9, every: 3 }

type Note = 'connected' | 'silent' | 'wrap_up'
const NOTE_TEXT: Record<Note, string> = { connected: CONNECTED_NOTE, silent: SILENT_NOTE, wrap_up: WRAP_UP_NOTE }

interface HerCall {
  id?: string
  name: string
  args: unknown
}

/**
 * T-214: where a call's page sends her tool calls and the referee's turns, and (a real call) its
 * transcript as it goes and its end. The platform's test page has its own two routes and reports
 * nothing: its calls are not recorded.
 */
export interface CallRoutes {
  tool: string
  referee: string
  progress?: string
}
export const TEST_ROUTES: CallRoutes = { tool: '/api/admin/voice-test/tool', referee: '/api/admin/voice-test/referee' }
export const CALL_ROUTES: CallRoutes = { tool: '/api/public/assistant/tool', referee: '/api/public/assistant/referee', progress: '/api/public/assistant/progress' }
/** How often a real call sends its transcript so far (its sign of life) */
const PROGRESS_EVERY_MS = 15_000

/** How one engine carries a call. The call itself (below) is the same for both. */
interface Transport {
  /** Tell her something that is not the caller speaking */
  note(kind: Note): void
  /** Ask her for one line now: `note` is the instruction (an engine that takes instructions), `say` the line itself (one that takes words to say) */
  ask(note: string, say: string): void
  /** Put something in her memory without asking her to speak or answer */
  remember(text: string): void
  /** Answer one of her tool calls. `more` = other answers are still to come for the same turn. */
  answer(call: HerCall, response: unknown, more: boolean): void
  /** A piece of the microphone, when the engine takes it from here (Gemini) */
  microphone?(pcm: ArrayBuffer): void
  /** Stop the engine hearing the caller, when it has its own way of being told */
  mute?(): void
  close(): void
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
  usageMetadata?: LiveUsage
  goAway?: { timeLeft?: string }
}

const toBase64 = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
  return btoa(binary)
}

const fromBase64 = (data: string): ArrayBuffer => {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length + (binary.length % 2))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

export class VoiceCall {
  readonly results: CallResults
  private start: CallStart | null = null
  private session = ''
  private ticket = ''
  private transport: Transport | null = null
  private audio: AudioContext | null = null
  private mic: MediaStream | null = null
  private playback: AudioWorkletNode | null = null
  private peer: RTCPeerConnection | null = null
  private herPlayer: HTMLAudioElement | null = null
  private startedAt = 0
  private timers: Array<ReturnType<typeof setTimeout>> = []
  private ticker: ReturnType<typeof setInterval> | null = null
  private ring: { stop: () => void } | null = null
  private ready = false
  private over = false

  // the caller's voice, as heard here
  private micOpen = true
  private noise = 0.004
  private loudRun = 0
  private lastVoiceAt: number | null = null
  private voiceNow = false
  // her turns
  private turnOpen = false
  private lastTurnAt = 0
  private herPlaying = false
  private herQuietSince = 0
  private herStoppedAt = 0
  private waitedFor: string[] = []
  /** When the caller last spoke before each turn (the start of that turn's wait); and the turn still waiting for her answer after a tool */
  private spokeAt: Array<number | null> = []
  private answerDue: number | null = null
  private cancelled = new Set<string>()
  /** The next words start a new line of the transcript, even from the same speaker (a turn ended, or a tool answered) */
  private newLine = false
  /** T-215: the line being heard now, as it arrived (`raw`), and its place in the transcript once it holds a word */
  private line: { who: 'caller' | 'her'; raw: string; entry: TranscriptEntry | null } | null = null
  /** T-215: how far her lines have been read for a repeated question */
  private repeatsReadTo = 0
  /** T-215: when her last tool answered: silence is not counted while one runs, nor from before it ended */
  private toolEndedAt = 0
  // her tool calls, one at a time: each may hand back a newer session for the next
  private queue: Promise<void> = Promise.resolve()
  private waiting = 0
  /** What her tools have answered so far in the call, as the server last gave it; and when it was last put back in her memory */
  private soFar = ''
  private remindedAt = 0
  // the referee: the caller's words not yet sent to it, and its calls one at a time (each hands back the next ticket)
  private unjudged = ''
  /** T-215: every piece of the words not yet judged was heard as another language than the call's (null: nothing waiting) */
  private unjudgedForeign: boolean | null = null
  private unjudgedSince = 0
  private lastWordAt = 0
  private judging: Promise<void> = Promise.resolve()
  // silence
  private askedAt: number | null = null
  // the ending
  /** T-226 `lineMs`: how long her closing line has once it starts (an emergency's is longer) */
  private closing: { lineStartedAt: number | null; afterTool: boolean; lineMs: number } | null = null

  private reportedAt = 0
  private endReported = false

  constructor(
    private readonly engine: Engine,
    private readonly onChange: () => void,
    browser: string,
    private readonly routes: CallRoutes = TEST_ROUTES
  ) {
    this.results = {
      business: '', engine, model: '', voice: '', browser, seconds: 0, status: 'starting', endedBecause: null, endReason: null, ending: null,
      transcript: [], turns: [], tools: [], referee: [], typical: [], delegations: 0, engineErrors: [], tokens: NO_TOKENS, contexts: [], minutes: NO_MINUTES, guard: null,
      contact: { name: '', email: null, phone: null }, corrected: [], problems: [], cards: [], muted: false, repeats: [], blanks: 0,
    }
  }

  /** Seconds into the call */
  private now(): number {
    return this.startedAt ? (performance.now() - this.startedAt) / 1000 : 0
  }

  private problem(text: string) {
    this.results.problems.push(`${Math.floor(this.now())}s: ${text}`)
    this.onChange()
  }

  /**
   * Open the microphone and the audio, and start the ring. Must be called from the press that
   * starts the call (a browser asks for that). For the WebRTC engine it answers the offer that
   * the server needs to open the session. Null = it could not start; the reason is in the results.
   */
  async prepare(): Promise<{ sdp?: string } | null> {
    try {
      this.mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      const audio = new AudioContext({ latencyHint: 'interactive' })
      this.audio = audio
      await audio.resume()
      this.ring = this.startRing(audio)
      const source = URL.createObjectURL(new Blob([VOICE_WORKLETS], { type: 'application/javascript' }))
      try {
        await audio.audioWorklet.addModule(source)
      } finally {
        URL.revokeObjectURL(source)
      }
      // The microphone is listened to here for both engines: it is how the page knows when the caller stopped speaking
      const capture = new AudioWorkletNode(audio, 'voice-capture', { numberOfInputs: 1, numberOfOutputs: 0, processorOptions: { outRate: INPUT_SAMPLE_RATE, chunkSamples: CHUNK_SAMPLES } })
      capture.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => this.heard(e.data.pcm, e.data.rms)
      audio.createMediaStreamSource(this.mic).connect(capture)

      if (this.engine === 'gemini') {
        this.playback = new AudioWorkletNode(audio, 'voice-playback', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { inRate: OUTPUT_SAMPLE_RATE } })
        this.playback.port.onmessage = (e: MessageEvent<{ playing?: boolean }>) => {
          if (typeof e.data.playing === 'boolean') this.herSound(e.data.playing)
        }
        this.playback.connect(audio.destination)
        return {}
      }
      return { sdp: await this.offer() }
    } catch (error) {
      this.finish(error instanceof DOMException && error.name === 'NotAllowedError' ? 'the microphone was not allowed' : `the audio could not start (${error instanceof Error ? error.name : 'unknown'})`, 'page')
      return null
    }
  }

  /**
   * T-212: a soft ring from the press until her first sound, made here (no audio file): two
   * quiet notes for a little under a second, every three seconds.
   */
  private startRing(audio: AudioContext): { stop: () => void } {
    const gain = audio.createGain()
    gain.gain.value = 0
    gain.connect(audio.destination)
    const notes = RING.hertz.map((hertz) => {
      const note = audio.createOscillator()
      note.type = 'sine'
      note.frequency.value = hertz
      note.connect(gain)
      note.start()
      return note
    })
    const once = () => {
      const t = audio.currentTime
      gain.gain.cancelScheduledValues(t)
      gain.gain.setValueAtTime(0, t)
      gain.gain.linearRampToValueAtTime(RING.level, t + 0.05)
      gain.gain.setValueAtTime(RING.level, t + RING.on - 0.1)
      gain.gain.linearRampToValueAtTime(0, t + RING.on)
    }
    once()
    const repeat = setInterval(once, RING.every * 1000)
    let stopped = false
    return {
      stop: () => {
        if (stopped) return
        stopped = true
        clearInterval(repeat)
        try {
          gain.gain.cancelScheduledValues(audio.currentTime)
          gain.gain.setValueAtTime(0, audio.currentTime)
          for (const note of notes) note.stop()
          gain.disconnect()
        } catch {
          /* the audio is already closed */
        }
      },
    }
  }

  /** The call the server opened: connect to it */
  connect(start: CallStart) {
    this.start = start
    this.session = start.session
    this.ticket = start.referee
    Object.assign(this.results, { business: start.business.name, model: start.model, voice: start.voice, guard: start.guard, contact: start.contact, typical: start.typical.map((t) => ({ service: t.service, currency: t.currency, total: t.total, lines: t.lines })) })
    if (this.engine === 'gemini') this.openSocket(start)
    else void this.acceptAnswer(start)
    this.onChange()
  }

  // ---------- Gemini Live: a WebSocket ----------

  private openSocket(start: CallStart) {
    const socket = new WebSocket(liveSocketUrl(start.token ?? ''))
    socket.binaryType = 'arraybuffer'
    const send = (message: unknown) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    }
    this.transport = {
      note: (kind) => send({ realtimeInput: { text: systemNote(kind === 'wrap_up' ? (start.limits.wrapUpNote ?? NOTE_TEXT.wrap_up) : NOTE_TEXT[kind]) } }),
      ask: (note) => send({ realtimeInput: { text: systemNote(note) } }),
      // A turn that is not complete is added to her memory and starts no answer (probed 28 Nov 2026)
      remember: (text) => send({ clientContent: { turns: [{ role: 'user', parts: [{ text: systemNote(text) }] }], turnComplete: false } }),
      answer: (call, response) => send({ toolResponse: { functionResponses: [{ id: call.id, name: call.name, response }] } }),
      microphone: (pcm) => send({ realtimeInput: { audio: { data: toBase64(pcm), mimeType: INPUT_MIME } } }),
      // The caller's sound stops mid-word: the engine is told the stream has ended, or it would wait for a pause that never comes
      mute: () => send({ realtimeInput: { audioStreamEnd: true } }),
      close: () => {
        try {
          socket.close()
        } catch {
          /* already closed */
        }
      },
    }
    // The token carries the whole setup; what is sent here is ignored by the Live API. It still needs a first message.
    socket.onopen = () => send({ setup: { model: `models/${start.model}` } })
    socket.onmessage = (e: MessageEvent<ArrayBuffer | string>) => {
      try {
        this.fromGemini(JSON.parse(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data)) as GeminiMessage)
      } catch {
        this.problem('a message from the Live API could not be read')
      }
    }
    socket.onerror = () => this.problem('the connection reported an error')
    socket.onclose = (e) => this.finish(this.over ? null : `the Live API closed the call (${e.code}${e.reason ? `: ${e.reason}` : ''})`, 'engine')
  }

  private fromGemini(m: GeminiMessage) {
    if (m.setupComplete !== undefined) this.began(true)
    const content = m.serverContent
    if (content) {
      for (const part of content.modelTurn?.parts ?? []) {
        const data = part.inlineData?.data
        // Once her end_call is answered, her goodbye has been said: what follows is not for the caller
        if (!data || this.closing?.afterTool) continue
        if (!this.turnOpen) this.turnBegan()
        this.answered()
        const pcm = fromBase64(data)
        this.playback?.port.postMessage({ pcm }, [pcm])
      }
      if (content.inputTranscription?.text) this.said('caller', content.inputTranscription.text, content.inputTranscription.languageCode)
      if (content.outputTranscription?.text && !this.closing?.afterTool) this.said('her', content.outputTranscription.text)
      if (content.interrupted) {
        this.playback?.port.postMessage({ flush: true })
        this.turnEnded()
      }
      if (content.turnComplete) this.turnEnded()
    }
    for (const call of m.toolCall?.functionCalls ?? []) this.asked({ id: call.id, name: String(call.name ?? ''), args: call.args ?? {} })
    for (const id of m.toolCallCancellation?.ids ?? []) this.cancelled.add(id)
    if (m.usageMetadata) {
      this.results.tokens = addUsage(this.results.tokens, m.usageMetadata)
      if (typeof m.usageMetadata.promptTokenCount === 'number') this.results.contexts.push(m.usageMetadata.promptTokenCount)
    }
    if (m.goAway) this.problem(`the Live API said the connection will close soon (${m.goAway.timeLeft ?? 'no time given'})`)
    this.onChange()
  }

  // ---------- OpenAI GPT-Live: WebRTC ----------

  /** The offer the server needs to open the session: a peer connection with the microphone and the events channel */
  private async offer(): Promise<string> {
    const peer = new RTCPeerConnection()
    this.peer = peer
    for (const track of this.mic!.getAudioTracks()) peer.addTrack(track, this.mic!)
    peer.ontrack = (e) => this.herTrack(e.streams[0] ?? new MediaStream([e.track]))
    // The events channel is made before the offer, as OpenAI's guide asks
    const channel = peer.createDataChannel('oai-events')
    let n = 0
    const send = (event: Record<string, unknown>) => {
      if (channel.readyState === 'open') channel.send(JSON.stringify({ event_id: `evt_${++n}`, ...event }))
    }
    const speak = (content: string) => send({ type: 'session.commentary.append', delegation_id: null, content })
    this.transport = {
      note: (kind) => {
        // She opens by herself (the session was told the call had connected). The rest are said or kept as context.
        if (kind === 'silent') speak(SILENT_SAY)
        else if (kind === 'wrap_up') send({ type: 'session.thinking.append', delegation_id: null, content: systemNote(WRAP_UP_NOTE) })
      },
      ask: (_note, say) => speak(say),
      remember: (text) => send({ type: 'session.thinking.append', delegation_id: null, content: systemNote(text) }),
      answer: (call, response, more) => {
        send({ type: 'response.item.create', item: { type: 'function_call_output', call_id: call.id, output: JSON.stringify(response) } })
        // The backend carries on only once every answer it is waiting for has been given
        if (!more) send({ type: 'response.create' })
      },
      mute: () => send({ type: 'session.input_audio.mute' }),
      close: () => {
        send({ type: 'session.close' })
        if (this.herPlayer) this.herPlayer.muted = true
        // The session is asked to close (that is what stops its charge); the connection is dropped a moment later either way
        setTimeout(() => peer.close(), 250)
      },
    }
    channel.onmessage = (e: MessageEvent<string>) => {
      try {
        this.fromOpenAi(JSON.parse(e.data) as Record<string, unknown>)
      } catch {
        this.problem('an event from the engine could not be read')
      }
    }
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'failed' || peer.connectionState === 'closed') this.finish(this.over ? null : `the connection ${peer.connectionState}`, 'engine')
    }
    await peer.setLocalDescription(await peer.createOffer())
    // Wait for the connection candidates to be gathered (ten seconds at most), then send the whole offer
    if (peer.iceGatheringState !== 'complete') {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 10_000)
        peer.addEventListener('icegatheringstatechange', () => {
          if (peer.iceGatheringState === 'complete') {
            clearTimeout(timer)
            resolve()
          }
        })
      })
    }
    return peer.localDescription?.sdp ?? ''
  }

  private async acceptAnswer(start: CallStart) {
    try {
      await this.peer?.setRemoteDescription({ type: 'answer', sdp: start.sdp ?? '' })
    } catch (error) {
      this.finish(`the call's answer could not be used (${error instanceof Error ? error.name : 'unknown'})`, 'page')
    }
  }

  /** Her voice arrives on a media track: it is played, and listened to for when she starts and stops */
  private herTrack(stream: MediaStream) {
    const player = new Audio()
    this.herPlayer = player
    player.srcObject = stream
    player.autoplay = true
    void player.play().catch(() => this.problem('the browser would not play her voice'))
    if (!this.audio) return
    const analyser = this.audio.createAnalyser()
    analyser.fftSize = 1024
    this.audio.createMediaStreamSource(stream).connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    const watch = setInterval(() => {
      if (this.over) return clearInterval(watch)
      analyser.getFloatTimeDomainData(samples)
      let sum = 0
      for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!
      const loud = Math.sqrt(sum / samples.length) > HER_FLOOR
      if (loud) {
        this.herQuietSince = 0
        if (!this.turnOpen) this.turnBegan()
        this.answered()
        this.herSound(true)
      } else if (this.herPlaying) {
        if (!this.herQuietSince) this.herQuietSince = performance.now()
        else if (performance.now() - this.herQuietSince > HER_QUIET_MS) {
          this.herSound(false)
          this.turnEnded()
          this.onChange()
        }
      }
    }, 20)
  }

  private fromOpenAi(m: Record<string, unknown>) {
    const type = String(m.type ?? '')
    if (type === 'session.started') this.began(false)
    else if (type === 'session.input_transcript.delta' && typeof m.delta === 'string') this.said('caller', m.delta)
    else if (type === 'session.output_transcript.delta' && typeof m.delta === 'string') this.said('her', m.delta)
    // The voice model handed work to the backend: counted, so that a call in which it never did is plain to see
    else if (type === 'session.delegation.created') this.results.delegations += 1
    else if (type === 'session.usage.updated' || type === 'session.closed') {
      const seconds = (m.usage as { seconds?: unknown } | undefined)?.seconds
      if (typeof seconds === 'number') this.results.minutes = { ...this.results.minutes, seconds }
      if (type === 'session.closed') this.finish(this.over ? null : `the engine closed the call (${String(m.reason ?? 'no reason given')})`, 'engine')
    } else if (type === 'response.event') {
      // The backend model's own events come wrapped: its tool calls, and what each of its answers used
      const event = (m.event ?? {}) as { type?: string; item?: { type?: string; call_id?: string; name?: string; arguments?: string }; response?: { usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } } } }
      if (event.type === 'response.output_item.done' && event.item?.type === 'function_call') {
        let args: unknown = {}
        try {
          args = JSON.parse(event.item.arguments || '{}')
        } catch {
          this.problem(`${event.item.name ?? 'a tool'} was called with arguments that could not be read`)
        }
        this.asked({ id: event.item.call_id, name: String(event.item.name ?? ''), args })
      } else if (event.type === 'response.completed' && event.response?.usage) {
        const used = event.response.usage
        this.results.minutes = { ...this.results.minutes, backendIn: this.results.minutes.backendIn + (used.input_tokens ?? 0), backendCachedIn: this.results.minutes.backendCachedIn + (used.input_tokens_details?.cached_tokens ?? 0), backendOut: this.results.minutes.backendOut + (used.output_tokens ?? 0) }
      }
    } else if (type === 'error') {
      const code = String((m.error as { code?: unknown } | undefined)?.code ?? m.code ?? 'no code')
      this.results.engineErrors.push(code)
      this.problem(`the engine reported an error (${code})`)
    }
    this.onChange()
  }

  // ---------- the call, the same for both engines ----------

  /** The engine says the call is open */
  private began(tellHer: boolean) {
    if (this.ready) return
    this.ready = true
    this.startedAt = performance.now()
    this.results.status = 'live'
    this.ticker = setInterval(() => this.tick(), 250)
    // She opens the call: an engine that waits to be spoken to is told the call has connected
    if (tellHer) this.transport?.note('connected')
    // T-219: the limits are the server's (the website's demo call is two minutes); the usual ones when it says nothing
    const callSeconds = this.start?.limits.callSeconds ?? CALL_LIMIT_SECONDS
    const wrapUpSeconds = this.start?.limits.wrapUpSeconds ?? WRAP_UP_SECONDS
    this.timers.push(setTimeout(() => this.transport?.note('wrap_up'), wrapUpSeconds * 1000))
    this.timers.push(setTimeout(() => this.finish(`the ${callSeconds / 60}-minute limit`, 'time_limit'), callSeconds * 1000))
    this.onChange()
  }

  /** Four times a second: the clock, the referee's turn, her notes, and silence */
  private tick() {
    this.results.seconds = this.now()
    const limits = this.start?.limits
    if (!limits || this.over || this.closing) return this.onChange()
    const at = performance.now()

    // The caller's words go to the referee once they pause, or every few seconds if they do not
    // T-214: it is shown WHOLE sentences. A pause is the caller's voice AND their words both quiet (a gap between two
    // pieces of the transcript is not a pause); a caller who never pauses is read sentence by sentence as each ends.
    if (this.unjudged.trim()) {
      const paused = at - this.lastWordAt >= limits.refereeQuietMs && (this.lastVoiceAt === null || at - this.lastVoiceAt >= limits.refereeQuietMs)
      if (paused) this.judge()
      else if (at - this.unjudgedSince >= limits.refereeEveryMs) this.judge(at - this.unjudgedSince >= limits.refereeEveryMs * 2 ? 'all' : 'sentences')
    }

    // A real call sends its transcript so far every few seconds: its sign of life, and what is kept if the page is closed
    if (this.routes.progress && this.session && at - this.reportedAt >= PROGRESS_EVERY_MS) {
      this.reportedAt = at
      void fetch(this.routes.progress, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ session: this.session, transcript: this.results.transcript }) }).catch(() => undefined)
    }

    // Her memory of the call is trimmed as it goes on. What her tools answered is put back, quietly, once a minute.
    if (this.soFar && !this.herPlaying && this.waiting === 0 && at - this.remindedAt > REMIND_EVERY_MS) {
      this.remindedAt = at
      this.transport?.remember(`for your notes, so far in this call: ${this.soFar}`)
    }

    // T-215: silence is real silence, counted from the END of what she last said: the caller's last sound or word,
    // the end of her voice and the end of her last tool all start the count again, and it is never counted while
    // she is speaking, while a tool runs, or while the caller is muted (turn-rules `silenceDue`)
    if (this.results.muted) {
      // muted on purpose: that is not silence
    } else if (this.askedAt === null) {
      if (silenceDue({ now: at, startedAt: this.startedAt, lastVoiceAt: this.lastVoiceAt, lastWordAt: this.lastWordAt, lastTurnAt: this.lastTurnAt, herStoppedAt: this.herStoppedAt, toolEndedAt: this.toolEndedAt, herPlaying: this.herPlaying, waiting: this.waiting, muted: false }, limits.silenceAskSeconds * 1000)) {
        this.askedAt = at
        this.transport?.note('silent')
      }
    } else if (this.lastVoiceAt !== null && this.lastVoiceAt > this.askedAt) {
      // the caller spoke: there is someone there
      this.askedAt = null
    } else if (this.lastWordAt > this.askedAt) {
      // the caller's words arrived, though the page heard no sound loud enough: there is someone there
      this.askedAt = null
    } else if (!this.herPlaying && this.waiting === 0 && at - Math.max(this.askedAt, this.herStoppedAt, this.toolEndedAt) >= limits.silenceEndSeconds * 1000) {
      // still nobody: the page ends the call. Silence is not a strike.
      this.endCall('silence', 'silent', true)
    }
    this.onChange()
  }

  /** T-220: cards that arrived while she was speaking, kept back until she stops (card-hold.ts) */
  private cardHold = new CardHold<{ at: number; card: CallCard }>((entry) => {
    this.results.cards = [...(this.results.cards ?? []), { ...entry, shownAt: this.now() }]
    this.onChange()
  })

  /** Her voice started or stopped being heard */
  private herSound(playing: boolean) {
    this.results.speaking = playing
    if (playing === this.herPlaying) return
    this.herPlaying = playing
    if (playing) {
      // The ring is over the moment she is heard
      this.ring?.stop()
      this.closingLineStarted()
    } else {
      this.herStoppedAt = performance.now()
      // T-220: she has stopped: a card that was waiting for her to finish is shown now
      this.timers.push(setTimeout(() => !this.herPlaying && this.cardHold.turnEnded(), CARD_SETTLE_MS))
      // Her closing line has finished before its two seconds were up: the page disconnects now
      if (this.closing?.lineStartedAt != null) this.timers.push(setTimeout(() => !this.herPlaying && this.disconnect(), 250))
    }
  }

  /** A piece of the microphone: sent up when the engine takes it from here, and listened to for the caller's voice */
  private heard(pcm: ArrayBuffer, rms: number) {
    // Once an ending has begun the microphone is closed: nothing the caller says is sent, heard or counted
    if (!this.ready || this.over || !this.micOpen) return
    this.transport?.microphone?.(pcm)
    const loud = rms > Math.max(VOICE_FLOOR, this.noise * 3)
    if (loud) {
      this.loudRun += 1
      if (this.loudRun >= VOICE_RUN) {
        this.voiceNow = true
        this.lastVoiceAt = performance.now()
      }
    } else {
      this.loudRun = 0
      this.voiceNow = false
      // the room's own noise, followed slowly
      this.noise = this.noise * 0.95 + rms * 0.05
    }
  }

  /** Her first sound of a turn */
  private turnBegan() {
    const at = performance.now()
    this.ring?.stop()
    this.turnOpen = true
    // Only the caller's sound since her last turn began counts: before that, she has already answered it
    const spoke = this.lastVoiceAt !== null && this.lastVoiceAt > this.lastTurnAt ? this.lastVoiceAt : null
    const waited = spoke === null ? null : Math.max(0, at - spoke)
    // Tools she ran before saying anything are inside this turn's delay: its first words are the answer
    this.results.turns.push({ n: this.results.turns.length + 1, at: this.now(), ms: waited, answerMs: this.waitedFor.length > 0 ? waited : null, tools: this.waitedFor, overlapped: this.voiceNow })
    this.spokeAt.push(spoke)
    this.waitedFor = []
    this.lastTurnAt = at
    // She is answering: what the caller said before it goes to the referee now
    if (this.unjudged.trim()) this.judge()
    this.closingLineStarted()
  }

  /** Her sound after a tool has answered: the turn that was waiting for it has its answer */
  private answered() {
    if (this.answerDue === null || this.waiting > 0) return
    const turn = this.results.turns[this.answerDue]
    const spoke = this.spokeAt[this.answerDue] ?? null
    if (turn && spoke !== null) turn.answerMs = Math.max(0, performance.now() - spoke)
    this.answerDue = null
  }

  private turnEnded() {
    this.turnOpen = false
    this.newLine = true
    // T-212 (A4): if what she has just said is a final goodbye, the call ends, whether or not a tool or a label arrived
    const last = this.results.transcript[this.results.transcript.length - 1]
    // T-226: her line telling the caller to hang up and call the emergency number ends the call, on any engine, tool or none
    if (!this.closing && !this.over && last?.who === 'her' && isEmergencyLine(last.text, this.start?.business.emergency)) this.endCall('her_emergency', 'emergency', false)
    if (!this.closing && !this.over && this.waiting === 0 && last?.who === 'her' && isFinalGoodbye(last.text)) this.endCall('her_goodbye', 'finished', false)
    this.readForRepeats()
  }

  /**
   * T-215: has she just asked again what she had already asked, with no answer in between? It is
   * counted, and she is told, quietly (it starts no answer), not to ask it again and to wait.
   */
  private readForRepeats() {
    const transcript = this.results.transcript
    for (let i = Math.max(this.repeatsReadTo, 1); i < transcript.length; i++) {
      const entry = transcript[i]!
      if (entry.who !== 'her') continue
      const before = transcript.slice(0, i)
      const callerSaid = [...before].reverse().find((e) => e.who === 'caller')?.text ?? ''
      const again = repeatedQuestion(before, entry.text, ASKED_AGAIN.test(callerSaid))
      if (!again) continue
      this.results.repeats = [...(this.results.repeats ?? []), { at: entry.at, text: again }]
      if (!this.closing && !this.over) this.transport?.remember(`for your notes: you have now asked "${again.replace(/"/g, '')}" more than once. Do not ask it again. Wait for the caller to speak.`)
    }
    this.repeatsReadTo = transcript.length
  }

  /**
   * A piece of what one side said, as the engine heard it. T-215: a line is kept only once it holds
   * a word. What is not speech (the engine declining to answer a noise: dots, a marker of silence)
   * is never a line of the transcript: it is not shown, not saved, not judged, only counted.
   */
  private said(who: 'caller' | 'her', piece: string, heardAs?: string) {
    // What she says after a price must be its own line: the price check reads her words by when they began
    const carriesOn = this.line !== null && this.line.who === who && !(who === 'her' && this.newLine)
    if (!carriesOn) {
      this.closeLine()
      this.line = { who, raw: '', entry: null }
    }
    const line = this.line!
    line.raw += piece
    // T-220: the caller's words without the recogniser's spoken punctuation ("{comma}")
    const text = who === 'her' ? spokenText(line.raw) : heardText(line.raw)
    if (hasWords(text)) {
      if (line.entry) line.entry.text = text
      else {
        line.entry = { who, at: this.now(), text }
        this.results.transcript.push(line.entry)
      }
    }
    if (who === 'her') this.newLine = false
    else if (this.micOpen && hasWords(piece)) {
      if (!this.unjudged) this.unjudgedSince = performance.now()
      this.unjudged += piece
      const foreign = !sameLanguage(heardAs, this.start?.business.locale ?? 'en')
      this.unjudgedForeign = this.unjudgedForeign === null ? foreign : this.unjudgedForeign && foreign
      this.lastWordAt = performance.now()
    }
  }

  /** The line being heard is over. One of hers that never held a word was not speech: counted, and gone. */
  private closeLine() {
    if (this.line && this.line.who === 'her' && !this.line.entry && this.line.raw.trim()) this.results.blanks = (this.results.blanks ?? 0) + 1
    this.line = null
  }

  // ---------- the referee ----------

  /** Send the caller's latest words to the referee. It runs beside the call: nothing waits for it. */
  private judge(how: 'pause' | 'sentences' | 'all' = 'pause') {
    let said = this.unjudged
    const foreign = this.unjudgedForeign === true
    if (how === 'sentences') {
      // talking without a pause: only the sentences that have finished; the one being said waits for its end
      const parts = wholeSentences(said)
      if (!parts.ready) return
      said = parts.ready
      this.unjudged = parts.rest
      this.unjudgedSince = performance.now()
    } else {
      this.unjudged = ''
      this.unjudgedForeign = null
    }
    const turn = said.replace(/\s+/g, ' ').trim()
    if (!turn || this.closing || this.over) return
    // What came before, for context: the last few lines of the call, without the words being judged
    const earlier = this.results.transcript.slice(-(this.start?.limits.refereeContextTurns ?? 4) - 1, -1).map((e) => ({ who: e.who, text: e.text.trim() }))
    // T-215: the rules are told whether one of her tools is running (a price or a booking is in progress)
    const busy = this.waiting > 0
    this.judging = this.judging.then(() => this.judgeOne(turn, earlier, busy, foreign))
  }

  private async judgeOne(turn: string, earlier: Array<{ who: 'caller' | 'her'; text: string }>, busy = false, foreign = false) {
    const began = performance.now()
    const allowed = this.start?.limits.refereeTimeoutMs ?? 2000
    let label: RefereeLabel | null = null
    let action: RefereeAction = { kind: 'none' }
    let usd: number | null = null
    try {
      const response = await fetch(this.routes.referee, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket: this.ticket, turn, earlier, busy, foreign }), signal: AbortSignal.timeout(allowed + 500) })
      const json = (await response.json().catch(() => null)) as { label?: RefereeLabel | null; action?: RefereeAction; ticket?: string; usd?: number | null; guard?: { blocked: boolean; blockedUntil: number | null; strikes: number; recorded: boolean } } | null
      if (response.ok && json) {
        // The ticket holds the call's counts: the next turn must carry the newest one
        if (json.ticket) this.ticket = json.ticket
        label = json.label ?? null
        action = json.action ?? { kind: 'none' }
        usd = json.usd ?? null
        if (json.guard && this.results.guard) this.results.guard = { ...this.results.guard, blocked: json.guard.blocked, blockedUntil: json.guard.blockedUntil, strikes: json.guard.strikes, unavailable: !json.guard.recorded }
      }
    } catch {
      /* the referee failed or was slow: no label, and the call carries on untouched */
    }
    const ms = Math.round(performance.now() - began)
    this.results.referee.push({ at: this.now(), turn, label, action: action.kind, ms, usd })
    if (this.over || this.closing) return this.onChange()
    if (action.kind === 'end') this.endCall('referee', action.reason, true)
    else if (action.kind === 'warn' || action.kind === 'steer' || action.kind === 'check') this.prompt(action.kind)
    this.onChange()
  }

  /**
   * The referee asks for a warning, a steer, or (T-215) a check that the caller is really finished.
   * She is told to give the first two by herself and usually has by now, so the page waits a moment
   * for her own words and asks only if they were not it: otherwise the caller hears it twice. For a
   * check, anything she has said since is her own answer to the caller, and nothing more is asked.
   */
  private prompt(kind: 'warn' | 'steer' | 'check') {
    const since = this.results.transcript.length
    this.timers.push(
      setTimeout(() => {
        if (this.closing || this.over) return
        if (kind === 'check') {
          const spokeSince = this.results.transcript.slice(since).some((e) => e.who === 'her')
          if (spokeSince || this.herPlaying || this.turnOpen || this.waiting > 0) return
          return this.transport?.ask(CHECK_NOTE, CHECK_SAY)
        }
        const hers = this.results.transcript.slice(Math.max(0, since - 1)).filter((e) => e.who === 'her').map((e) => e.text).join(' ')
        if ((kind === 'warn' ? ALREADY_WARNED : ALREADY_STEERED).test(hers)) return
        this.transport?.ask(kind === 'warn' ? WARN_NOTE : STEER_NOTE, kind === 'warn' ? WARN_SAY : STEER_SAY)
      }, 1200)
    )
  }

  // ---------- her tools ----------

  /** She called a tool: they are run one at a time, in the order she asked */
  private asked(call: HerCall) {
    this.waiting += 1
    this.queue = this.queue.then(() => this.tool(call))
  }

  /** One of her tool calls: passed to our server with the call's session, and the answer passed back */
  private async tool(call: HerCall) {
    const at = this.now()
    const began = performance.now()
    const args = call.args ?? {}
    let record: ToolRecord
    let end: EndReason | undefined
    try {
      const response = await fetch(this.routes.tool, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: this.session, name: call.name, args }) })
      const json = (await response.json().catch(() => null)) as {
        ok?: boolean; response?: unknown; session?: string; wouldDo?: string; engine?: EngineFigures; card?: CallCard
        contact?: CallContact; end?: EndReason; guard?: { blocked: boolean; blockedUntil: number | null; strikes: number; recorded: boolean }; error?: { message?: string }
      } | null
      const took = Math.round(performance.now() - began)
      if (json && typeof json.ok === 'boolean') {
        record = { at, name: call.name, args, ok: json.ok, response: json.response, ms: took, wouldDo: json.wouldDo, engine: json.engine }
        // The server hands back a newer session when the call's own state changed: the next tool call must carry it
        if (json.session) this.session = json.session
        if (json.session) this.remindedAt = performance.now()
        // T-220: a card that arrives while she is speaking waits for her to finish: the screen never changes mid-sentence
        if (json.card) this.cardHold.arrive({ at, card: json.card }, this.herPlaying)
        if (json.contact) {
          const field = String((args as { field?: unknown }).field ?? '')
          this.results.corrected.push({ at, field, value: String((json.contact as unknown as Record<string, string | null>)[field] ?? '') })
          this.results.contact = json.contact
        }
        // What her tools have answered so far: kept, to be put back in her memory as the call's old turns are trimmed
        const soFar = (json.response as { callSoFar?: unknown } | undefined)?.callSoFar
        if (soFar) this.soFar = JSON.stringify(soFar)
        if (json.guard && this.results.guard) this.results.guard = { ...this.results.guard, blocked: json.guard.blocked, blockedUntil: json.guard.blockedUntil, strikes: json.guard.strikes, unavailable: !json.guard.recorded }
        end = json.end
      } else record = { at, name: call.name, args, ok: false, response: { error: json?.error?.message ?? `The tool route answered ${response.status}.` }, ms: took }
    } catch {
      record = { at, name: call.name, args, ok: false, response: { error: 'The tool could not be reached.' }, ms: Math.round(performance.now() - began) }
    }
    this.results.tools.push(record)
    // If she has already said something since the caller last spoke ("one moment"), the tool belongs to that turn,
    // and the turn's answer is her next sound. Otherwise it is inside the wait for her next turn.
    const current = this.results.turns.length - 1
    if (current >= 0 && (this.lastVoiceAt === null || this.lastVoiceAt <= this.lastTurnAt)) {
      this.results.turns[current]!.tools = [...this.results.turns[current]!.tools, call.name]
      this.answerDue = current
    } else this.waitedFor.push(call.name)
    this.newLine = true
    this.waiting -= 1
    this.toolEndedAt = performance.now()
    if (call.id && this.cancelled.has(call.id)) this.problem(`${call.name} was cancelled by the engine before its answer was sent`)
    else this.transport?.answer(call, record.response, this.waiting > 0)
    // Her own end_call is a second way to the same ending. Her goodbye came before it.
    if (end) this.endCall('her_end_call', end, false)
    this.onChange()
  }

  // ---------- how a call ends ----------

  /**
   * End the call. The same for every trigger: the microphone is closed first; she is asked for
   * one closing line (`askLine`), unless she is already speaking, in which case what she is
   * saying is that line; and the page disconnects on the deadline, whatever either side is doing.
   */
  private endCall(trigger: Ending['trigger'], reason: EndReason, askLine: boolean) {
    if (this.closing || this.over) return
    const limits = this.start?.limits
    // T-226: an emergency's line must be heard whole: it has longer, counted from now
    const emergency = reason === 'emergency'
    const emergencyMs = (limits?.emergencyLineSeconds ?? 9) * 1000
    const startWithin = emergency ? emergencyMs : (limits?.closingStartSeconds ?? 2) * 1000
    const lineLasts = emergency ? 0 : (limits?.closingLineSeconds ?? 2) * 1000
    const at = performance.now()
    this.results.endReason = reason
    this.results.ending = { trigger, reason, at: this.now(), disconnectedAt: null, closingLineHeard: false }

    // 1. Nothing more of the caller is sent: they cannot talk the call open
    this.closeMicrophone()

    // 2. Her one closing line. If she is speaking now (her own goodbye, or the tail of an answer), that is the line.
    const speaking = this.herPlaying || (this.turnOpen && at - this.lastTurnAt < 1500)
    const numbers = this.start?.business.emergency
    // T-226: in an emergency the caller must hear the line. Whatever set the ending off (the referee, or her end_call
    // before she said it), she is asked for it unless she has already said it since the caller last spoke.
    const lineSaid = emergency && (trigger === 'her_emergency' || this.saidSinceCaller().some((text) => isEmergencyLine(text, numbers)))
    const askEmergency = emergency && !lineSaid
    this.closing = { lineStartedAt: null, afterTool: trigger === 'her_end_call' && !askEmergency, lineMs: emergency ? emergencyMs : lineLasts }
    if (askEmergency) this.transport?.ask(numbers ? emergencyNote(numbers) : CLOSING_NOTE.emergency, numbers ? emergencySay(numbers) : CLOSING_SAY.emergency)
    else if (speaking) this.closingLineStarted()
    else if (askLine) this.transport?.ask(CLOSING_NOTE[reason], CLOSING_SAY[reason])
    // (her goodbye or her end_call with nothing sounding now: her line is already over)
    else this.timers.push(setTimeout(() => this.disconnect(), 300))

    // 3. The deadlines: she has `startWithin` to begin the line, and the line has `lineLasts`
    this.timers.push(setTimeout(() => (emergency || this.closing?.lineStartedAt == null) && this.disconnect(), startWithin))
    this.timers.push(setTimeout(() => this.disconnect(), startWithin + lineLasts))
    this.onChange()
  }

  /** T-226: what she has said since the caller last spoke, line by line */
  private saidSinceCaller(): string[] {
    const out: string[] = []
    for (let i = this.results.transcript.length - 1; i >= 0; i--) {
      const entry = this.results.transcript[i]!
      if (entry.who === 'caller') break
      out.push(entry.text)
    }
    return out
  }

  /** Her closing line has started (or was already being said): the page disconnects two seconds on, or sooner if it finishes */
  private closingLineStarted() {
    if (!this.closing || this.closing.lineStartedAt !== null) return
    this.closing.lineStartedAt = performance.now()
    if (this.results.ending) this.results.ending.closingLineHeard = true
    this.timers.push(setTimeout(() => this.disconnect(), this.closing.lineMs))
  }

  /** Stop sending, hearing and counting the caller */
  private closeMicrophone() {
    this.micOpen = false
    this.voiceNow = false
    this.unjudged = ''
    this.unjudgedForeign = null
    this.mic?.getAudioTracks().forEach((track) => {
      track.enabled = false
    })
    this.transport?.mute?.()
  }

  private disconnect() {
    if (this.over) return
    const ending = this.results.ending
    this.finish(ending ? `the page ended the call (${ending.reason ?? 'no reason'}), set off by ${ending.trigger.replace(/_/g, ' ')}` : 'the page ended the call', ending?.trigger ?? 'page')
  }

  /** End the call from the page's button */
  end(because = 'ended on the page') {
    this.finish(because, 'end_button')
  }

  /** T-214: Mute. While muted nothing the caller says is sent, heard or counted; silence is not counted against them either. */
  setMuted(muted: boolean) {
    if (this.over || this.closing) return
    this.results.muted = muted
    this.micOpen = !muted
    this.voiceNow = false
    this.mic?.getAudioTracks().forEach((track) => {
      track.enabled = !muted
    })
    // unmuting is a sound of life: the silence timers start again from here
    this.lastVoiceAt = performance.now()
    this.askedAt = null
    this.onChange()
  }

  /**
   * T-214: the caller tapped a free time on the screen. It is booked through her own tool route
   * (the same as saying it), and she is told, so that she confirms it aloud in one line.
   */
  async pick(slot: string, kind: string): Promise<boolean> {
    if (this.over || this.closing) return false
    this.waiting += 1
    let ok = false
    try {
      const response = await fetch(this.routes.tool, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: this.session, name: 'book_time', args: { slot, kind } }) })
      const json = (await response.json().catch(() => null)) as { ok?: boolean; response?: { when?: string; error?: string }; session?: string; card?: CallCard } | null
      if (json?.session) this.session = json.session
      ok = json?.ok === true
      if (json?.card) this.results.cards = [...(this.results.cards ?? []).filter((c) => c.card.type !== 'times'), { at: this.now(), card: json.card }]
      this.results.tools.push({ at: this.now(), name: 'book_time', args: { slot, kind, tapped: true }, ok, response: json?.response, ms: 0 })
      const when = json?.response?.when
      if (ok && when) this.transport?.ask(`the caller tapped a time on their screen and it is booked: ${when}. Say that it is booked, with the time, in one line, and ask if there is anything else.`, `That's booked for ${when}. Is there anything else?`)
      else this.transport?.ask('the caller tapped a time on their screen, and it has just been taken. Say so in one line and offer the other times.', 'That time has just been taken. Would another one suit you?')
    } catch {
      /* the tap did nothing: the times stay on the screen */
    } finally {
      this.waiting -= 1
      this.onChange()
    }
    return ok
  }

  /** A real call says how it ended: once, in a message that still goes when the page is being closed */
  private report() {
    if (!this.routes.progress || !this.session || this.endReported) return
    this.endReported = true
    // T-220: with when each card came up on the screen, for the platform's own record of the call
    const cards = (this.results.cards ?? []).map((c) => ({ type: c.card.type, ...(c.card.type === 'done' && { title: c.card.title }), at: c.at, shownAt: c.shownAt ?? c.at }))
    const body = JSON.stringify({ session: this.session, transcript: this.results.transcript, end: { cards, reason: this.results.endReason ?? this.results.ending?.trigger ?? 'ended', seconds: this.results.seconds, tokens: this.results.tokens, minutes: this.results.minutes, quality: { repeats: (this.results.repeats ?? []).length, blanks: this.results.blanks ?? 0, trigger: this.results.ending?.trigger ?? null } } })
    try {
      if (!navigator.sendBeacon?.(this.routes.progress, new Blob([body], { type: 'text/plain' }))) void fetch(this.routes.progress, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body, keepalive: true }).catch(() => undefined)
    } catch {
      void fetch(this.routes.progress, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body, keepalive: true }).catch(() => undefined)
    }
  }

  private finish(because: string | null, trigger: Ending['trigger']) {
    if (this.results.status === 'ended') return
    this.over = true
    if (this.startedAt) this.results.seconds = this.now()
    this.results.status = 'ended'
    this.results.endedBecause = because ?? this.results.endedBecause ?? 'ended'
    // Every call has an ending on record: what set it off, and when the page let go
    this.results.ending = this.results.ending ? { ...this.results.ending, disconnectedAt: this.now() } : { trigger, reason: null, at: this.now(), disconnectedAt: this.now(), closingLineHeard: false }
    this.ring?.stop()
    for (const timer of this.timers) clearTimeout(timer)
    if (this.ticker) clearInterval(this.ticker)
    this.transport?.close()
    this.mic?.getTracks().forEach((track) => track.stop())
    void this.audio?.close().catch(() => undefined)
    this.closeLine()
    this.report()
    this.onChange()
  }
}
