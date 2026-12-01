/**
 * T-222: put one file the business chose into its private storage, from the page. Two steps (ask
 * our API where to put it, then put it there), and every way either can fail is answered with a
 * plain sentence: this never throws, and never shows an error's own text.
 */
import { apiFetch } from '@/lib/api-fetch'

export type Uploaded = { ok: true; assetId: string } | { ok: false; message: string }

const FAILED = 'That file could not be uploaded. Check your connection and try again.'

export async function uploadDocument(file: File): Promise<Uploaded> {
  const init = await apiFetch<{ uploads?: Array<{ assetId: string; uploadUrl: string; method: string }> }>('/api/uploads/init', {
    method: 'POST',
    json: { files: [{ fileName: file.name, contentType: file.type, sizeBytes: file.size }] },
    fallback: 'That file cannot be uploaded. Check its type and size, and try again.',
  })
  if (!init.ok) return { ok: false, message: init.message }
  const target = init.data.uploads?.[0]
  if (!target?.assetId || !target.uploadUrl) return { ok: false, message: FAILED }
  try {
    const put = await fetch(target.uploadUrl, { method: target.method || 'PUT', headers: { 'Content-Type': file.type }, body: file, signal: AbortSignal.timeout(120_000) })
    // the file did not arrive: it used to be assumed that it had, and a job was started on nothing
    if (!put.ok) return { ok: false, message: FAILED }
  } catch {
    return { ok: false, message: FAILED }
  }
  return { ok: true, assetId: target.assetId }
}
