/**
 * T-224 (A3): the "vision copy" of a customer's photo.
 *
 * A phone photo is 3,000 to 4,000 pixels on its longest side and several megabytes. Until T-224
 * the worker sent that original to the model for every reading: the signals, each measurement
 * pass, the senior review. When a photo is uploaded, the browser now also makes a copy whose
 * longest side is about 1,280 px and stores it beside the original, as it already does for the
 * 480 px copy that small pictures show (T-172).
 *
 * WHO READS WHICH:
 *   - reading what the photos show, and measuring from them: the vision copy, when there is one
 *     and `VISION_COPY_READS` says so (see below);
 *   - reading a label or a nameplate (small print): ALWAYS the original;
 *   - a photo with no vision copy (uploaded before T-224, sent by chat, or made by a browser that
 *     could not make one): the original, for everything.
 * The original is never changed and is what the business and the customer see at full size.
 *
 * The copy is stored at a key derived from the original's key: no new column, no row of its own,
 * as private as the original (written and read through signed addresses or the worker's own
 * storage binding). The browser is not trusted: before the worker uses a copy it checks its first
 * bytes and its size (`visionPhotoBytesOk`); a copy that fails is ignored and the original is read.
 *
 * Plain rules, shared by the browser, the web server and the worker.
 */

/** The longest side of a vision copy, in pixels */
export const VISION_PHOTO_MAX_EDGE = 1280

/** A vision copy over this size is refused. A 1,280 px JPEG or WebP is usually 150 to 500 KB. */
export const VISION_PHOTO_MAX_BYTES = 1536 * 1024

/** What a vision copy may be. A browser that cannot write WebP writes JPEG. */
export const VISION_PHOTO_TYPES = ['image/webp', 'image/jpeg'] as const
export type VisionPhotoType = (typeof VISION_PHOTO_TYPES)[number]

export const isVisionPhotoType = (type: unknown): type is VisionPhotoType => typeof type === 'string' && (VISION_PHOTO_TYPES as readonly string[]).includes(type)

/** The storage key of an original's vision copy */
export const visionPhotoKey = (originalKey: string) => `${originalKey}.vision`

/** What the browser says it will upload: accepted only as a known image type within the size limit */
export function visionPhotoDeclarationOk(vision: unknown): vision is { contentType: VisionPhotoType; sizeBytes: number } {
  if (!vision || typeof vision !== 'object') return false
  const { contentType, sizeBytes } = vision as { contentType?: unknown; sizeBytes?: unknown }
  return isVisionPhotoType(contentType) && typeof sizeBytes === 'number' && Number.isInteger(sizeBytes) && sizeBytes > 0 && sizeBytes <= VISION_PHOTO_MAX_BYTES
}

/** How many leading bytes `visionPhotoBytesOk` needs */
export const VISION_PHOTO_SNIFF_BYTES = 12

/** What is actually in storage: the type read from the bytes (never from a header), or null when it is not a usable copy */
export function visionPhotoBytesOk(head: Uint8Array, sizeBytes: number): VisionPhotoType | null {
  if (!(sizeBytes > 0 && sizeBytes <= VISION_PHOTO_MAX_BYTES)) return null
  const ascii = (from: number, text: string) => [...text].every((ch, i) => head[from + i] === ch.charCodeAt(0))
  if (head.length >= 12 && ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp'
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  return null
}

/**
 * The size a width and height scale down to so the longest side is at most the limit; null when
 * the photo is already that small (no copy is made: the original is the copy).
 */
export function visionPhotoSize(width: number, height: number, maxEdge: number = VISION_PHOTO_MAX_EDGE): { width: number; height: number } | null {
  const longest = Math.max(width, height)
  if (!(longest > maxEdge)) return null
  const scale = maxEdge / longest
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * Does the worker read the vision copy where there is one? Decided by this ticket's own
 * measurements (Docs/CHANGELOG.md, T-224, "A3"): see the value and the reason there. A deployment
 * can override it with the worker's `VISION_COPY` setting ("on" or "off") without a code change.
 */
export const VISION_COPY_READS_DEFAULT: boolean = false

export function visionCopyReads(env: { VISION_COPY?: string } = {}): boolean {
  const set = (env.VISION_COPY ?? '').trim().toLowerCase()
  if (set === 'on') return true
  if (set === 'off') return false
  return VISION_COPY_READS_DEFAULT
}
