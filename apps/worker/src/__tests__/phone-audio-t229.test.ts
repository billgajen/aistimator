/**
 * T-229: the phone's sound (8 kHz μ-law) and the engine's (16 kHz up, 24 kHz down), one into the other.
 */
import { describe, expect, it } from 'vitest'
import { base64ToBytes, bytesToBase64, decodeMulaw, downsample24toMulaw, linearToMulaw, mulawMs, mulawToLinear, rms, upsample8to16 } from '../phone/audio'

describe('T-229 μ-law', () => {
  it('known G.711 values: silence, and the loudest each way', () => {
    expect(linearToMulaw(0)).toBe(0xff)
    expect(mulawToLinear(0xff)).toBe(0)
    expect(linearToMulaw(32767)).toBe(0x80)
    expect(linearToMulaw(-32768)).toBe(0x00)
    expect(mulawToLinear(0x80)).toBe(32124)
    expect(mulawToLinear(0x00)).toBe(-32124)
  })

  it('a sample comes back within the step of its range (the codec keeps about 3%)', () => {
    for (const sample of [-30000, -8000, -1000, -100, 50, 300, 2500, 12000, 31000]) {
      const back = mulawToLinear(linearToMulaw(sample))
      expect(Math.abs(back - sample), String(sample)).toBeLessThanOrEqual(Math.max(8, Math.abs(sample) * 0.04))
    }
  })

  it('every byte decodes and encodes back to itself (but the two zeros)', () => {
    for (let byte = 0; byte < 256; byte++) if (byte !== 0x7f) expect(linearToMulaw(mulawToLinear(byte)), String(byte)).toBe(byte)
  })

  it('base64 both ways, and a 20 ms frame is 160 bytes', () => {
    const bytes = new Uint8Array([0, 1, 127, 128, 255])
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes)
    expect(mulawMs(160)).toBe(20)
  })
})

describe('T-229 the rates', () => {
  it('8 kHz to 16 kHz: twice the samples, the new ones half-way, smooth across pieces', () => {
    const { bytes, last } = upsample8to16(new Int16Array([100, 300]), 0)
    expect(Array.from(new Int16Array(bytes.buffer))).toEqual([50, 100, 200, 300])
    expect(last).toBe(300)
    expect(Array.from(new Int16Array(upsample8to16(new Int16Array([500]), last).bytes.buffer))).toEqual([400, 500])
  })

  it('24 kHz to 8 kHz μ-law: a third of the samples, the leftover kept for the next piece', () => {
    const pcm = new Int16Array([300, 300, 300, 600, 600, 600, 900])
    const first = downsample24toMulaw(new Uint8Array(pcm.buffer))
    expect(first.mulaw).toHaveLength(2)
    expect(first.rest).toEqual(new Int16Array([900]))
    expect(Math.abs(mulawToLinear(first.mulaw[0]!) - 300)).toBeLessThan(20)
    const second = downsample24toMulaw(new Uint8Array(new Int16Array([900, 900]).buffer), first.rest)
    expect(second.mulaw).toHaveLength(1)
    expect(second.rest).toHaveLength(0)
    // an odd byte at the end of a piece is dropped, never misread
    expect(downsample24toMulaw(new Uint8Array([1, 0, 1, 0, 1, 0, 7])).mulaw).toHaveLength(1)
  })

  it('loudness is the browser\'s measure: silence 0, a full-scale square wave 1', () => {
    expect(rms(new Int16Array(160))).toBe(0)
    expect(rms(new Int16Array(0))).toBe(0)
    expect(rms(new Int16Array([-32768, -32768]))).toBeCloseTo(1, 5)
    expect(rms(decodeMulaw(new Uint8Array(160).fill(0xff)))).toBe(0)
  })
})
