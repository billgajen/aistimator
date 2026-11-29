import { NextResponse, type NextRequest } from 'next/server'
import { deviceOf, getAppTarget } from '@/lib/app-stores'

export const dynamic = 'force-dynamic'

/**
 * GET /get-app
 *
 * T-220: one address for "get the app" (the QR code beside the store badges holds it). An iPhone or
 * iPad goes to the App Store, an Android phone to Google Play, anything else to the home page's
 * section about the app. Nothing is kept of the visit.
 *
 * (The ticket named this address /app. That is the business portal's own home, so it could not be
 * given a second meaning.)
 */
export function GET(request: NextRequest) {
  const target = getAppTarget(deviceOf(request.headers.get('user-agent')))
  const response = NextResponse.redirect(new URL(target, request.url), 302)
  response.headers.set('Cache-Control', 'no-store')
  response.headers.set('Vary', 'User-Agent')
  return response
}
