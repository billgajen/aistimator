'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ASSISTANT_NAME, PHONE_PATH_WORDS, PHONE_TAKES, PHONE_TAKE_WORDS, rulesSummary, takeStates, type PhonePath, type PhoneRules, type PhoneTake } from '@qolumns/shared'
import type { PhoneView } from '@/lib/phone/view'
import { card, field } from '../parts'
import { NumberField } from './bits'

/**
 * T-230: section 2 of the Phone tab. The two paths as a simple switch, then "Which calls Murph takes"
 * as ticks. A tick that cannot work now is greyed, with one plain line saying why (phone-rules.ts
 * `takeStates`): a rule by time needs every call sent to Murph and a second phone for us to ring.
 */
export function RulesCard({ view, busy, fieldError, onRules, onRingPhone }: { view: PhoneView; busy: boolean; fieldError: { field: string; message: string } | null; onRules: (rules: PhoneRules) => void; onRingPhone: (typed: string) => void }) {
  const line = view.line!
  const rules = line.rules
  const states = takeStates(rules, { hasRingPhone: Boolean(line.ringPhone) })
  const [custom, setCustom] = useState(rules.custom ?? { from: '22:00', to: '07:00' })
  useEffect(() => setCustom(rules.custom ?? { from: '22:00', to: '07:00' }), [rules.custom])

  const choosePath = (path: PhonePath) => {
    if (path === rules.path) return
    // a path's sensible start: keeping your number, the calls you miss; your Murph number, she answers every call
    onRules(path === 'keep' ? { path, takes: ['unanswered', 'busy'], custom: null } : { path, takes: ['all'], custom: null })
  }
  const toggle = (take: PhoneTake, on: boolean) => {
    const next = new Set(rules.takes)
    if (on) next.add(take)
    else next.delete(take)
    if (take === 'all') {
      // all on: it is the only tick; all off: back to the calls missed and the calls while busy
      next.clear()
      for (const t of on ? (['all'] as const) : (['unanswered', 'busy'] as const)) next.add(t)
    }
    onRules({ path: rules.path, takes: PHONE_TAKES.filter((t) => next.has(t)), custom: next.has('custom') ? custom : null })
  }
  // the phone we ring: on the own path always (it enables the other ticks); on the keep path once Murph does not take every call
  const needsPhone = rules.path === 'own' || !rules.takes.includes('all')

  return (
    <section className={card} aria-labelledby="phone-path-title" data-testid="phone-rules">
      <div role="radiogroup" aria-label="How customers reach you" className="inline-flex rounded-xl bg-surface p-1">
        {(['keep', 'own'] as const).map((path) => (
          <button
            key={path}
            type="button"
            role="radio"
            aria-checked={rules.path === path}
            disabled={busy}
            onClick={() => choosePath(path)}
            className={`min-h-[44px] rounded-lg px-4 text-sm font-semibold transition-colors duration-hover-in ${rules.path === path ? 'bg-white text-text-primary shadow-warm' : 'text-text-secondary hover:text-text-primary'}`}
            data-testid={`phone-path-${path}`}
          >
            {PHONE_PATH_WORDS[path].title}
          </button>
        ))}
      </div>
      <h2 id="phone-path-title" className="mt-5 font-display text-2xl font-extrabold tracking-tight text-text-primary">{PHONE_PATH_WORDS[rules.path].title}</h2>
      <p className="mt-1 text-sm text-text-secondary">{PHONE_PATH_WORDS[rules.path].hint}</p>

      <fieldset className="mt-6" disabled={busy}>
        <legend className="font-display text-base font-bold text-text-primary">Which calls {ASSISTANT_NAME} takes</legend>
        <p className="mt-0.5 text-xs text-text-muted">Tick as many as you like.</p>
        <div className="mt-3 grid gap-2">
          {PHONE_TAKES.map((take) => {
            const s = states[take]
            return (
              <label key={take} className={`flex gap-3 rounded-xl border p-3 ${s.enabled ? 'cursor-pointer border-field bg-white has-[:checked]:border-primary has-[:checked]:bg-mint' : 'cursor-not-allowed border-border bg-surface'}`} data-testid={`phone-take-${take}`} data-enabled={s.enabled}>
                <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-primary)]" checked={s.checked} disabled={!s.enabled} onChange={(e) => toggle(take, e.target.checked)} aria-describedby={`take-${take}-hint`} />
                <span className="min-w-0 text-sm">
                  <span className={`block font-semibold ${s.enabled ? 'text-text-primary' : 'text-text-muted'}`}>{PHONE_TAKE_WORDS[take].label}</span>
                  <span id={`take-${take}-hint`} className={`block ${s.enabled ? 'text-text-secondary' : 'text-text-muted'}`}>{s.why ?? PHONE_TAKE_WORDS[take].hint}</span>
                  {take === 'custom' && s.checked && (
                    <span className="mt-2 flex flex-wrap items-center gap-2" data-testid="phone-custom">
                      <span className="text-text-secondary">Every day from</span>
                      <input type="time" aria-label="From" className={`${field} figure w-auto`} value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} onBlur={() => onRules({ ...rules, custom })} data-testid="phone-custom-from" />
                      <span className="text-text-secondary">to</span>
                      <input type="time" aria-label="To" className={`${field} figure w-auto`} value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} onBlur={() => onRules({ ...rules, custom })} data-testid="phone-custom-to" />
                    </span>
                  )}
                </span>
              </label>
            )
          })}
        </div>
      </fieldset>
      {fieldError?.field === 'rules' && <p role="alert" className="mt-3 text-sm text-danger" data-testid="phone-rules-error">{fieldError.message}</p>}

      <p className="mt-4 rounded-xl bg-mint px-4 py-3 text-sm text-text-primary" data-testid="phone-summary">{rulesSummary(rules)}</p>
      {rules.takes.includes('after_hours') && (
        <p className="mt-2 text-xs text-text-muted">Your opening hours are your availability in the calendar (weekdays 9 to 5 until you set them). <Link href="/app/calendar/availability" className="font-semibold text-primary underline underline-offset-2">Change them</Link></p>
      )}

      {needsPhone && (
        <div className="mt-5 max-w-sm">
          <NumberField
            id="phone-ring"
            label={rules.path === 'own' ? 'The phone we ring first' : 'Your other phone (for rules by time)'}
            hint={rules.path === 'own' ? `We ring it before ${ASSISTANT_NAME} answers, unless she takes every call.` : `Your mobile, say. Not the number that sends calls to ${ASSISTANT_NAME}: we ring it in your own time.`}
            value={line.ringPhone}
            placeholder={view.placeholder}
            error={fieldError?.field === 'ringPhone' ? fieldError.message : null}
            onSave={onRingPhone}
            testId="phone-ring"
            disabled={busy}
          />
        </div>
      )}
    </section>
  )
}
