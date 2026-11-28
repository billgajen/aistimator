'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ASSISTANT_NAME, minutesLine, type MinutesState } from '@qolumns/shared'

/**
 * T-214: the assistant's minutes on the Billing page: used and allowed, with a bar. Drawn only for
 * a business the assistant is open for (for any other the answer is "not found", and nothing is
 * drawn).
 */
export function AssistantMinutes() {
  const [minutes, setMinutes] = useState<MinutesState | null>(null)
  useEffect(() => {
    fetch('/api/assistant')
      .then((res) => (res.ok ? (res.json() as Promise<{ minutes?: MinutesState }>) : null))
      .then((json) => json?.minutes && setMinutes(json.minutes))
      .catch(() => undefined)
  }, [])
  if (!minutes) return null
  return (
    <div className="mt-6 border-t border-border pt-6" data-testid="assistant-minutes">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium text-text-secondary">{ASSISTANT_NAME}, your assistant</p>
        <Link href="/app/assistant" className="text-sm font-semibold text-primary underline underline-offset-2">Open {ASSISTANT_NAME}</Link>
      </div>
      <p className="mt-1 text-2xl font-bold text-text-primary"><span className="figure">{minutes.usedMinutes}</span> <span className="text-base font-normal text-text-muted">of {minutes.limitMinutes} minutes {minutes.per === 'total' ? 'used' : 'used this month'}</span></p>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface" role="progressbar" aria-valuemin={0} aria-valuemax={minutes.limitMinutes} aria-valuenow={minutes.usedMinutes} aria-label={minutesLine(minutes)}>
        <div className={`h-full rounded-full ${minutes.level === 'limit' ? 'bg-danger' : minutes.level === 'warning' ? 'bg-tertiary' : 'bg-primary'}`} style={{ width: `${Math.round(minutes.share * 100)}%` }} />
      </div>
      <p className="mt-2 text-xs text-text-muted">{minutes.per === 'total' ? 'These are your free minutes. A plan gives you minutes every month.' : 'They start again each month.'} When they run out, customers are offered a call back in her place.</p>
    </div>
  )
}
