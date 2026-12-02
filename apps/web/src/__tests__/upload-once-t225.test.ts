/**
 * T-225 (A2): a customer uploads each photo once.
 *
 * T-224 had the browser make a second, 1,280 px "vision copy" of every photo and upload it beside the
 * original. It was never read (the model charges an image the same whatever its size), so it only
 * doubled every upload. The making, the upload address and the worker's reading and setting are
 * gone. The clean-ups still delete a copy beside a photo: copies were uploaded for one day.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { visionPhotoKey } from '@qolumns/shared'
import { cleanUpStaleUploads } from '@/lib/stale-uploads'

const read = (file: string) => readFileSync(path.join(__dirname, '..', file), 'utf8')

describe('T-225 (A2): each photo is uploaded once', () => {
  it('the form makes no second copy for the photo reading, in either of its two uploads', () => {
    const widget = read('components/embed/EstimateWidget.tsx')
    expect(widget).not.toMatch(/\bvision|VisionPhoto/)
    // the small copy for small pictures (T-172) is untouched: made and sent in both uploads
    expect(widget.split('const small = await makeSmallPhoto(file)').length - 1).toBe(2)
    expect(widget.split('uploadSmallPhoto(small, smallUploadUrl),').length - 1).toBe(2)
    expect(existsSync(path.join(__dirname, '..', 'lib/vision-photo-client.ts'))).toBe(false)
  })

  it('the upload route hands out no address for one, and ignores a browser that still offers one', () => {
    const route = read('app/api/public/uploads/init/route.ts')
    expect(route).not.toMatch(/\bvision|VisionPhoto/)
    expect(route).toContain('...(smallUploadUrl && { smallUploadUrl }),')
  })

  it('a copy made on the one day they were uploaded still goes wherever its photo goes', async () => {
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
    expect(deleted).toEqual([['t1/a1.jpg', 't1/a2.pdf'], ['t1/a1.jpg.small'], [visionPhotoKey('t1/a1.jpg')]])
  })
})
