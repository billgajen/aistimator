'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ServiceAreaMode } from '@qolumns/shared'
import { apiFetch } from '@/lib/api-fetch'
import { areaInputHint, formatAreaInput, parseAreaInput, postcodeListExample, postcodeListHint, unitWord } from '@/lib/service-area-input'

/**
 * T-226: where the business works (T-201's card, moved out of the Settings page): a postcode list or a
 * county/state list, a distance from its base, or both. A customer inside any part counts as inside.
 * The words follow the business's country ("ZIP code", "Postcode", miles or km), from the server.
 */

interface Answer {
  serviceArea: { mode: ServiceAreaMode; values: string[]; distance: { base: string; radius: number; unit: 'mi' | 'km'; found: boolean } | null }
  country: { postalLabel: string; postalNoun: string; postalExample: string; unit: 'mi' | 'km' }
  lookupAvailable: boolean
}

const NOT_LOADED = 'Your service area could not be loaded. Try again.'
const NOT_SAVED = 'Your service area could not be saved. Try again.'

const input = 'mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2'

/** `reloadKey`: the business's country; when it changes, the words and the unit are read again */
export function ServiceAreaSettings({ reloadKey }: { reloadKey?: string | null }) {
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [mode, setMode] = useState<ServiceAreaMode>('none')
  const [listText, setListText] = useState('')
  const [byDistance, setByDistance] = useState(false)
  const [radius, setRadius] = useState('')
  const [base, setBase] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const show = useCallback((data: Answer) => {
    setAnswer(data)
    setMode(data.serviceArea.mode)
    setListText(formatAreaInput(data.serviceArea.values, data.serviceArea.mode))
    setByDistance(data.serviceArea.distance !== null)
    setRadius(data.serviceArea.distance ? String(data.serviceArea.distance.radius) : '')
    setBase(data.serviceArea.distance?.base ?? '')
  }, [])

  useEffect(() => {
    let live = true
    void apiFetch<Answer>('/api/tenant/service-area', { fallback: NOT_LOADED }).then((res) => {
      if (!live) return
      if (res.ok) show(res.data)
      else setMessage({ ok: false, text: res.message })
    })
    return () => {
      live = false
    }
  }, [reloadKey, show])

  async function save() {
    setSaving(true)
    setMessage(null)
    const res = await apiFetch<Answer>('/api/tenant/service-area', {
      method: 'PUT',
      json: { mode, values: mode === 'none' ? [] : parseAreaInput(listText, mode), distance: byDistance ? { base, radius } : null },
      fallback: NOT_SAVED,
    })
    setSaving(false)
    if (!res.ok) return setMessage({ ok: false, text: res.message })
    show(res.data)
    setMessage({ ok: true, text: 'Service area saved.' })
  }

  if (!answer) {
    return (
      <div className="rounded-xl bg-surface p-6 shadow-warm" data-testid="service-area-settings">
        <h2 className="text-lg font-medium text-text-primary">Service Area</h2>
        <p className="mt-3 min-h-5 text-sm" role="status" aria-live="polite">
          {message ? <span className="text-danger">{message.text}</span> : <span className="text-text-muted">Loading…</span>}
        </p>
      </div>
    )
  }

  const { postalLabel, postalNoun, postalExample, unit } = answer.country
  const saved = answer.serviceArea.distance
  const shownUnit = saved && saved.unit !== unit ? saved.unit : unit
  const modes: { value: ServiceAreaMode; label: string; description: string }[] = [
    { value: 'none', label: 'No list', description: 'Take requests from anywhere, or set a distance below' },
    { value: 'postcode_allowlist', label: `${postalLabel} list`, description: `Take requests from the ${postalNoun}s you list` },
    { value: 'county_state', label: 'Counties or states', description: 'Take requests from the states, or counties with their state, you list' },
  ]

  return (
    <div className="rounded-xl bg-surface p-6 shadow-warm" data-testid="service-area-settings">
      <h2 className="text-lg font-medium text-text-primary">Service Area</h2>
      <p className="mt-1 text-sm text-text-muted">Where you take on work. Set a list, a distance from your base, or both: a customer inside either counts as inside.</p>

      <fieldset className="mt-6 space-y-4">
        <legend className="text-sm font-medium text-text-secondary">By list</legend>
        {modes.map((m) => (
          <label key={m.value} className="flex items-start gap-3">
            <input type="radio" name="serviceArea" value={m.value} checked={mode === m.value} onChange={() => setMode(m.value)} className="mt-1 h-4 w-4 border-border text-primary" />
            <span>
              <span className="block text-sm font-medium text-text-secondary">{m.label}</span>
              <span className="block text-xs text-text-muted">{m.description}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {mode !== 'none' && (
        <div className="mt-6">
          <label htmlFor="service-area-list" className="block text-sm font-medium text-text-secondary">
            {mode === 'postcode_allowlist' ? `${postalLabel}s you cover` : 'Counties or states you cover'}
          </label>
          <textarea
            id="service-area-list"
            value={listText}
            onChange={(e) => setListText(e.target.value)}
            placeholder={mode === 'postcode_allowlist' ? (postcodeListExample(postalExample) ? `For example ${postcodeListExample(postalExample)}` : '') : 'One per line\nFor example\nTexas\nHarris County, TX'}
            rows={4}
            className={input}
          />
          <p className="mt-1 text-xs text-text-muted">{mode === 'postcode_allowlist' ? postcodeListHint(postalNoun) : areaInputHint(mode)}</p>
        </div>
      )}

      <div className="mt-6 border-t border-border pt-6">
        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" checked={byDistance} onChange={(e) => setByDistance(e.target.checked)} className="mt-0.5 h-4 w-4 rounded-sm border-border text-primary" data-testid="service-area-by-distance" />
          <span>
            <span className="block text-sm font-medium text-text-secondary">By distance from your base</span>
            <span className="block text-xs text-text-muted">{mode === 'none' ? 'Take requests within this distance' : 'Also take requests within this distance, wherever they are on your list'}</span>
          </span>
        </label>

        {byDistance && (
          <div className="mt-4 grid gap-4 sm:grid-cols-[10rem_1fr]">
            <div>
              <label htmlFor="service-area-radius" className="block text-sm font-medium text-text-secondary">Distance</label>
              <div className="mt-1 flex items-center gap-2">
                <input id="service-area-radius" type="number" inputMode="decimal" min={1} max={1000} step="any" value={radius} onChange={(e) => setRadius(e.target.value)} className={`${input} mt-0 figure`} />
                <span className="text-sm text-text-secondary">{unitWord(shownUnit)}</span>
              </div>
            </div>
            <div>
              <label htmlFor="service-area-base" className="block text-sm font-medium text-text-secondary">Your base {postalNoun}</label>
              <input id="service-area-base" type="text" autoComplete="postal-code" maxLength={20} value={base} onChange={(e) => setBase(e.target.value)} placeholder={postalExample ? `For example ${postalExample}` : ''} className={input} />
            </div>
          </div>
        )}
        {byDistance && answer.lookupAvailable && (
          <p className="mt-3 text-xs text-text-muted">Distance is measured in a straight line between the centres of your {postalNoun} and the customer’s.</p>
        )}
        {byDistance && saved && !saved.found && (
          <p className="mt-3 text-xs text-text-muted" data-testid="service-area-not-found">
            {answer.lookupAvailable
              ? `We could not find this ${postalNoun} on a map, so the distance turns nobody away. Check it and save again.`
              : `We cannot measure distance from a ${postalNoun} here yet, so it turns nobody away. Your ${postalNoun} list still works.`}
          </p>
        )}
      </div>

      <div className="mt-6 flex items-center justify-end gap-4">
        <p className="min-h-5 text-sm" role="status" aria-live="polite">
          {message && <span className={message.ok ? 'text-secondary' : 'text-danger'}>{message.text}</span>}
        </p>
        <button onClick={() => void save()} disabled={saving} className="inline-flex items-center rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50">
          {saving ? 'Saving…' : 'Save Service Area'}
        </button>
      </div>
    </div>
  )
}
