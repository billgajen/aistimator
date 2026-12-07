'use client'

/**
 * T-223 (E4): Sign-ups. Platform admin only (the middleware and the route it reads check it).
 *
 * One row per business, newest first: when it signed up, where it came from (the first-visit
 * source kept since T-189), its answer to "How did you hear about us?", and which of four steps
 * it has done. The steps are worked out from what is already held (lib/signup-steps.ts); nothing
 * was recorded for this page, and no customer's details are on it.
 */
import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import { HEARD_FROM_QUESTION } from '@/lib/signup-heard'
import { SIGNUP_STEPS, type AdminSignupsResponse, type SignupListItem } from '@/lib/signup-steps'

const COULD_NOT_READ = 'The sign-ups could not be read. Try again.'
const HEAD = 'text-xs font-semibold uppercase tracking-wide text-text-muted'
const ROW = 'grid gap-x-6 gap-y-3 px-4 py-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,1.6fr)]'
// done is green with a tick; not done is the quiet grey outline. Each says which it is in words too.
const STEP_DONE = 'bg-secondary-light text-secondary'
const STEP_NOT = 'border border-border bg-surface text-text-muted'

function StepMark({ label, done }: { label: string; done: boolean }) {
  return (
    <li className={`inline-flex min-h-[24px] items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${done ? STEP_DONE : STEP_NOT}`} data-testid="signup-step" data-done={done ? 'yes' : 'no'}>
      {done ? (
        <svg className="h-3 w-3 shrink-0" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2.5 6.5l2.5 2.5 4.5-5.5" />
        </svg>
      ) : (
        <span className="h-2 w-2 shrink-0 rounded-full border border-field" aria-hidden="true" />
      )}
      {label}
      <span className="sr-only">{done ? ': done' : ': not yet'}</span>
    </li>
  )
}

export default function AdminSignupsPage() {
  const [items, setItems] = useState<SignupListItem[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (cursor: string | null) => {
    const result = await apiFetch<AdminSignupsResponse>(`/api/admin/signups${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { fallback: COULD_NOT_READ })
    if (!result.ok) {
      setError(result.message)
      if (!cursor) setState('failed')
      return
    }
    setError(null)
    setItems((shown) => (cursor ? [...shown, ...result.data.items] : result.data.items))
    setNextCursor(result.data.nextCursor)
    setState('ready')
  }, [])

  useEffect(() => {
    void load(null)
  }, [load])

  const showOlder = async () => {
    if (!nextCursor) return
    setLoadingMore(true)
    await load(nextCursor)
    setLoadingMore(false)
  }

  return (
    <div data-testid="admin-signups">
      <h1 className="text-2xl font-bold text-text-primary">Sign-ups</h1>
      <p className="mt-2 max-w-3xl text-text-secondary">
        Each business, newest first: where it came from, what it answered at sign-up, and how far it has got. The steps are read from what the business has done; nothing extra is recorded.
      </p>

      {error && (
        <div className="mt-4 rounded-xl bg-danger-light p-4 text-sm text-danger" role="alert" data-testid="signups-error">
          {error}
        </div>
      )}

      {state === 'loading' && <p className="mt-6 text-sm text-text-muted">Loading…</p>}

      {state === 'ready' && items.length === 0 && <p className="mt-6 rounded-xl bg-white p-6 text-sm text-text-secondary shadow-warm">No business has signed up yet.</p>}

      {state === 'ready' && items.length > 0 && (
        <div className="mt-6 overflow-hidden rounded-xl bg-white shadow-warm-md">
          <div className={`${ROW} hidden border-b border-border bg-background lg:grid`} aria-hidden="true">
            <span className={HEAD}>Business</span>
            <span className={HEAD}>Came from</span>
            <span className={HEAD}>Steps done</span>
          </div>
          <ul className="divide-y divide-border">
            {items.map((item) => (
              <li key={item.tenantId} className={ROW} data-testid="signup-row" data-tenant={item.tenantId}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-text-primary">{item.name}</span>
                    {item.testAccount && (
                      <span className="rounded-sm border border-border bg-surface px-1.5 py-0.5 text-xs text-text-muted" data-testid="signup-test-account">
                        Test account, not billed
                      </span>
                    )}
                  </div>
                  <code className="block break-all text-xs text-text-muted">{item.tenantId}</code>
                  <div className="mt-1 text-xs text-text-secondary">
                    Signed up <span className="figure" data-testid="signup-date">{new Date(item.signedUpAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                  </div>
                </div>

                <dl className="min-w-0 space-y-1 text-sm">
                  <div>
                    <dt className="sr-only">Came from</dt>
                    <dd className="text-text-primary" data-testid="signup-source">{item.cameFrom}</dd>
                  </div>
                  {/* T-237: the form no longer asks, so the line is shown only for an older sign-up that answered */}
                  {item.heardFrom && (
                    <div className="text-xs">
                      <dt className="inline text-text-muted">{HEARD_FROM_QUESTION} </dt>
                      <dd className="inline font-medium text-text-primary" data-testid="signup-heard">
                        {item.heardFrom}
                      </dd>
                    </div>
                  )}
                </dl>

                <div className="min-w-0">
                  <ul className="flex flex-wrap gap-2" aria-label={`Steps done: ${item.stepsDone} of ${SIGNUP_STEPS.length}`}>
                    {SIGNUP_STEPS.map((step) => (
                      <StepMark key={step.id} label={step.label} done={item.steps[step.id]} />
                    ))}
                  </ul>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {state === 'ready' && nextCursor && (
        <div className="mt-6">
          <button
            type="button"
            onClick={showOlder}
            disabled={loadingMore}
            className="min-h-[44px] rounded-lg border border-field bg-white px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface disabled:opacity-50"
            data-testid="signups-older"
          >
            {loadingMore ? 'Loading…' : 'Show older sign-ups'}
          </button>
        </div>
      )}
    </div>
  )
}
