'use client'

import { useCallback, useEffect, useState } from 'react'

interface CallChoice {
  id: string
  business: string
  kind: string
  placedOn: string | null
  status: string
  startedAt: string
  seconds: number
  endReason: string | null
  outcome: string | null
}
interface Row {
  at: number
  what: 'tool' | 'card'
  label: string
  ok: boolean
  note: string
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

/**
 * T-220: "What she did" on any call: each tool she called, how far into the call, whether it
 * worked, and when each card came up on the caller's screen. Read from the call's own record
 * (lib/assistant/timeline.ts). On the platform's test page only: its route answers nobody else.
 */
export function CallTimeline() {
  const [calls, setCalls] = useState<CallChoice[] | null>(null)
  const [chosen, setChosen] = useState('')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [kept, setKept] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)

  const load = useCallback(() => {
    fetch('/api/admin/voice-test/timeline')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((json: { calls: CallChoice[] }) => setCalls(json.calls))
      .catch(() => setProblem('The calls could not be read.'))
  }, [])
  useEffect(load, [load])

  useEffect(() => {
    if (!chosen) return
    setRows(null)
    setProblem(null)
    fetch(`/api/admin/voice-test/timeline?call=${encodeURIComponent(chosen)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((json: { rows: Row[]; kept: boolean }) => {
        setRows(json.rows)
        setKept(json.kept)
      })
      .catch(() => setProblem('That call could not be read.'))
  }, [chosen])

  return (
    <section className="mx-auto mt-10 max-w-5xl rounded-3xl border border-border bg-white p-6" data-testid="call-timeline">
      <h2 className="font-display text-2xl font-bold text-text-primary">What she did</h2>
      <p className="mt-1 text-sm text-text-secondary">Any call, newest first: each tool, its time in the call, whether it worked, and when each card came up on the caller&apos;s screen.</p>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 text-sm font-medium text-text-secondary">
          Call
          <select value={chosen} onChange={(e) => setChosen(e.target.value)} className="mt-1 block w-full rounded-xl border border-field px-3 py-2 text-text-primary" data-testid="timeline-call">
            <option value="">{calls === null ? 'Reading the calls…' : calls.length === 0 ? 'No calls yet' : 'Choose a call'}</option>
            {(calls ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {new Date(c.startedAt).toLocaleString()} · {c.business || 'a business'} · {c.kind.replace(/_/g, ' ')} · {clock(c.seconds)}{c.status === 'live' ? ' · live' : ''}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={load} className="inline-flex min-h-[44px] items-center rounded-xl border border-field bg-white px-4 text-sm font-semibold text-text-primary hover:bg-surface">
          Read again
        </button>
      </div>
      {problem ? <p className="mt-4 text-sm text-danger" role="alert">{problem}</p> : null}
      {chosen && rows !== null ? (
        rows.length === 0 ? (
          <p className="mt-4 text-sm text-text-secondary" data-testid="timeline-empty">{kept ? 'She called no tool on this call, and no card was shown.' : 'Nothing was kept for this call: it was made before this record was kept (29 Nov 2026).'}</p>
        ) : (
          <ol className="mt-5 divide-y divide-border border-y border-border" data-testid="timeline-rows">
            {rows.map((row, i) => (
              <li key={i} className="grid grid-cols-[3.5rem,1fr] gap-3 py-2.5 text-sm" data-testid="timeline-row" data-what={row.what} data-ok={row.ok}>
                <span className="figure text-text-muted">{clock(row.at)}</span>
                <span className="min-w-0">
                  <span className={`font-semibold ${row.ok ? 'text-text-primary' : 'text-danger'}`}>{row.label}</span>
                  <span className="block text-text-secondary">{row.note}</span>
                </span>
              </li>
            ))}
          </ol>
        )
      ) : null}
    </section>
  )
}
