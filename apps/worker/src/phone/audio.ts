/**
 * T-229: the phone's sound and the voice engine's, one into the other. Pure.
 *
 *   Twilio Media Streams: 8 kHz G.711 μ-law, mono, in 20 ms frames (160 bytes), base64.
 *   Gemini Live: the caller goes up as 16 kHz 16-bit PCM (little-endian); her voice comes down as
 *   24 kHz 16-bit PCM.
 *
 * Up: μ-law → linear → 8 kHz to 16 kHz by straight-line steps between samples (the phone carries
 * nothing above 4 kHz, so there is nothing for a better filter to keep). Down: 24 kHz to 8 kHz by
 * the mean of each three samples (a simple low-pass that keeps her voice clear of folding), → μ-law.
 */

const BIAS = 0x84
const CLIP = 32635

/** μ-law byte → 16-bit sample (G.711) */
const DECODE = (() => {
  const table = new Int16Array(256)
  for (let i = 0; i < 256; i++) {
    const u = ~i & 0xff
    const sign = u & 0x80
    const exponent = (u >> 4) & 0x07
    const mantissa = u & 0x0f
    const magnitude = (((mantissa << 3) + BIAS) << exponent) - BIAS
    table[i] = sign ? -magnitude : magnitude
  }
  return table
})()

/** 16-bit sample → μ-law byte (G.711) */
export function linearToMulaw(sample: number): number {
  let s = Math.max(-32768, Math.min(32767, Math.round(sample)))
  const sign = s < 0 ? 0x80 : 0
  if (s < 0) s = -s
  if (s > CLIP) s = CLIP
  s += BIAS
  let exponent = 7
  for (let mask = 0x4000; (s & mask) === 0 && exponent > 0; mask >>= 1) exponent--
  const mantissa = (s >> (exponent + 3)) & 0x0f
  return ~(sign | (exponent << 4) | mantissa) & 0xff
}

export const mulawToLinear = (byte: number): number => DECODE[byte & 0xff]!

export function base64ToBytes(data: string): Uint8Array {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** A μ-law frame as 8 kHz samples */
export function decodeMulaw(bytes: Uint8Array): Int16Array {
  const out = new Int16Array(bytes.length)
  for (let i = 0; i < bytes.length; i++) out[i] = DECODE[bytes[i]!]!
  return out
}

/** The loudness of a piece of sound, 0 to 1 (the browser's measure, so its thresholds hold) */
export function rms(samples: Int16Array): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]! / 32768
    sum += v * v
  }
  return Math.sqrt(sum / samples.length)
}

/**
 * 8 kHz → 16 kHz, as 16-bit little-endian bytes for the engine. `carry` is the last sample of the
 * piece before, so the step between two pieces is as smooth as the steps inside one.
 */
export function upsample8to16(samples: Int16Array, carry: number): { bytes: Uint8Array; last: number } {
  const out = new Int16Array(samples.length * 2)
  let previous = carry
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!
    out[2 * i] = (previous + s) >> 1
    out[2 * i + 1] = s
    previous = s
  }
  return { bytes: new Uint8Array(out.buffer), last: previous }
}

/**
 * 24 kHz 16-bit little-endian PCM (her voice) → 8 kHz μ-law for the phone. A piece whose length is
 * not a multiple of three samples keeps what is left over for the next (`rest`).
 */
export function downsample24toMulaw(pcm: Uint8Array, rest: Int16Array = new Int16Array(0)): { mulaw: Uint8Array; rest: Int16Array } {
  const fresh = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.byteLength - (pcm.byteLength % 2))))
  const all = new Int16Array(rest.length + fresh.length)
  all.set(rest, 0)
  all.set(fresh, rest.length)
  const frames = Math.floor(all.length / 3)
  const mulaw = new Uint8Array(frames)
  for (let i = 0; i < frames; i++) mulaw[i] = linearToMulaw((all[3 * i]! + all[3 * i + 1]! + all[3 * i + 2]!) / 3)
  return { mulaw, rest: all.slice(frames * 3) }
}

/** How long a piece of 8 kHz μ-law lasts, in milliseconds */
export const mulawMs = (bytes: number): number => bytes / 8
