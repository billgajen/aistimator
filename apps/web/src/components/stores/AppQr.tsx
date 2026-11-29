import { GET_APP_PATH } from '@/lib/app-stores'
import { qrMatrix } from '@/lib/qr'

/**
 * T-220: the small QR code beside the store badges on a desktop. It holds ONE address, ours
 * (GET_APP_PATH), which sends an iPhone to the App Store and an Android phone to Google Play. Drawn
 * on the server as a picture made of squares: no outside service, nothing loaded by the page.
 */
export function AppQr({ size = 84 }: { size?: number }) {
  const origin = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '')
  const matrix = qrMatrix(`${origin}${GET_APP_PATH}`)
  const margin = 2
  const n = matrix.length + margin * 2
  const d = matrix.flatMap((row, r) => row.map((dark, c) => (dark ? `M${c + margin} ${r + margin}h1v1h-1z` : ''))).join('')
  return (
    <svg viewBox={`0 0 ${n} ${n}`} width={size} height={size} role="img" aria-label="QR code: scan it with your phone to get the app" className="shrink-0 rounded-lg border border-border bg-white" shapeRendering="crispEdges" data-testid="app-qr">
      <path d={d} fill="#1B2823" />
    </svg>
  )
}
