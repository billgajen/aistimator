'use client'

import { useCallback, useEffect, useState } from 'react'
import type { AssistantPace, AssistantSwitches, MinutesState } from '@qolumns/shared'
import type { KnowledgeView } from '@/lib/assistant/knowledge-portal'
import type { PortalCall } from '@/lib/assistant/portal'
import type { SetupState } from '@/lib/assistant/setup-rules'

/**
 * T-216: what the pieces of the AI Assistant page share: what the page is sent, the one way it is
 * loaded and saved, and the few classes and small controls every piece is drawn with. The guided
 * setup and the Settings tab are built from the same pieces, so a setting looks and saves the
 * same wherever it is met.
 */

export interface Question {
  id: string
  question: string
  answer: string | null
  asked_count: number
}

export interface Page {
  enabled: boolean
  switches: AssistantSwitches
  voice: string
  voices: string[]
  pace: AssistantPace
  greeting: string | null
  urgent: string | null
  tried: boolean
  minutes: MinutesState
  testMinutes: MinutesState
  engine: 'gemini' | 'openai'
  questions: Question[]
  calls: PortalCall[]
  limits: { greeting: number; urgent: number; answer: number; keepDays: number }
  // T-216
  setup: SetupState
  knowledge: KnowledgeView
  notes: string | null
  /** The business's website, when we have it, to fill in "Read my website" */
  website: string | null
  /** The calendar is open for the business, and it has saved its hours */
  calendar: { open: boolean; saved: boolean }
  /** T-217: the "something to confirm" email did not go: what happened, and what puts it right */
  knowledgeEmail?: { state: 'refused' | 'failed'; words: string } | null
  newCalls: number
}

export const card = 'rounded-2xl bg-white p-5 shadow-warm-md sm:p-6'
export const h2 = 'font-display text-lg font-bold text-text-primary'
export const field = 'w-full min-h-[44px] rounded-lg border border-field bg-white px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2'
export const quiet = 'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-field bg-white px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface disabled:opacity-50'
export const main = 'inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-50'
export const link = 'min-h-[44px] text-sm font-semibold text-primary underline underline-offset-2 disabled:opacity-50'
export const linkQuiet = 'min-h-[44px] text-sm font-semibold text-text-secondary underline underline-offset-2 disabled:opacity-50'
export const choice = 'flex cursor-pointer gap-2.5 rounded-xl border border-field bg-white p-3 has-[:checked]:border-primary has-[:checked]:bg-mint'

export function Bar({ state, label }: { state: MinutesState; label: string }) {
  const percent = Math.round(state.share * 100)
  return (
    <div data-testid="minutes">
      <p className="text-sm font-semibold text-text-primary">{label}</p>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface" role="progressbar" aria-valuemin={0} aria-valuemax={state.limitMinutes} aria-valuenow={state.usedMinutes} aria-label={label}>
        <div className={`h-full rounded-full ${state.level === 'limit' ? 'bg-danger' : state.level === 'warning' ? 'bg-tertiary' : 'bg-primary'}`} style={{ width: `${Math.max(percent, state.usedSeconds > 0 ? 2 : 0)}%` }} />
      </div>
    </div>
  )
}

export function Toggle({ id, checked, onChange, title, note, disabled }: { id: string; checked: boolean; onChange: (on: boolean) => void; title: string; note: string; disabled?: boolean }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-3 py-3">
      <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-primary)]" />
      <span className="min-w-0 text-sm">
        <span className="block font-semibold text-text-primary">{title}</span>
        <span className="block text-text-secondary">{note}</span>
      </span>
    </label>
  )
}

/** What was just saved, or why it was not: one line, said to a screen reader too */
export function Said({ note, error }: { note: string | null; error: string | null }) {
  if (!note && !error) return null
  return (
    <p role={error ? 'alert' : 'status'} className={`rounded-xl px-4 py-3 text-sm font-semibold ${error ? 'border border-danger-line bg-danger-light text-danger' : 'border border-secondary-line bg-secondary-light text-secondary'}`} data-testid="assistant-saved">
      {error ?? note}
    </p>
  )
}

export type Save = (change: Record<string, unknown>, said?: string | null) => Promise<boolean>

export interface PageState {
  page: Page | null
  failed: boolean
  note: string | null
  error: string | null
  say: (note: string | null, error?: string | null) => void
  load: () => void
  save: Save
  /** A teaching route answered with what she knows now */
  setKnowledge: (knowledge: KnowledgeView) => void
  /** One call changed (its status): the list keeps its order, and everything counted from it follows */
  patchCall: (id: string, change: Partial<PortalCall>) => void
}

const CANNOT_REACH = 'We could not reach the server. Check your connection and try again.'

/** The page, loaded once, and the one way a setting is saved (what was sent is changed, nothing else) */
export function useAssistantPage(): PageState {
  const [page, setPage] = useState<Page | null>(null)
  const [failed, setFailed] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    fetch('/api/assistant')
      .then((res) => (res.ok ? (res.json() as Promise<Page>) : Promise.reject(new Error('failed'))))
      .then(setPage)
      .catch(() => setFailed(true))
  }, [])
  useEffect(load, [load])

  const say = useCallback((next: string | null, problem: string | null = null) => {
    setNote(next)
    setError(problem)
  }, [])

  const save = useCallback<Save>(async (change, said = 'Saved.') => {
    setError(null)
    setNote(null)
    try {
      const res = await fetch('/api/assistant', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) })
      const json = (await res.json().catch(() => null)) as (Page & { error?: { message?: string } }) | null
      if (!res.ok || !json?.switches) {
        setError(json?.error?.message ?? 'That could not be saved. Please try again.')
        return false
      }
      setPage(json)
      setNote(said)
      return true
    } catch {
      setError(CANNOT_REACH)
      return false
    }
  }, [])

  const setKnowledge = useCallback((knowledge: KnowledgeView) => setPage((now) => (now ? { ...now, knowledge } : now)), [])

  const patchCall = useCallback((id: string, change: Partial<PortalCall>) => setPage((now) => (now ? { ...now, calls: now.calls.map((c) => (c.id === id ? { ...c, ...change } : c)) } : now)), [])

  return { page, failed, note, error, say, load, save, setKnowledge, patchCall }
}

/**
 * One request to a teaching route. Answers with what she knows now (and anything else the route
 * said), or with the reason it was refused, in the route's own words.
 */
export async function teach<More = Record<string, unknown>>(path: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', body?: Record<string, unknown>): Promise<{ ok: true; knowledge: KnowledgeView & More } | { ok: false; message: string }> {
  try {
    const res = await fetch(path, { method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    const json = (await res.json().catch(() => null)) as ((KnowledgeView & More) & { error?: { message?: string } }) | null
    if (!res.ok || !json?.sources) return { ok: false, message: json?.error?.message ?? 'That could not be done. Please try again.' }
    return { ok: true, knowledge: json }
  } catch {
    return { ok: false, message: CANNOT_REACH }
  }
}

export const lengthOf = (seconds: number) => (seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60 ? `${seconds % 60} s` : ''}`.trim() : `${seconds} s`)
