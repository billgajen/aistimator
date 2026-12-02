/**
 * Cloudflare R2 Client
 *
 * Uses AWS S3 SDK compatible API for R2 operations.
 * Provides signed URL generation for direct uploads and downloads.
 */

import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { R2_DEFAULT_BUCKET } from '@qolumns/shared'

// Configuration
const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY
// T-225 (D5): with the setting left out, the one bucket the worker is bound to (packages/shared/src/r2-bucket.ts).
// The fallback written here used to be another name than the worker's.
const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME || R2_DEFAULT_BUCKET
const R2_ENDPOINT = process.env.R2_ENDPOINT

// Check if R2 is configured
export function isR2Configured(): boolean {
  return !!(R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && (R2_ENDPOINT || R2_ACCOUNT_ID))
}

/**
 * The S3 client for R2. T-224: one for the life of this server instance, made the first time it
 * is needed, with the settings it always had. A new client used to be built on every call, so
 * every signed address and every read set its own client up again, and no connection to storage
 * was ever reused. A server with no credentials still throws on each call, and keeps nothing.
 */
let r2Client: S3Client | null = null

function getR2Client(): S3Client {
  if (r2Client) return r2Client
  if (!R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) {
    throw new Error('R2 credentials not configured')
  }

  const endpoint = R2_ENDPOINT || `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`

  r2Client = new S3Client({
    region: 'auto',
    endpoint,
    credentials: {
      accessKeyId: R2_ACCESS_KEY_ID,
      secretAccessKey: R2_SECRET_ACCESS_KEY,
    },
  })
  return r2Client
}

/**
 * Generate a signed URL for uploading a file directly to R2.
 *
 * T-173: pass `exactSizeBytes` and the address is good for exactly that many
 * bytes of exactly that content type: both headers are part of the
 * signature, so storage itself refuses anything else (403). Without it, as
 * before, only the key is signed and storage accepts whatever is sent; the
 * size and type the caller declared are then only a promise.
 */
export async function generateUploadUrl(
  key: string,
  contentType: string,
  expiresInSeconds: number = 3600,
  exactSizeBytes?: number
): Promise<string> {
  const client = getR2Client()

  if (exactSizeBytes === undefined) {
    const command = new PutObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: key,
      ContentType: contentType,
    })
    return getSignedUrl(client, command, { expiresIn: expiresInSeconds })
  }

  const command = new PutObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: key,
    ContentType: contentType,
    ContentLength: exactSizeBytes,
  })
  return getSignedUrl(client, command, {
    expiresIn: expiresInSeconds,
    signableHeaders: new Set(['content-type', 'content-length']),
  })
}

/**
 * Generate a signed URL for downloading a file from R2
 */
export async function generateDownloadUrl(
  key: string,
  expiresInSeconds: number = 3600,
  /** T-204: when given, the address answers as a file to save under this name (it does not open in the page) */
  downloadAs?: string
): Promise<string> {
  const client = getR2Client()

  const command = new GetObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: key,
    ...(downloadAs && { ResponseContentDisposition: `attachment; filename="${downloadAs.replace(/[^\w.\- ]+/g, '_')}"` }),
  })

  return getSignedUrl(client, command, { expiresIn: expiresInSeconds })
}

/**
 * T-172: the first bytes of an object and its full size, in one request, or
 * null when there is no such object. Used to check a small photo copy before
 * it is served: what it is and how big it is are read from storage, not
 * taken from the browser that uploaded it.
 */
export async function readObjectStart(key: string, bytes: number): Promise<{ head: Uint8Array; sizeBytes: number } | null> {
  const client = getR2Client()
  try {
    const result = await client.send(new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key, Range: `bytes=0-${Math.max(0, bytes - 1)}` }))
    if (!result.Body) return null
    const head = await result.Body.transformToByteArray()
    // "bytes 0-11/34567": the number after the slash is the whole object's size
    const total = Number(/\/(\d+)$/.exec(result.ContentRange ?? '')?.[1])
    return { head, sizeBytes: Number.isFinite(total) && total > 0 ? total : (result.ContentLength ?? head.length) }
  } catch (error) {
    const name = (error as { name?: string } | null)?.name
    const status = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode
    if (name === 'NoSuchKey' || name === 'NotFound' || status === 404 || status === 416) return null
    throw error
  }
}

/**
 * T-216: a whole object, read on the server, or null when there is no such object. `maxBytes` is
 * the most that will be read: an object larger than it is refused (`tooLarge`) before its body is
 * taken, so what a browser uploaded cannot make the server hold more than it agreed to.
 */
export async function readObject(key: string, maxBytes: number): Promise<{ bytes: Uint8Array } | { tooLarge: true } | null> {
  const client = getR2Client()
  try {
    const result = await client.send(new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key }))
    if (!result.Body) return null
    if ((result.ContentLength ?? 0) > maxBytes) return { tooLarge: true }
    const bytes = await result.Body.transformToByteArray()
    return bytes.length > maxBytes ? { tooLarge: true } : { bytes }
  } catch (error) {
    const name = (error as { name?: string } | null)?.name
    const status = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode
    if (name === 'NoSuchKey' || name === 'NotFound' || status === 404) return null
    throw error
  }
}

/**
 * Get the public R2 URL for a key (if bucket is public)
 * Note: For private buckets, use generateDownloadUrl instead
 */
export function getPublicUrl(key: string): string {
  // R2 public URLs follow this pattern when custom domain is set
  // For now, we rely on signed URLs for access
  const endpoint = R2_ENDPOINT || `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
  return `${endpoint}/${R2_BUCKET_NAME}/${key}`
}

/**
 * Upload a file directly to R2 from the server
 * Used for generated files like PDFs
 */
export async function uploadToR2(
  key: string,
  body: Buffer | Uint8Array,
  contentType: string
): Promise<void> {
  const client = getR2Client()

  const command = new PutObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: key,
    Body: body,
    ContentType: contentType,
  })

  await client.send(command)
}

/**
 * T-153: delete objects (the demo clean-up). Up to 1,000 keys per call, as
 * the S3 API allows; returns how many were deleted.
 */
export async function deleteFromR2(keys: string[]): Promise<number> {
  if (keys.length === 0) return 0
  const client = getR2Client()
  let deleted = 0
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000)
    const result = await client.send(
      new DeleteObjectsCommand({ Bucket: R2_BUCKET_NAME, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } })
    )
    deleted += batch.length - (result.Errors?.length ?? 0)
  }
  return deleted
}
