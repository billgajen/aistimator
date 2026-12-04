/**
 * T-229: GET /phone/stream, the WebSocket Twilio opens for a call that Murph answers (Media
 * Streams, `<Connect><Stream>` in the web app's TwiML). Twilio's messages are read here and handed
 * to the call (call.ts); what goes back is her voice, and `clear` when the caller speaks over her.
 *
 * Who may open it: anyone can knock, but nothing happens until the stream's `start` message
 * carries a ticket the web app signed for this call minutes before (it is checked there, not here:
 * the worker holds no key for it). A stream with no good ticket is closed and costs nothing.
 *
 * Sound is never written anywhere. Nothing of the caller is logged.
 */
import type { Env } from '../index'
import { PhoneCall, type EngineSocket } from './call'

interface TwilioMessage {
  event?: string
  start?: { streamSid?: string; customParameters?: Record<string, string> }
  media?: { track?: string; payload?: string }
  streamSid?: string
}

const asText = (data: unknown): string => (typeof data === 'string' ? data : data instanceof ArrayBuffer ? new TextDecoder().decode(data) : '')

/** Open a WebSocket to the engine from the worker (an outgoing WebSocket is a fetch with Upgrade) */
async function openEngine(url: string, on: { message(text: string): void; close(code: number, reason: string): void }): Promise<EngineSocket | null> {
  try {
    const response = await fetch(url.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:'), { headers: { Upgrade: 'websocket' } })
    const socket = response.webSocket
    if (!socket) return null
    socket.accept()
    socket.addEventListener('message', (event) => on.message(asText(event.data)))
    socket.addEventListener('close', (event) => on.close(event.code, event.reason))
    socket.addEventListener('error', () => on.close(1011, 'error'))
    return {
      send: (text) => socket.send(text),
      close: () => {
        try {
          socket.close(1000, 'call ended')
        } catch {
          /* already closed */
        }
      },
    }
  } catch {
    return null
  }
}

/** Where the engine is opened: the Live API, or (local checks only, never in production) a stand-in */
export function engineUrlFor(env: Pick<Env, 'ENVIRONMENT' | 'GEMINI_LIVE_URL'>): ((token: string) => string) | undefined {
  const standIn = env.ENVIRONMENT !== 'production' ? env.GEMINI_LIVE_URL?.trim() : ''
  return standIn ? (token) => `${standIn}?access_token=${encodeURIComponent(token)}` : undefined
}

export function handlePhoneStream(request: Request, env: Env, ctx?: ExecutionContext): Response {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
  const appUrl = (env.APP_URL || '').replace(/\/+$/, '')
  if (!appUrl) return new Response('Not set up', { status: 503 })
  const pair = new WebSocketPair()
  const [client, server] = Object.values(pair) as [WebSocket, WebSocket]
  server.accept()
  let closed = false
  const call = new PhoneCall(
    {
      send: (message) => {
        if (closed) return
        try {
          server.send(JSON.stringify(message))
        } catch {
          /* the line has gone */
        }
      },
      close: () => {
        if (closed) return
        closed = true
        try {
          server.close(1000, 'call ended')
        } catch {
          /* already closed */
        }
      },
    },
    {
      appUrl,
      workerToken: env.CLOUDFLARE_WORKER_TOKEN,
      openEngine,
      engineUrl: engineUrlFor(env),
      fetch: (input, init) => fetch(input, init),
      now: () => Date.now(),
      waitUntil: (promise) => ctx?.waitUntil(promise),
    }
  )
  let started = false
  server.addEventListener('message', (event) => {
    let message: TwilioMessage
    try {
      message = JSON.parse(asText(event.data)) as TwilioMessage
    } catch {
      return
    }
    if (message.event === 'start' && !started) {
      started = true
      const ticket = message.start?.customParameters?.ticket ?? ''
      const streamSid = message.start?.streamSid ?? message.streamSid ?? ''
      const begun = call.begin(ticket, streamSid)
      ctx?.waitUntil(begun)
    } else if (message.event === 'media' && (message.media?.track ?? 'inbound') === 'inbound' && message.media?.payload) {
      call.heard(message.media.payload)
    } else if (message.event === 'stop') {
      call.callerHungUp()
    }
  })
  server.addEventListener('close', () => {
    closed = true
    call.callerHungUp()
  })
  return new Response(null, { status: 101, webSocket: client })
}
