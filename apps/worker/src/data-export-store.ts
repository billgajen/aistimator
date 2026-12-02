/**
 * T-225 (E1): where the worker puts a finished copy: the private storage bucket, under the
 * business's own folder.
 *
 * In production the worker writes through its bucket binding. In local development the binding is
 * a stand-in on this machine that the web app never sees (the web app reads storage over the S3
 * API), so there the zip is put over the S3 API with the same four settings the worker already
 * uses to READ photos locally (quote-processor.ts). The request is signed here (AWS Signature
 * Version 4, with the Web Crypto the worker has); a unit test holds the signing to AWS's own
 * published example.
 */

export interface ExportStoreEnv {
  ENVIRONMENT?: string
  ASSETS?: R2Bucket
  R2_ACCOUNT_ID?: string
  R2_ACCESS_KEY_ID?: string
  R2_SECRET_ACCESS_KEY?: string
  R2_BUCKET_NAME?: string
}

const ZIP_TYPE = 'application/zip'
const encoder = new TextEncoder()
const hex = (bytes: ArrayBuffer): string => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')

async function hmac(key: ArrayBuffer | Uint8Array, message: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message))
}

export interface S3SignInput {
  method: string
  host: string
  /** Begins with a slash; each part between slashes is encoded here */
  path: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  now: Date
  /** The SHA-256 of the body in hex, or UNSIGNED-PAYLOAD */
  payloadHash: string
  /** Other headers to sign (lower-case names) */
  headers?: Record<string, string>
}

/** The headers of a signed S3 request: the ones given, the date, the body's hash and Authorization */
export async function signS3Request(input: S3SignInput): Promise<Record<string, string>> {
  const amzDate = input.now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const day = amzDate.slice(0, 8)
  const headers: Record<string, string> = { ...(input.headers ?? {}), host: input.host, 'x-amz-content-sha256': input.payloadHash, 'x-amz-date': amzDate }
  const names = Object.keys(headers).map((name) => name.toLowerCase()).sort()
  const canonicalHeaders = names.map((name) => `${name}:${String(headers[name] ?? '').trim().replace(/\s+/g, ' ')}\n`).join('')
  const signedHeaders = names.join(';')
  const canonicalPath = input.path.split('/').map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/')
  const canonicalRequest = [input.method, canonicalPath, '', canonicalHeaders, signedHeaders, input.payloadHash].join('\n')
  const scope = `${day}/${input.region}/s3/aws4_request`
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, hex(await crypto.subtle.digest('SHA-256', encoder.encode(canonicalRequest)))].join('\n')
  let key: ArrayBuffer = await hmac(encoder.encode(`AWS4${input.secretAccessKey}`), day)
  for (const piece of [input.region, 's3', 'aws4_request']) key = await hmac(key, piece)
  const signature = hex(await hmac(key, toSign))
  // (the Host header is the request's own: it is signed, not sent by hand)
  const sent = Object.fromEntries(Object.entries(headers).filter(([name]) => name !== 'host'))
  return { ...sent, Authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` }
}

const hasS3 = (env: ExportStoreEnv): boolean => Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET_NAME)

async function putOverS3(env: ExportStoreEnv, key: string, parts: Uint8Array[]): Promise<void> {
  const host = `${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
  const path = `/${env.R2_BUCKET_NAME}/${key}`
  const headers = await signS3Request({
    method: 'PUT',
    host,
    path,
    region: 'auto',
    accessKeyId: env.R2_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
    now: new Date(),
    payloadHash: 'UNSIGNED-PAYLOAD',
    headers: { 'content-type': ZIP_TYPE },
  })
  const response = await fetch(`https://${host}${path}`, { method: 'PUT', headers, body: new Blob(parts, { type: ZIP_TYPE }) })
  if (!response.ok) throw new Error(`storage answered ${response.status}`)
}

/** Put the zip in storage. Throws when it could not be stored (the job then fails, in plain words). */
export async function storeExport(env: ExportStoreEnv, key: string, parts: Uint8Array[]): Promise<void> {
  if (env.ENVIRONMENT === 'development' && hasS3(env)) return putOverS3(env, key, parts)
  if (env.ASSETS) {
    await env.ASSETS.put(key, new Blob(parts, { type: ZIP_TYPE }), { httpMetadata: { contentType: ZIP_TYPE } })
    return
  }
  if (hasS3(env)) return putOverS3(env, key, parts)
  throw new Error('storage is not set up')
}
