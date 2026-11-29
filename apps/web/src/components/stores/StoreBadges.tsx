'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { BADGE_MIN_HEIGHT, badgeBox, deviceOf, showsQr, storeOrder, type Device } from '@/lib/app-stores'

/**
 * T-220: the two stores' own badges, side by side, each a link to the app's page in its store.
 *
 * Both are always there. A phone's own store comes first (the App Store on an iPhone or iPad,
 * Google Play on Android); anything else gets both and, where one is given, a small QR code that a
 * phone scans to reach its own store. The page is built without knowing the device, so it starts as
 * "anything else" and puts the order right as soon as it is on the device.
 *
 * The artwork is the stores' own (lib/app-stores.ts says where each file came from): drawn at one
 * height, never under 40 px, with the clear space each store asks for, and nothing laid over it.
 */
export function StoreBadges({ size = 'regular', qr = null, qrNote = 'Scan with your phone', className = '', testId = 'store-badges' }: { size?: 'regular' | 'small'; qr?: ReactNode; qrNote?: string; className?: string; testId?: string }) {
  const [device, setDevice] = useState<Device>('other')
  useEffect(() => {
    setDevice(deviceOf(navigator.userAgent, navigator.maxTouchPoints))
  }, [])
  const height = size === 'small' ? BADGE_MIN_HEIGHT : 48
  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-3 ${className}`} data-testid={testId} data-device={device}>
      {storeOrder(device).map((store) => {
        const box = badgeBox(store, height)
        return (
          <a key={store.id} href={store.url} target="_blank" rel="noopener" className="inline-block rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" style={{ padding: box.pad }} data-testid="store-badge" data-store={store.id}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the store's own file, drawn at its own proportions */}
            <img src={store.badge} alt={store.alt} width={box.width} height={box.height} style={{ width: box.width, height: box.height, maxWidth: 'none' }} decoding="async" />
          </a>
        )
      })}
      {qr && showsQr(device) ? (
        <div className="hidden items-center gap-3 pl-2 lg:flex" data-testid="store-qr">
          {qr}
          <span className="max-w-[7rem] text-xs text-text-secondary">{qrNote}</span>
        </div>
      ) : null}
    </div>
  )
}
