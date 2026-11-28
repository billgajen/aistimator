/**
 * T-214: hearing a voice before choosing it. Browser only.
 *
 * A preview is the real engine saying one line in that voice: the server mints a token locked to a
 * session with no tools, no microphone is opened, and the connection closes when the line ends (or
 * after a few seconds, whatever happens). Nothing is recorded and no minutes are used.
 */
import { OUTPUT_SAMPLE_RATE, liveSocketUrl } from './config'
import { VOICE_WORKLETS } from './worklets'

const fromBase64 = (data: string): ArrayBuffer => {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length + (binary.length % 2))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

/** Play the line. Resolves when it has been said (true) or could not be (false). Must be called from a press. */
export async function playVoicePreview(start: { token: string; model: string }, withinMs = 12_000): Promise<boolean> {
  const audio = new AudioContext({ latencyHint: 'interactive' })
  let socket: WebSocket | null = null
  try {
    await audio.resume()
    const source = URL.createObjectURL(new Blob([VOICE_WORKLETS], { type: 'application/javascript' }))
    try {
      await audio.audioWorklet.addModule(source)
    } finally {
      URL.revokeObjectURL(source)
    }
    const playback = new AudioWorkletNode(audio, 'voice-playback', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { inRate: OUTPUT_SAMPLE_RATE } })
    playback.connect(audio.destination)
    return await new Promise<boolean>((resolve) => {
      let heard = false
      let turnOver = false
      const finish = (ok: boolean) => {
        clearTimeout(limit)
        resolve(ok)
      }
      const limit = setTimeout(() => finish(heard), withinMs)
      // when the engine has finished the line AND the last of it has been played, it is over
      playback.port.onmessage = (e: MessageEvent<{ playing?: boolean }>) => {
        if (e.data.playing === false && turnOver) finish(true)
      }
      socket = new WebSocket(liveSocketUrl(start.token))
      socket.binaryType = 'arraybuffer'
      socket.onopen = () => socket?.send(JSON.stringify({ setup: { model: `models/${start.model}` } }))
      socket.onmessage = (e: MessageEvent<ArrayBuffer | string>) => {
        const m = JSON.parse(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data)) as { setupComplete?: unknown; serverContent?: { modelTurn?: { parts?: Array<{ inlineData?: { data?: string } }> }; turnComplete?: boolean } }
        if (m.setupComplete !== undefined) socket?.send(JSON.stringify({ realtimeInput: { text: '[System note: say your line now.]' } }))
        for (const part of m.serverContent?.modelTurn?.parts ?? []) {
          if (!part.inlineData?.data) continue
          heard = true
          const pcm = fromBase64(part.inlineData.data)
          playback.port.postMessage({ pcm }, [pcm])
        }
        if (m.serverContent?.turnComplete) {
          turnOver = true
          // a short line may already have been played out
          setTimeout(() => finish(heard), 4_000)
        }
      }
      socket.onerror = () => finish(heard)
      socket.onclose = () => !turnOver && finish(heard)
    })
  } catch {
    return false
  } finally {
    try {
      ;(socket as WebSocket | null)?.close()
    } catch {
      /* already closed */
    }
    void audio.close().catch(() => undefined)
  }
}
