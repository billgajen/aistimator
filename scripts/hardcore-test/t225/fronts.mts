// T-225: house fronts drawn to an exact scale, so the TRUE wall area is known (whole, and less its
// windows and doors). The first five are T-224's (senior-truth-t224.mts), drawn the same way; eight
// more have different things to take off: a garage door, patio doors, almost nothing, a lot of glass.
// Everything in metres; 1 m = 90 px. The truth is the numbers below and nothing else.
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { browserDeps } from '../browser.mjs'

export interface Opening { x: number; y: number; w: number; h: number; kind: 'door' | 'window' | 'garage' | 'patio' }
export interface Front { id: string; what: string; width: number; height: number; storeys: number; openings: Opening[] }
export const DOOR = { w: 0.76, h: 1.98 } // the region's own reference sizes (packages/shared/src/regions/gb.ts)
const win = (x: number, sill: number, w = 1.2, h = 1.05): Opening => ({ x, y: sill, w, h, kind: 'window' })
const door = (x: number): Opening => ({ x, y: 0, w: DOOR.w, h: DOOR.h, kind: 'door' })
const garage = (x: number, w = 2.4, h = 2.1): Opening => ({ x, y: 0, w, h, kind: 'garage' })
const patio = (x: number, w = 2.4, h = 2.1): Opening => ({ x, y: 0, w, h, kind: 'patio' })

export const FRONTS: Front[] = [
  // T-224's five
  { id: 'bungalow', what: 'a one-storey front, 9.0 m wide and 2.6 m to the eaves', width: 9.0, height: 2.6, storeys: 1, openings: [door(4.1), win(1.2, 0.9, 1.8), win(6.2, 0.9, 1.8)] },
  { id: 'terrace', what: 'a two-storey terraced front, 5.2 m wide and 5.3 m to the eaves', width: 5.2, height: 5.3, storeys: 2, openings: [door(0.7), win(2.6, 0.9, 1.6), win(0.6, 3.5), win(3.0, 3.5)] },
  { id: 'semi', what: 'a two-storey front, 7.4 m wide and 5.4 m to the eaves', width: 7.4, height: 5.4, storeys: 2, openings: [door(3.3), win(0.8, 0.9, 1.6), win(5.0, 0.9, 1.6), win(0.9, 3.6), win(3.1, 3.6), win(5.2, 3.6)] },
  { id: 'detached', what: 'a two-storey front, 11.0 m wide and 5.6 m to the eaves', width: 11.0, height: 5.6, storeys: 2, openings: [door(5.1), win(1.0, 0.9, 2.0), win(7.8, 0.9, 2.0), win(1.2, 3.7), win(4.9, 3.7), win(8.2, 3.7)] },
  { id: 'townhouse', what: 'a three-storey front, 6.0 m wide and 8.2 m to the eaves', width: 6.0, height: 8.2, storeys: 3, openings: [door(0.9), win(3.2, 0.9, 1.6), win(0.8, 3.6), win(3.6, 3.6), win(0.8, 6.3), win(3.6, 6.3)] },
  // T-225: eight more, with different things to take off
  { id: 'garage-front', what: 'a one-storey front with a garage door, 8.0 m wide and 2.7 m to the eaves', width: 8.0, height: 2.7, storeys: 1, openings: [garage(0.6), door(3.9), win(5.4, 0.9, 1.8)] },
  { id: 'patio-back', what: 'a two-storey rear wall with patio doors, 8.0 m wide and 5.2 m to the eaves', width: 8.0, height: 5.2, storeys: 2, openings: [patio(0.8), door(4.0), win(5.6, 0.9, 1.8), win(0.9, 3.5), win(3.4, 3.5), win(5.9, 3.5)] },
  { id: 'gable-end', what: 'a two-storey side wall with a door and one small window, 7.0 m wide and 5.0 m to the eaves', width: 7.0, height: 5.0, storeys: 2, openings: [door(1.0), win(4.6, 3.4, 0.6, 0.9)] },
  { id: 'glazed', what: 'a two-storey front with a lot of glass, 10.0 m wide and 5.5 m to the eaves', width: 10.0, height: 5.5, storeys: 2, openings: [door(4.6), win(0.7, 0.3, 3.0, 2.2), win(6.2, 0.3, 3.0, 2.2), win(0.8, 3.5, 2.0, 1.4), win(4.0, 3.5, 2.0, 1.4), win(7.2, 3.5, 2.0, 1.4)] },
  { id: 'cottage', what: 'a one-storey front with two small windows, 6.5 m wide and 2.5 m to the eaves', width: 6.5, height: 2.5, storeys: 1, openings: [door(2.9), win(0.9, 1.0, 0.9, 0.9), win(4.7, 1.0, 0.9, 0.9)] },
  { id: 'tall-semi', what: 'a three-storey front, 6.2 m wide and 7.9 m to the eaves', width: 6.2, height: 7.9, storeys: 3, openings: [door(0.8), win(3.2, 0.9, 1.8), win(0.7, 3.4), win(3.5, 3.4), win(0.7, 6.0), win(3.5, 6.0), win(2.3, 6.0, 0.6, 1.05)] },
  { id: 'ranch', what: 'a wide one-storey front with a double garage door, 14.0 m wide and 2.7 m to the eaves', width: 14.0, height: 2.7, storeys: 1, openings: [garage(0.7, 4.8), door(6.6), win(8.2, 0.9, 1.5), win(10.4, 0.9, 1.5), win(12.2, 0.9, 1.2)] },
  { id: 'plain', what: 'a two-storey wall with only a door, 9.0 m wide and 5.4 m to the eaves', width: 9.0, height: 5.4, storeys: 2, openings: [door(4.1)] },
]
export const grossOf = (f: Front) => Math.round(f.width * f.height * 10) / 10
export const netOf = (f: Front) => Math.round((f.width * f.height - f.openings.reduce((s, o) => s + o.w * o.h, 0)) * 10) / 10

function svgOf(f: Front): { svg: string; w: number; h: number } {
  const S = 90
  const pad = 2.2 // metres of ground, sky and garden around the house
  const roof = 1.6
  const W = Math.round((f.width + pad * 2) * S)
  const H = Math.round((f.height + roof + pad * 1.4) * S)
  const gx = pad * S
  const gy = H - 0.9 * S // the ground line
  const px = (m: number) => Math.round(m * S * 100) / 100
  let courses = ''
  // a course (brick and mortar) every 75 mm; alternate rows are offset by half a brick
  for (let i = 1; i * 0.075 < f.height; i++) courses += `<line x1="${gx}" x2="${gx + px(f.width)}" y1="${gy - px(i * 0.075)}" y2="${gy - px(i * 0.075)}" stroke="#7d4a3a" stroke-width="0.9"/>`
  let joints = ''
  for (let row = 0; row * 0.075 < f.height; row++) {
    const off = row % 2 ? 0.1125 : 0
    for (let x = off; x < f.width; x += 0.225) joints += `<line x1="${gx + px(x)}" x2="${gx + px(x)}" y1="${gy - px(row * 0.075)}" y2="${gy - px(Math.min(f.height, (row + 1) * 0.075))}" stroke="#7d4a3a" stroke-width="0.7"/>`
  }
  const openings = f.openings
    .map((o) => {
      const x = gx + px(o.x)
      const y = gy - px(o.y + o.h)
      const w = px(o.w)
      const h = px(o.h)
      if (o.kind === 'door') return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#2f4a3c" stroke="#f2efe6" stroke-width="5"/><circle cx="${x + w - 9}" cy="${y + h / 2}" r="3.5" fill="#d8c27a"/>`
      if (o.kind === 'garage') {
        let panels = ''
        for (let i = 1; i < 4; i++) panels += `<line x1="${x}" x2="${x + w}" y1="${y + (h * i) / 4}" y2="${y + (h * i) / 4}" stroke="#bfc3c7" stroke-width="3"/>`
        return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#e3e5e6" stroke="#f2efe6" stroke-width="5"/>${panels}`
      }
      if (o.kind === 'patio') return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#a9c4d6" stroke="#f2efe6" stroke-width="5"/><line x1="${x + w / 2}" x2="${x + w / 2}" y1="${y}" y2="${y + h}" stroke="#f2efe6" stroke-width="6"/><rect x="${x + w / 2 - 14}" y="${y + h / 2 - 12}" width="6" height="24" fill="#6d7a82"/>`
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#a9c4d6" stroke="#f2efe6" stroke-width="5"/><line x1="${x + w / 2}" x2="${x + w / 2}" y1="${y}" y2="${y + h}" stroke="#f2efe6" stroke-width="3"/>`
    })
    .join('')
  const eavesY = gy - px(f.height)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <rect width="${W}" height="${H}" fill="#cfe1ee"/>
    <rect x="0" y="${gy}" width="${W}" height="${H - gy}" fill="#8aa37b"/>
    <rect x="${gx + px(f.openings.find((o) => o.kind === 'door')!.x) - 20}" y="${gy}" width="${px(DOOR.w) + 40}" height="${H - gy}" fill="#b9b3a6"/>
    <polygon points="${gx - 30},${eavesY} ${gx + px(f.width) + 30},${eavesY} ${gx + px(f.width) - px(1.2)},${eavesY - px(roof)} ${gx + px(1.2)},${eavesY - px(roof)}" fill="#4d4f55"/>
    <rect x="${gx}" y="${eavesY}" width="${px(f.width)}" height="${px(f.height)}" fill="#a8634d"/>
    ${courses}${joints}${openings}
    <rect x="${gx - 20}" y="${eavesY - 6}" width="${px(f.width) + 40}" height="10" fill="#e9e6dc"/>
    <g transform="translate(${gx + px(f.width) + 40}, ${gy - px(1.07)})"><rect width="${px(0.58)}" height="${px(1.07)}" rx="6" fill="#3d5a44"/><rect y="-6" width="${px(0.58)}" height="10" rx="3" fill="#2c4233"/></g>
  </svg>`
  return { svg, w: W, h: H }
}

export type Image = { mimeType: string; base64: string }
export interface Fixture { id: string; what: string; images: Image[]; trueGross: number; trueNet: number; storeys: number; unit: string }

/** Draw every front into `outDir` (one PNG each) and give them back with their true sizes */
export async function drawnFixtures(outDir: string, only?: string[]): Promise<Fixture[]> {
  mkdirSync(outDir, { recursive: true })
  const { chromium } = browserDeps()
  const browser = await chromium.launch()
  const out: Fixture[] = []
  try {
    for (const f of FRONTS.filter((front) => !only || only.includes(front.id))) {
      const { svg, w, h } = svgOf(f)
      const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 })
      await page.setContent(`<html><body style="margin:0">${svg}</body></html>`)
      const file = path.join(outDir, `${f.id}.png`)
      await page.screenshot({ path: file, type: 'png' })
      await page.close()
      out.push({ id: f.id, what: f.what, images: [{ mimeType: 'image/png', base64: readFileSync(file).toString('base64') }], trueGross: grossOf(f), trueNet: netOf(f), storeys: f.storeys, unit: 'sqm' })
    }
  } finally {
    await browser.close()
  }
  return out
}
