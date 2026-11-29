'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { APP_LINE, STORE_ATTRIBUTION } from '@/lib/app-stores'
import { AppQr } from './AppQr'
import { StoreBadges } from './StoreBadges'

export const GET_THE_APP = 'Get the app'

/**
 * T-220: the portal's "Get the app": a menu item that opens a small panel with the two stores'
 * badges and, on a desktop, the QR code a phone scans. It is a dialog: Escape and the button close
 * it, the keyboard starts on Close, and focus goes back to the menu item.
 *
 * The panel is drawn on the page itself, not inside the menu: the menu slides in with a transform, and
 * anything "fixed" inside a transformed box is held to that box (the panel came out as wide as the
 * menu, found on its first screenshot).
 */
export function GetTheApp({ className = '', icon }: { className?: string; icon?: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    const from = opener.current
    return () => {
      window.removeEventListener('keydown', onKey)
      from?.focus()
    }
  }, [open])
  return (
    <>
      <button ref={opener} type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className={className} data-testid="get-the-app">
        {icon}
        <span className="min-w-0 flex-1 text-left">{GET_THE_APP}</span>
      </button>
      {open
        ? createPortal(
            <div className="fixed inset-0 z-[70] flex items-end justify-center bg-ink/40 p-3 sm:items-center" onClick={() => setOpen(false)} data-testid="get-the-app-overlay">
              <div role="dialog" aria-modal="true" aria-labelledby="get-the-app-title" className="w-full max-w-md rounded-3xl border border-border bg-white p-6 shadow-warm-lg sm:p-8" onClick={(e) => e.stopPropagation()} data-testid="get-the-app-panel">
                <h2 id="get-the-app-title" className="font-display text-2xl font-bold text-text-primary">{GET_THE_APP}</h2>
                <p className="mt-2 text-text-secondary">{APP_LINE}</p>
                <StoreBadges className="mt-5" qr={<AppQr />} testId="portal-store-badges" />
                <p className="mt-5 text-xs text-text-muted" data-testid="store-attribution">{STORE_ATTRIBUTION.join(' ')}</p>
                <p className="mt-6">
                  <button ref={close} type="button" onClick={() => setOpen(false)} className="inline-flex min-h-[44px] items-center rounded-xl border border-field bg-white px-5 text-sm font-semibold text-text-primary hover:bg-surface" data-testid="get-the-app-close">
                    Close
                  </button>
                </p>
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  )
}
