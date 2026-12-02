/**
 * T-225 (E1): every stored file of ONE business, found by folder, for the deletion of a closed
 * account (server only).
 *
 * A business's files all sit under its own folders (`tenantFilePrefixes`): its uploads, their
 * small and vision copies, PDFs, logo, the assistant's documents, room models and copies of its
 * data under `<business>/`, and what came in over WhatsApp and SMS under `<channel>/<business>/`.
 * Listing by folder also finds what has no row of its own (the small copies, a room model, a file
 * whose upload was started and never linked).
 *
 * lib/r2.ts has no "list", and it is not this ticket's file to change, so the one list request is
 * made here, with a client set up from the same settings. Deleting uses lib/r2.ts's own
 * `deleteFromR2`.
 */
import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3'
import { R2_DEFAULT_BUCKET, tenantFilePrefixes } from '@qolumns/shared'

let client: S3Client | null = null

function listClient(): S3Client {
  if (client) return client
  const accessKeyId = process.env.R2_ACCESS_KEY_ID
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY
  if (!accessKeyId || !secretAccessKey) throw new Error('R2 credentials not configured')
  client = new S3Client({
    region: 'auto',
    endpoint: process.env.R2_ENDPOINT || `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  })
  return client
}

/** Is this folder one of this business's own? Nothing else is ever listed for deletion. */
export function isTenantFolder(tenantId: string, prefix: string): boolean {
  try {
    return tenantFilePrefixes(tenantId).includes(prefix)
  } catch {
    return false
  }
}

/**
 * Up to `max` keys (at most 1,000, the API's page) under one of a business's folders. The caller
 * deletes them and asks again, until none come back: no marker is carried between runs, so a run
 * that stopped half way simply carries on.
 */
export async function listTenantFiles(tenantId: string, prefix: string, max = 1000): Promise<string[]> {
  if (!isTenantFolder(tenantId, prefix)) throw new Error('not a folder of this business')
  const result = await listClient().send(
    new ListObjectsV2Command({ Bucket: process.env.R2_BUCKET_NAME || R2_DEFAULT_BUCKET, Prefix: prefix, MaxKeys: Math.min(Math.max(1, max), 1000) })
  )
  // (said again for each key: only what is inside the folder is handed back)
  return (result.Contents ?? []).map((object) => object.Key).filter((key): key is string => typeof key === 'string' && key.startsWith(prefix))
}
