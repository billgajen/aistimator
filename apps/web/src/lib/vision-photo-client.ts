/**
 * T-224 (A3): make the vision copy of a photo in the browser, and upload it.
 *
 * The rules are in packages/shared/src/vision-photo.ts: a copy whose longest side is 1,280 px,
 * stored beside the original, read by the estimate's photo reading where the measurements showed
 * it reads the same. Made exactly as the small copy is (T-172): the browser decodes the picture
 * (applying the camera's rotation), a canvas scales it, the canvas writes WebP, or JPEG where the
 * browser cannot write WebP.
 *
 * Anything that goes wrong gives `null`, and so does a photo that is already that small: the
 * photo then has no vision copy and its original is read, as every photo was before T-224.
 * Making or sending the copy never fails the customer's upload, and the upload waits at most
 * 15 seconds for it.
 */
import { isVisionPhotoType, VISION_PHOTO_MAX_BYTES, visionPhotoSize } from '@qolumns/shared'

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))

export async function makeVisionPhoto(file: Blob): Promise<Blob | null> {
  try {
    if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null
    if (!file.type.startsWith('image/')) return null
    const bitmap = await createImageBitmap(file)
    try {
      const size = visionPhotoSize(bitmap.width, bitmap.height)
      // already 1,280 px or less on its longest side: the original is read
      if (!size) return null
      const canvas = document.createElement('canvas')
      canvas.width = size.width
      canvas.height = size.height
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, 0, 0, size.width, size.height)
      // A browser that cannot write a type answers with PNG: only a WebP or a JPEG is kept
      for (const [type, quality] of [['image/webp', 0.85], ['image/jpeg', 0.85], ['image/jpeg', 0.7]] as const) {
        const blob = await toBlob(canvas, type, quality)
        if (blob && isVisionPhotoType(blob.type) && blob.size > 0 && blob.size <= VISION_PHOTO_MAX_BYTES) return blob
      }
      return null
    } finally {
      bitmap.close()
    }
  } catch {
    return null
  }
}

/** What the upload request says about the vision copy, or nothing when there is none */
export const visionPhotoDeclaration = (vision: Blob | null) => (vision ? { vision: { contentType: vision.type, sizeBytes: vision.size } } : {})

/** The photo's upload waits for its vision copy for at most this long */
export const VISION_PHOTO_UPLOAD_TIMEOUT_MS = 15_000

/** Send the vision copy to the address the server gave for it. Never throws: the original is what matters. */
export async function uploadVisionPhoto(vision: Blob | null, visionUploadUrl: unknown): Promise<void> {
  if (!vision || typeof visionUploadUrl !== 'string' || !visionUploadUrl) return
  try {
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(VISION_PHOTO_UPLOAD_TIMEOUT_MS) : undefined
    await fetch(visionUploadUrl, { method: 'PUT', body: vision, headers: { 'Content-Type': vision.type }, signal })
  } catch {
    // no vision copy: the original is read
  }
}
