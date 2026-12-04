// T-229: the smallest WebSocket server the checks need (RFC 6455: the handshake, text frames, ping, close), so
// a stand-in can play the Gemini Live API to the worker without a package. Client frames are masked; ours are not.
import { createHash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

export interface Peer {
  send: (text: string) => void
  close: (code?: number) => void
  closed: () => boolean
  url: string
}

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

function frame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length
  const head = length < 126 ? Buffer.from([0x80 | opcode, length]) : length < 65536 ? Buffer.from([0x80 | opcode, 126, length >> 8, length & 0xff]) : Buffer.concat([Buffer.from([0x80 | opcode, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(length)); return b })()])
  return Buffer.concat([head, payload])
}

/** Accept an upgrade: `onMessage` gets each whole text message; `onClose` once */
export function acceptSocket(req: IncomingMessage, socket: Duplex, handlers: { onMessage: (text: string, peer: Peer) => void; onClose?: (peer: Peer) => void }): Peer {
  const key = String(req.headers['sec-websocket-key'] ?? '')
  const accept = createHash('sha1').update(key + GUID).digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  let isClosed = false
  let buffer = Buffer.alloc(0)
  let pieces: Buffer[] = []
  const peer: Peer = {
    url: req.url ?? '/',
    send: (text) => { if (!isClosed) socket.write(frame(0x1, Buffer.from(text, 'utf8'))) },
    close: (code = 1000) => {
      if (isClosed) return
      const body = Buffer.alloc(2)
      body.writeUInt16BE(code)
      socket.write(frame(0x8, body))
      isClosed = true
      socket.end()
      handlers.onClose?.(peer)
    },
    closed: () => isClosed,
  }
  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      if (buffer.length < 2) return
      const fin = (buffer[0]! & 0x80) !== 0
      const opcode = buffer[0]! & 0x0f
      const masked = (buffer[1]! & 0x80) !== 0
      let length = buffer[1]! & 0x7f
      let at = 2
      if (length === 126) {
        if (buffer.length < 4) return
        length = buffer.readUInt16BE(2)
        at = 4
      } else if (length === 127) {
        if (buffer.length < 10) return
        length = Number(buffer.readBigUInt64BE(2))
        at = 10
      }
      const mask = masked ? buffer.subarray(at, at + 4) : null
      if (masked) at += 4
      if (buffer.length < at + length) return
      const payload = Buffer.from(buffer.subarray(at, at + length))
      buffer = buffer.subarray(at + length)
      if (mask) for (let i = 0; i < payload.length; i++) payload[i]! ^= mask[i % 4]!
      if (opcode === 0x8) {
        if (!isClosed) {
          socket.write(frame(0x8, payload.subarray(0, 2)))
          isClosed = true
          socket.end()
          handlers.onClose?.(peer)
        }
        return
      }
      if (opcode === 0x9) {
        socket.write(frame(0xa, payload))
        continue
      }
      if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
        pieces.push(payload)
        if (fin) {
          const text = Buffer.concat(pieces).toString('utf8')
          pieces = []
          handlers.onMessage(text, peer)
        }
      }
    }
  })
  const gone = () => {
    if (isClosed) return
    isClosed = true
    handlers.onClose?.(peer)
  }
  socket.on('close', gone)
  socket.on('error', gone)
  return peer
}
