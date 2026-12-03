'use client'

/**
 * T-227: the form's side of the line to the website it sits on (public/qolumns-app.js).
 *
 * The form only ever speaks to the page that framed it, by that page's origin. qolumns-app.js sends its own
 * origin in the frame's address (`parentOrigin`); without it (an old snippet) the browser's own record of who
 * framed the form is used. When neither is known, only the height is sent (it says nothing about anyone) and
 * everything else is kept back. The script checks the other way: a message counts only when it comes from our
 * origin and from the frame it made.
 */
import { useCallback, useEffect, useMemo } from 'react'
import { EMBED_NAMES } from '@qolumns/shared'

/** `value` when it is exactly an http(s) origin, else null */
export function exactOrigin(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return url.origin === value ? value : null
  } catch {
    return null
  }
}

/** The origin of the page that framed this one, or null when it is not known (or this page is not framed) */
export function framingOrigin(): string | null {
  if (typeof window === 'undefined' || window.parent === window) return null
  const fromParam = exactOrigin(new URLSearchParams(window.location.search).get('parentOrigin'))
  if (fromParam) return fromParam
  const ancestors = (window.location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins
  if (ancestors && ancestors.length > 0) return exactOrigin(ancestors[0])
  try {
    return document.referrer ? new URL(document.referrer).origin : null
  } catch {
    return null
  }
}

type FrameMessage =
  | { type: typeof EMBED_NAMES.resizeMessage; height: number }
  | { type: typeof EMBED_NAMES.readyMessage }
  | { type: typeof EMBED_NAMES.unavailableMessage }
  | { type: typeof EMBED_NAMES.escapeMessage }
  | { type: typeof EMBED_NAMES.submittedMessage; quoteId: string; quoteViewUrl: string }

/** Post to the framing page. Esc inside the form asks the page to close a floating panel. */
export function useFrameBridge(tenantKey: string) {
  const target = useMemo(() => framingOrigin(), [])
  const post = useCallback(
    (message: FrameMessage) => {
      if (typeof window === 'undefined' || window.parent === window) return
      const body = { ...message, tenantKey }
      if (target) window.parent.postMessage(body, target)
      else if (message.type === EMBED_NAMES.resizeMessage) window.parent.postMessage(body, '*')
    },
    [target, tenantKey]
  )

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent === window) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') post({ type: EMBED_NAMES.escapeMessage })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [post])

  return post
}
