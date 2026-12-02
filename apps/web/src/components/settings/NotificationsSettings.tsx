'use client'

import { useEffect, useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'

/**
 * T-152: Settings → Notifications. The same field and the same PUT /api/tenant
 * as before; it moved here from the business settings page.
 */
export function NotificationsSettings() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [userEmail, setUserEmail] = useState('')
  const [notificationEmail, setNotificationEmail] = useState('')
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  useEffect(() => {
    // T-225 (E6): read through apiFetch: a failure is a plain sentence, never an error's own text
    void apiFetch<{ user?: { email?: string }; tenant?: { notificationEmail?: string | null } }>('/api/tenant', { fallback: 'Could not load your settings' }).then((res) => {
      if (res.ok) {
        setUserEmail(res.data?.user?.email || '')
        setNotificationEmail(res.data?.tenant?.notificationEmail || '')
      } else {
        setMessage({ kind: 'error', text: res.message })
      }
      setLoading(false)
    })
  }, [])

  async function save() {
    setSaving(true)
    setMessage(null)
    const res = await apiFetch('/api/tenant', { method: 'PUT', json: { notificationEmail: notificationEmail.trim() || null }, fallback: 'That could not be saved. Try again.' })
    setMessage(res.ok ? { kind: 'ok', text: 'Saved' } : { kind: 'error', text: res.message })
    setSaving(false)
  }

  if (loading) {
    return (
      <div className="flex min-h-[200px] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    )
  }

  return (
    <div className="rounded-xl bg-surface p-6 shadow-warm">
      <h2 className="text-lg font-medium text-text-primary">Notifications</h2>
      <p className="mt-1 text-sm text-text-muted">Where we email you about new requests and quotes</p>

      <div className="mt-6">
        <label htmlFor="notification-email" className="block text-sm font-medium text-text-secondary">
          Send notifications to
        </label>
        <input
          id="notification-email"
          type="email"
          value={notificationEmail}
          onChange={(e) => setNotificationEmail(e.target.value)}
          placeholder={userEmail || 'Leave empty to use account email'}
          className="mt-1 w-full rounded-xl border border-border px-3 py-2 focus:border-primary focus:outline-none focus:ring-2"
        />
        <p className="mt-1 text-xs text-text-muted">
          Quote notifications will be sent to this email instead of your account email. Leave empty to use your
          account email{userEmail ? ` (${userEmail})` : ''}.
        </p>
      </div>

      <div className="mt-6 flex items-center justify-end gap-3">
        {message && (
          <span className={`text-sm ${message.kind === 'ok' ? 'text-secondary' : 'text-danger'}`} role="status">
            {message.text}
          </span>
        )}
        <button
          onClick={save}
          disabled={saving}
          className="inline-flex items-center rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Notifications'}
        </button>
      </div>
    </div>
  )
}
