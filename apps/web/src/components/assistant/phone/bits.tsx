'use client'

import { useEffect, useState } from 'react'
import { phoneDisplay } from '@qolumns/shared'
import type { PhoneView } from '@/lib/phone/view'
import { field, quiet } from '../parts'

/**
 * T-230: what the Phone tab's pieces share: the one request, the Copy button, and the number field
 * (it takes the number as people write it, and shows what was saved in the country's own way).
 */

export type Sent = { view: PhoneView | null; error: string | null; field?: string; errors?: Record<string, string> }

export async function sendPhone(method: 'GET' | 'POST' | 'PUT', body?: unknown): Promise<Sent> {
  try {
    const response = await fetch('/api/assistant/phone', { method, ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    const json = (await response.json().catch(() => null)) as (PhoneView & { error?: { message?: string }; phone?: PhoneView; field?: string; errors?: Record<string, string> }) | null
    if (!response.ok) return { view: json?.phone ?? null, error: json?.error?.message ?? 'That did not work. Try again.', field: json?.field, errors: json?.errors }
    return { view: json, error: null }
  } catch {
    return { view: null, error: 'That did not work. Check your connection and try again.' }
  }
}

/** Copy a text (a number, a code) with one press */
export function CopyButton({ text, label = 'Copy', testId, small }: { text: string; label?: string; testId?: string; small?: boolean }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className={small ? 'inline-flex min-h-[44px] items-center rounded-lg border border-field bg-white px-3 text-xs font-semibold text-text-primary hover:bg-surface' : quiet}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        })
      }}
      aria-label={`${label}: ${text}`}
      data-testid={testId}
    >
      {copied ? 'Copied' : label}
    </button>
  )
}

/** A phone number field: saved when it loses focus; shows the saved number formatted, and the error under it */
export function NumberField(props: { id: string; label: string; hint?: string; value: string | null; placeholder: string; error: string | null; onSave: (typed: string) => void; testId: string; disabled?: boolean }) {
  const [typed, setTyped] = useState(props.value ? phoneDisplay(props.value) : '')
  useEffect(() => setTyped(props.value ? phoneDisplay(props.value) : ''), [props.value])
  const described = [props.hint ? `${props.id}-hint` : null, props.error ? `${props.id}-error` : null].filter(Boolean).join(' ') || undefined
  return (
    <div>
      <label htmlFor={props.id} className="text-sm font-semibold text-text-primary">{props.label}</label>
      <input
        id={props.id}
        className={`${field} figure mt-1`}
        inputMode="tel"
        autoComplete="tel"
        placeholder={props.placeholder}
        value={typed}
        disabled={props.disabled}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={described}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={() => {
          const was = props.value ? phoneDisplay(props.value) : ''
          if (typed.trim() !== was) props.onSave(typed)
        }}
        data-testid={props.testId}
      />
      {props.hint && <p id={`${props.id}-hint`} className="mt-1 text-xs text-text-muted">{props.hint}</p>}
      {props.error && <p id={`${props.id}-error`} role="alert" className="mt-1 text-sm text-danger" data-testid={`${props.testId}-error`}>{props.error}</p>}
    </div>
  )
}
