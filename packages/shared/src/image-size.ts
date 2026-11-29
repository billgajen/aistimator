/**
 * T-217: how large a picture is, read from its own first bytes. PNG, JPEG and WebP: the three
 * kinds a business's logo can be. Pure, no dependency, and it never throws: a file it cannot read
 * has no size (null), and whoever asked falls back to not knowing.
 */
export interface ImageSize {
  width: number
  height: number
}

const be16 = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!
const be32 = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0
const le16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8)
const le24 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16)
const ascii = (b: Uint8Array, at: number, text: string) => [...text].every((ch, i) => b[at + i] === ch.charCodeAt(0))
const sized = (width: number, height: number): ImageSize | null => (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 && width <= 30_000 && height <= 30_000 ? { width, height } : null)

export function imageSize(bytes: Uint8Array): ImageSize | null {
  try {
    // PNG: the signature, then the IHDR chunk, whose first eight bytes are the width and the height
    if (bytes.length >= 24 && bytes[0] === 0x89 && ascii(bytes, 1, 'PNG') && ascii(bytes, 12, 'IHDR')) return sized(be32(bytes, 16), be32(bytes, 20))
    // WebP: RIFF....WEBP, then one of three kinds of first chunk
    if (bytes.length >= 30 && ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) {
      if (ascii(bytes, 12, 'VP8X')) return sized(le24(bytes, 24) + 1, le24(bytes, 27) + 1)
      if (ascii(bytes, 12, 'VP8L')) {
        const bits = (bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24)) >>> 0
        return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
      }
      if (ascii(bytes, 12, 'VP8 ')) return sized(le16(bytes, 26) & 0x3fff, le16(bytes, 28) & 0x3fff)
      return null
    }
    // JPEG: walk its segments to the first "start of frame", which holds the height and the width
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let at = 2
      while (at + 9 < bytes.length) {
        if (bytes[at] !== 0xff) return null
        const marker = bytes[at + 1]!
        if (marker === 0xff) {
          at += 1
          continue
        }
        // start of frame: C0 to CF, but not C4 (tables), C8 (reserved) or CC (arithmetic conditioning)
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return sized(be16(bytes, at + 7), be16(bytes, at + 5))
        // markers with nothing after them
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          at += 2
          continue
        }
        at += 2 + be16(bytes, at + 2)
      }
    }
    return null
  } catch {
    return null
  }
}
