'use client'

import { useCallback, useEffect, useState } from 'react'
import { accountDate } from '@qolumns/shared'
import { ACCOUNT_SETTINGS_PATH, CLOSE_COPY, closingNoticeLine, type ClosureView } from '@/lib/account/copy'
import { apiFetch } from '@/lib/api-fetch'
import { CLOSURE_CHANGED_EVENT } from './DataAndAccount'

/**
 * T-225 (E1): the notice at the top of every dashboard page while an account is closing: the day
 * it is deleted, and "Keep my account". Nothing is shown for an open account, and nothing while
 * it loads.
 *
 * It asks once when the dashboard opens (not on every page change), and again when the Settings
 * section says the account was closed or kept. A closing is `danger` (design: Colour, "Meaning");
 * the way back is the standard button. No yellow.
 */
export function ClosingNotice() {
  const [closure, setClosure] = useState<ClosureView | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await apiFetch<{ closure?: ClosureView }>('/api/tenant/close-account')
    if (res.ok) setClosure(res.data?.closure ?? null)
  }, [])

  useEffect(() => {
    void load()
    const again = () => void load()
    window.addEventListener(CLOSURE_CHANGED_EVENT, again)
    return () => window.removeEventListener(CLOSURE_CHANGED_EVENT, again)
  }, [load])

  if (!closure?.closing) return null

  const keep = async () => {
    setBusy(true)
    setFailed(null)
    const res = await apiFetch<{ closure?: ClosureView }>('/api/tenant/close-account/keep', { method: 'POST', fallback: CLOSE_COPY.keepFailed })
    if (res.ok) {
      setClosure(res.data?.closure ?? null)
      window.dispatchEvent(new Event(CLOSURE_CHANGED_EVENT))
    } else setFailed(res.message)
    setBusy(false)
  }

  return (
    <div role="status" data-testid="closing-notice" className="mb-6 rounded-2xl border border-danger-line bg-danger-light p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm font-medium text-danger">{closingNoticeLine(accountDate(closure.deleteAfter))}</p>
        {closure.deletionStarted ? (
          <a href={ACCOUNT_SETTINGS_PATH} className="text-sm font-medium text-danger underline">
            Open Settings
          </a>
        ) : (
          <button
            type="button"
            onClick={keep}
            disabled={busy}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
            data-testid="closing-notice-keep"
          >
            {busy ? CLOSE_COPY.keeping : CLOSE_COPY.keep}
          </button>
        )}
      </div>
      {failed && <p className="mt-2 text-sm text-danger">{failed}</p>}
    </div>
  )
}
