/**
 * T-225 (E1): a small zip writer, for the copy of its data a business downloads.
 *
 * No library: a zip is local headers, the files, a central directory and an end record, and the
 * platform already has the one hard part (deflate) built in as `CompressionStream`. A file is
 * compressed AS IT IS WRITTEN, so what is held in memory is the compressed bytes and the piece
 * being written, never the whole file as text. Where there is no `CompressionStream` the file is
 * stored as it is (method 0), which every unzip program reads just the same.
 *
 * Kept simple on purpose: no folders of their own, no zip64 (under 4 GB and 65,535 files, checked),
 * UTF-8 names (flag 11), one date for every file. A unit test reads an archive back by walking
 * the central directory and inflating each file (export-t225.test.ts).
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 (the zip and PNG one). `seed` carries it from one piece of a file to the next. */
export function crc32(bytes: Uint8Array, seed = 0): number {
  let c = (seed ^ 0xffffffff) >>> 0
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const STORE = 0
const DEFLATE = 8
/** "UTF-8 names" */
const FLAGS = 0x0800
const VERSION = 20
const MAX_32 = 0xffffffff

interface Finished {
  name: Uint8Array
  method: number
  crc: number
  size: number
  packed: Uint8Array[]
  packedSize: number
}

/** MS-DOS date and time, as a zip holds them (two seconds' precision; years from 1980) */
export function dosDateTime(at: Date): { date: number; time: number } {
  const year = Math.max(1980, at.getUTCFullYear())
  return {
    date: ((year - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | Math.floor(at.getUTCSeconds() / 2),
  }
}

const deflateAvailable = (): boolean => typeof CompressionStream === 'function'

/** One file being written. Write pieces, then close: only then is it part of the archive. */
export class ZipEntry {
  private crc = 0
  private size = 0
  private readonly packed: Uint8Array[] = []
  private packedSize = 0
  private readonly writer: WritableStreamDefaultWriter<Uint8Array> | null = null
  private readonly reading: Promise<void> | null = null
  private closed = false
  private readonly encoder = new TextEncoder()

  constructor(
    private readonly nameBytes: Uint8Array,
    private readonly done: (entry: Finished) => void,
    compress: boolean
  ) {
    if (compress && deflateAvailable()) {
      const stream = new CompressionStream('deflate-raw') as unknown as { writable: WritableStream<Uint8Array>; readable: ReadableStream<Uint8Array> }
      this.writer = stream.writable.getWriter()
      const reader = stream.readable.getReader()
      // the compressed bytes are taken as they come, so a long file never backs up behind an unread stream
      this.reading = (async () => {
        for (;;) {
          const { done: end, value } = await reader.read()
          if (end) break
          if (value) {
            this.packed.push(value)
            this.packedSize += value.length
          }
        }
      })()
    }
  }

  /** Bytes compressed so far (or stored): what the archive will hold for this file */
  get bytesHeld(): number {
    return this.packedSize
  }

  async write(piece: string | Uint8Array): Promise<void> {
    if (this.closed) throw new Error('zip: the file is already closed')
    const bytes = typeof piece === 'string' ? this.encoder.encode(piece) : piece
    if (bytes.length === 0) return
    this.crc = crc32(bytes, this.crc)
    this.size += bytes.length
    if (this.writer) await this.writer.write(bytes)
    else {
      this.packed.push(bytes)
      this.packedSize += bytes.length
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    if (this.writer) {
      await this.writer.close()
      await this.reading
    }
    this.done({ name: this.nameBytes, method: this.writer ? DEFLATE : STORE, crc: this.crc, size: this.size, packed: this.packed, packedSize: this.packedSize })
  }
}

export interface ZipResult {
  /** The archive, in order, in pieces (join them, or hand them to a Blob) */
  parts: Uint8Array[]
  size: number
  files: number
}

export class ZipWriter {
  private readonly entries: Finished[] = []
  private readonly names = new Set<string>()
  private readonly stamp: { date: number; time: number }
  private readonly compress: boolean

  constructor(options: { now?: Date; compress?: boolean } = {}) {
    this.stamp = dosDateTime(options.now ?? new Date())
    this.compress = options.compress !== false
  }

  /** Start a file. Its name is a plain relative path with forward slashes; a name is used once. */
  entry(name: string): ZipEntry {
    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').some((part) => part === '' || part === '.' || part === '..')) throw new Error('zip: not a plain file name')
    if (this.names.has(name)) throw new Error('zip: the same file name twice')
    this.names.add(name)
    return new ZipEntry(new TextEncoder().encode(name), (finished) => this.entries.push(finished), this.compress)
  }

  /** A whole file at once */
  async add(name: string, content: string | Uint8Array): Promise<void> {
    const entry = this.entry(name)
    await entry.write(content)
    await entry.close()
  }

  /** Bytes the finished files hold so far (compressed) */
  get bytesHeld(): number {
    return this.entries.reduce((sum, entry) => sum + entry.packedSize, 0)
  }

  /** Lay the archive out: each file behind its header, then the directory, then the end record */
  finish(): ZipResult {
    if (this.entries.length !== this.names.size) throw new Error('zip: a file was started and not closed')
    if (this.entries.length > 0xffff) throw new Error('zip: too many files')
    const parts: Uint8Array[] = []
    const directory: Uint8Array[] = []
    let offset = 0

    for (const entry of this.entries) {
      if (entry.size > MAX_32 || entry.packedSize > MAX_32 || offset > MAX_32) throw new Error('zip: too large')
      const local = new Uint8Array(30 + entry.name.length)
      const lv = new DataView(local.buffer)
      lv.setUint32(0, 0x04034b50, true)
      lv.setUint16(4, VERSION, true)
      lv.setUint16(6, FLAGS, true)
      lv.setUint16(8, entry.method, true)
      lv.setUint16(10, this.stamp.time, true)
      lv.setUint16(12, this.stamp.date, true)
      lv.setUint32(14, entry.crc, true)
      lv.setUint32(18, entry.packedSize, true)
      lv.setUint32(22, entry.size, true)
      lv.setUint16(26, entry.name.length, true)
      lv.setUint16(28, 0, true)
      local.set(entry.name, 30)

      const central = new Uint8Array(46 + entry.name.length)
      const cv = new DataView(central.buffer)
      cv.setUint32(0, 0x02014b50, true)
      cv.setUint16(4, VERSION, true)
      cv.setUint16(6, VERSION, true)
      cv.setUint16(8, FLAGS, true)
      cv.setUint16(10, entry.method, true)
      cv.setUint16(12, this.stamp.time, true)
      cv.setUint16(14, this.stamp.date, true)
      cv.setUint32(16, entry.crc, true)
      cv.setUint32(20, entry.packedSize, true)
      cv.setUint32(24, entry.size, true)
      cv.setUint16(28, entry.name.length, true)
      // no extra field, no comment, disk 0, no attributes
      cv.setUint32(42, offset, true)
      central.set(entry.name, 46)
      directory.push(central)

      parts.push(local, ...entry.packed)
      offset += local.length + entry.packedSize
    }

    const directoryOffset = offset
    const directorySize = directory.reduce((sum, piece) => sum + piece.length, 0)
    if (directoryOffset > MAX_32 || directorySize > MAX_32) throw new Error('zip: too large')
    const end = new Uint8Array(22)
    const ev = new DataView(end.buffer)
    ev.setUint32(0, 0x06054b50, true)
    ev.setUint16(8, this.entries.length, true)
    ev.setUint16(10, this.entries.length, true)
    ev.setUint32(12, directorySize, true)
    ev.setUint32(16, directoryOffset, true)
    parts.push(...directory, end)
    return { parts, size: directoryOffset + directorySize + end.length, files: this.entries.length }
  }
}

/** The pieces of an archive as one run of bytes */
export function joinParts(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}
