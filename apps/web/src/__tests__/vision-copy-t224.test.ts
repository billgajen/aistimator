/**
 * T-224 (A3): the vision copy of a photo, on the web side: made in the browser at upload, given an
 * address of its own by the upload route, and removed wherever the photo is removed. The rules
 * themselves (size, type, key) and the worker's reading are tested in the worker
 * (apps/worker/src/__tests__/cost-t224.test.ts).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { visionPhotoKey, VISION_PHOTO_MAX_EDGE } from '@qolumns/shared'
import { makeVisionPhoto, uploadVisionPhoto, visionPhotoDeclaration } from '@/lib/vision-photo-client'
import { cleanUpStaleUploads } from '@/lib/stale-uploads'

const read = (file: string) => readFileSync(path.join(__dirname, '..', file), 'utf8')

describe('T-224: the vision copy at upload', () => {
  it('is 1,280 px on its longest side, beside the original', () => {
    expect(VISION_PHOTO_MAX_EDGE).toBe(1280)
    expect(visionPhotoKey('tenants/t1/assets/a1.jpg')).toBe('tenants/t1/assets/a1.jpg.vision')
  })

  it('where no copy can be made there is none, and nothing fails', async () => {
    // no browser here: exactly the case of a browser that cannot make one
    expect(await makeVisionPhoto(new Blob(['x'], { type: 'image/jpeg' }))).toBeNull()
    expect(visionPhotoDeclaration(null)).toEqual({})
    expect(visionPhotoDeclaration(new Blob(['abc'], { type: 'image/webp' }))).toEqual({ vision: { contentType: 'image/webp', sizeBytes: 3 } })
    await expect(uploadVisionPhoto(null, 'https://example.invalid/x')).resolves.toBeUndefined()
    await expect(uploadVisionPhoto(new Blob(['abc'], { type: 'image/webp' }), undefined)).resolves.toBeUndefined()
  })

  it('the upload route gives a declared copy an address of its own, only for a photo, checked like the small copy', () => {
    const route = read('app/api/public/uploads/init/route.ts')
    expect(route).toContain("if (assetType === 'image' && isR2Configured() && visionPhotoDeclarationOk(file.vision)) {")
    expect(route).toContain('visionUploadUrl = await generateUploadUrl(visionPhotoKey(r2Key), file.vision.contentType, 3600, file.vision.sizeBytes)')
    expect(route).toContain('...(visionUploadUrl && { visionUploadUrl }),')
  })

  it('both of the form\'s uploads make it and send it beside the original', () => {
    const widget = read('components/embed/EstimateWidget.tsx')
    expect(widget.split('const vision = await makeVisionPhoto(file)').length - 1).toBe(2)
    expect(widget.split('...visionPhotoDeclaration(vision)').length - 1).toBe(2)
    expect(widget.split('uploadVisionPhoto(vision, visionUploadUrl),').length - 1).toBe(2)
  })

  it('it goes wherever its photo goes: unlinked uploads, a deleted test estimate, the demo\'s clean-up', async () => {
    expect(read('lib/test-estimate-delete.ts')).toContain('await deleteObjects(keys.map(visionPhotoKey))')
    expect(read('lib/demo/demo-cleanup.ts')).toContain('await opts.deleteObjects(keys.map(visionPhotoKey))')
    const deleted: string[][] = []
    const rows = [
      { id: 'a1', tenant_id: 't1', r2_key: 't1/a1.jpg', kind: 'image' },
      { id: 'a2', tenant_id: 't1', r2_key: 't1/a2.pdf', kind: 'document' },
    ]
    const db = {
      rpc: async () => ({ data: rows, error: null }),
      from: () => ({ delete: () => ({ in: () => ({ is: () => ({ select: async () => ({ data: rows.map((r) => ({ id: r.id })), error: null }) }) }) }) }),
    }
    const out = await cleanUpStaleUploads(db as never, { deleteObjects: async (keys) => (deleted.push(keys), keys.length) })
    expect(out.rows).toBe(2)
    expect(deleted).toEqual([['t1/a1.jpg', 't1/a2.pdf'], ['t1/a1.jpg.small'], ['t1/a1.jpg.vision']])
  })
})
