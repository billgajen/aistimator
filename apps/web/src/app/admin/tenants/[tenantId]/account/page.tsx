'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { accountDate, closeNameMatches } from '@qolumns/shared'
import type { ClosureView, ExportView } from '@/lib/account/copy'
import { apiFetch } from '@/lib/api-fetch'

/**
 * T-225 (E1): the admin's page for one business's data and account.
 *
 *   - "Make a copy of its data": the same copy the business can ask for itself. The business is
 *     emailed and downloads it signed in; this page shows the copy's state and never the file.
 *   - "Close this account": the same steps as the business's own "Close my account" (the name
 *     typed exactly; the plan set not to renew; new requests stopped; an email with the date and
 *     how to keep it), with a reason that is logged and never shown to the business.
 *   - "Keep this account": undo a closing.
 *   - For a business that has been deleted: the record of it (its id and the dates).
 *
 * Every action is written to the admin activity log by its route. Answers are read through
 * `apiFetch`. The destructive action is `danger`, apart from the others, never yellow.
 */

interface Deletion {
  closed_by: string | null
  closing_at: string
  delete_after: string
  purge_started_at: string
  files_deleted: number
  rows_deleted_at: string | null
  finished_at: string | null
}

interface AccountAnswer {
  tenantId: string
  businessName: string | null
  closure: ClosureView | null
  exports: ExportView[]
  deletion: Deletion | null
  undoDays: number
}

const NOT_LOADED = 'This business could not be read. Reload the page.'
const CARD = 'rounded-xl bg-surface p-6 shadow-warm'
const FIELD = 'mt-1 w-full rounded-lg border border-field bg-white px-3 py-2 text-sm text-text-primary focus:border-primary focus:outline-none focus:ring-2'
const PRIMARY = 'inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50'
const DANGER = 'inline-flex min-h-[44px] items-center justify-center rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white disabled:opacity-50'

const STATE_WORDS: Record<ExportView['status'], string> = { queued: 'Waiting to be made', working: 'Being made', ready: 'Ready for the business to download', failed: 'Could not be made', expired: 'Deleted on its date' }

export default function AdminTenantAccountPage({ params }: { params: { tenantId: string } }) {
  const [account, setAccount] = useState<AccountAnswer | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('')
  const [typed, setTyped] = useState('')
  const base = `/api/admin/tenants/${encodeURIComponent(params.tenantId)}`

  const load = useCallback(async () => {
    const res = await apiFetch<AccountAnswer>(`${base}/account`, { fallback: NOT_LOADED })
    if (res.ok && res.data) setAccount(res.data)
    else setMessage({ ok: false, text: res.ok ? NOT_LOADED : res.message })
  }, [base])

  useEffect(() => {
    void load()
  }, [load])

  async function act(path: string, json: Record<string, unknown> | undefined, done: string) {
    setBusy(true)
    setMessage(null)
    const res = await apiFetch(`${base}/${path}`, { method: 'POST', ...(json && { json }), fallback: 'That did not work. Nothing was changed.' })
    setMessage(res.ok ? { ok: true, text: done } : { ok: false, text: res.message })
    if (res.ok) {
      setReason('')
      setTyped('')
    }
    await load()
    setBusy(false)
  }

  const name = account?.businessName ?? ''
  const closure = account?.closure ?? null
  const close = (event: FormEvent) => {
    event.preventDefault()
    void act('close-account', { action: 'close', confirmName: typed, reason }, 'The account is closed. The business has been emailed the date and how to keep it.')
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6" data-testid="admin-tenant-account">
      <div>
        <Link href="/admin/tenants" className="text-sm text-primary hover:underline">
          Back to tenants
        </Link>
        <h1 className="mt-2 font-display text-2xl font-bold text-text-primary">{name || 'A business'}</h1>
        <p className="mt-1 text-sm text-text-muted">{params.tenantId}</p>
      </div>

      {message && (
        <p className={`rounded-xl p-4 text-sm ${message.ok ? 'bg-secondary-light text-secondary' : 'bg-danger-light text-danger'}`} role="status" data-testid="admin-account-message">
          {message.text}
        </p>
      )}

      {account?.deletion && (
        <section className={CARD} data-testid="admin-account-deletion">
          <h2 className="text-lg font-medium text-text-primary">{account.deletion.finished_at ? 'This account has been deleted' : 'This account is being deleted'}</h2>
          <dl className="mt-4 grid gap-2 text-sm text-text-secondary sm:grid-cols-2">
            <div>Closed: {accountDate(account.deletion.closing_at)}{account.deletion.closed_by ? ` (by ${account.deletion.closed_by === 'admin' ? 'an admin' : 'the business'})` : ''}</div>
            <div>Deletion began: {accountDate(account.deletion.purge_started_at)}</div>
            <div>Stored files deleted: {account.deletion.files_deleted}</div>
            <div>Rows deleted: {account.deletion.rows_deleted_at ? accountDate(account.deletion.rows_deleted_at) : 'not yet'}</div>
            <div>Finished: {account.deletion.finished_at ? accountDate(account.deletion.finished_at) : 'not yet'}</div>
          </dl>
        </section>
      )}

      {closure && (
        <>
          <section className={CARD} data-testid="admin-account-data">
            <h2 className="text-lg font-medium text-text-primary">A copy of its data</h2>
            <p className="mt-1 text-sm text-text-secondary">
              The same copy the business can ask for in its Settings. The business is emailed when it is ready and downloads it signed in. You are shown its state, never the file.
            </p>
            {account && account.exports.length > 0 && (
              <ul className="mt-4 divide-y divide-border text-sm text-text-secondary">
                {account.exports.map((item) => (
                  <li key={item.id} className="flex flex-wrap justify-between gap-2 py-2" data-status={item.status}>
                    <span>
                      {accountDate(item.createdAt)}, asked for by {item.by === 'admin' ? 'an admin' : 'the business'}
                    </span>
                    <span>
                      {STATE_WORDS[item.status]}
                      {item.keptUntil ? `, kept until ${item.keptUntil}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-6 flex justify-end">
              <button type="button" disabled={busy} onClick={() => act('data-export', undefined, 'The copy is being made. The business is emailed when it is ready.')} className={PRIMARY} data-testid="admin-data-export">
                Make a copy for this business
              </button>
            </div>
          </section>

          {closure.closing ? (
            <section className="rounded-xl border border-danger-line bg-danger-light p-6" data-testid="admin-account-closing">
              <h2 className="text-lg font-medium text-danger">
                Closed{closure.closedBy ? ` by ${closure.closedBy === 'admin' ? 'an admin' : 'the business'}` : ''} on {accountDate(closure.closedAt)}. It will be deleted on {accountDate(closure.deleteAfter)}.
              </h2>
              {closure.deletionStarted ? (
                <p className="mt-2 text-sm text-text-primary">The deletion has started. It can no longer be kept.</p>
              ) : (
                <form
                  className="mt-4"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void act('close-account', { action: 'keep', reason }, 'The account is open again. The business has been emailed.')
                  }}
                >
                  <label htmlFor="keep-reason" className="block text-sm font-medium text-text-primary">
                    Note for the log (optional; the business never sees it)
                  </label>
                  <input id="keep-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={FIELD} />
                  <div className="mt-4 flex justify-end">
                    <button type="submit" disabled={busy} className={PRIMARY} data-testid="admin-keep-account">
                      Keep this account
                    </button>
                  </div>
                </form>
              )}
            </section>
          ) : (
            <section className={CARD} data-testid="admin-account-close">
              <h2 className="text-lg font-medium text-text-primary">Close this account</h2>
              <p className="mt-1 text-sm text-text-secondary">
                The same as the business closing it: its plan is set not to renew, its form, quote link, assistant and WhatsApp stop taking requests at once, and it is emailed the date and how to keep
                the account. The account and everything in it is deleted {account?.undoDays ?? 14} days later.
              </p>
              {/* the destructive action sits apart: under a rule, with a wider gap */}
              <form className="mt-8 border-t border-border pt-6" onSubmit={close}>
                <label htmlFor="close-reason" className="block text-sm font-medium text-text-secondary">
                  Reason (required; the business never sees it)
                </label>
                <input id="close-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={FIELD} />
                <p className="mt-4 text-sm text-text-primary">Type the business’s name exactly as it is written here:</p>
                <p className="mt-2 break-words rounded-lg bg-background px-3 py-2 text-sm font-semibold text-text-primary">{name}</p>
                <label htmlFor="close-typed" className="mt-4 block text-sm font-medium text-text-secondary">
                  The business’s name
                </label>
                <input id="close-typed" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} className={FIELD} />
                <div className="mt-6 flex justify-end">
                  <button type="submit" disabled={busy || !reason.trim() || !closeNameMatches(typed, name)} className={DANGER} data-testid="admin-close-account">
                    Close this account
                  </button>
                </div>
              </form>
            </section>
          )}
        </>
      )}
    </div>
  )
}
