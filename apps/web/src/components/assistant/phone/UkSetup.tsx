'use client'

import { useEffect, useRef, useState } from 'react'
import { ASSISTANT_NAME, UK_FIELD_LABEL, UK_FIELDS, phoneDisplay, UK_ID_MAX_BYTES, UK_ID_TYPES, UK_WAITING_LINE, type UkDetails, type UkField } from '@qolumns/shared'
import type { CompanyMatch } from '@/lib/phone/companies-house'
import type { PhoneView } from '@/lib/phone/view'
import { card, choice, field, link, main, quiet } from '../parts'

/**
 * T-231: a UK business's phone line, before it has a number. The UK phone regulator's rules mean a
 * business registers itself before it can use a UK number, so "Set up <the assistant>'s phone line" opens one
 * short screen, "Confirm your business details", filled in from what we already hold. A limited
 * company finds itself on the register (Companies House) and its number and registered address are
 * filled in. Then: waiting for approval, refused (with the reason, the field to fix, and the upload
 * of identity documents only when they were asked for), or approved while the number is set up.
 */

export type UkView = NonNullable<PhoneView['uk']>
type Errors = Partial<Record<UkField, string>>
export type UkSend = (body: Record<string, unknown>) => Promise<{ errors?: Errors; error?: string | null }>

const bigTitle = 'font-display text-2xl font-extrabold tracking-tight text-text-primary'
const day = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })

/** The waiting, refused and approved states; the form itself is UkConfirm */
export function UkStatus({ uk, formOpen, onFix }: { uk: UkView; formOpen: boolean; onFix: () => void }) {
  if (uk.approval === 'pending') {
    return (
      <div className="rounded-xl bg-mist p-4" role="status" data-testid="uk-waiting">
        <p className="flex items-center gap-2 font-semibold text-text-primary">
          <span className="relative inline-flex h-2.5 w-2.5" aria-hidden="true"><span className="absolute inset-0 rounded-full bg-primary" /></span>
          Waiting for approval
        </p>
        <p className="mt-1 text-sm text-text-secondary">{UK_WAITING_LINE} {ASSISTANT_NAME} keeps answering on your website and quote link meanwhile. We email you when your line is ready.</p>
        {uk.submittedAt && <p className="mt-2 text-xs text-text-muted">Sent {day(uk.submittedAt)} for {uk.details.businessName}.</p>}
      </div>
    )
  }
  if (uk.approval === 'approved') {
    return (
      <div className="rounded-xl bg-secondary-light p-4 text-secondary" role="status" data-testid="uk-approved">
        <p className="font-semibold">Your business is approved</p>
        <p className="mt-1 text-sm">We are setting up your number now. We email you as soon as it is ready.</p>
      </div>
    )
  }
  if (uk.approval === 'rejected') {
    return (
      <div className="rounded-xl border border-danger-line bg-danger-light p-4 text-danger" role="alert" data-testid="uk-rejected">
        <p className="font-semibold">Your details were not approved yet</p>
        <p className="mt-1 text-sm" data-testid="uk-reason">{uk.refusal?.message}</p>
        <p className="mt-2 text-sm">{uk.needsId ? 'Add your documents below, then send them.' : 'Fix the details below and send them again. It costs nothing.'}</p>
        {!formOpen && !uk.needsId && <button type="button" className={`${quiet} mt-3`} onClick={onFix} data-testid="uk-fix">Fix my details</button>}
      </div>
    )
  }
  return null
}

function Field(props: { id: UkField; details: UkDetails; set: (f: UkField, v: string) => void; errors: Errors; hint?: string; type?: string; autoComplete?: string; inputMode?: 'tel' | 'email' | 'url' | 'text'; optional?: boolean; wide?: boolean }) {
  const error = props.errors[props.id]
  const described = [props.hint ? `uk-${props.id}-hint` : null, error ? `uk-${props.id}-error` : null].filter(Boolean).join(' ') || undefined
  return (
    <div className={props.wide ? 'sm:col-span-2' : undefined}>
      <label htmlFor={`uk-${props.id}`} className="text-sm font-semibold text-text-primary">
        {UK_FIELD_LABEL[props.id]}
        {props.optional && <span className="font-normal text-text-muted"> (optional)</span>}
      </label>
      <input
        id={`uk-${props.id}`}
        name={props.id}
        className={`${field} mt-1 ${props.id === 'mobile' || props.id === 'companyNumber' || props.id === 'postcode' ? 'figure' : ''}`}
        type={props.type ?? 'text'}
        inputMode={props.inputMode}
        autoComplete={props.autoComplete}
        value={props.details[props.id]}
        onChange={(e) => props.set(props.id, e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        data-testid={`uk-${props.id}`}
      />
      {props.hint && <p id={`uk-${props.id}-hint`} className="mt-1 text-xs text-text-muted">{props.hint}</p>}
      {error && <p id={`uk-${props.id}-error`} role="alert" className="mt-1 text-sm text-danger" data-testid={`uk-${props.id}-error`}>{error}</p>}
    </div>
  )
}

/** "Find your company": the register searched as the business types its name */
function FindCompany({ onPick, onManual }: { onPick: (m: CompanyMatch) => void; onManual: () => void }) {
  const [words, setWords] = useState('')
  const [matches, setMatches] = useState<CompanyMatch[] | null>(null)
  const [state, setState] = useState<'idle' | 'looking' | 'failed'>('idle')
  const asked = useRef(0)
  useEffect(() => {
    const q = words.trim()
    if (q.length < 2) {
      setMatches(null)
      return
    }
    const id = ++asked.current
    const timer = setTimeout(() => {
      setState('looking')
      void fetch(`/api/assistant/phone/companies?q=${encodeURIComponent(q)}`)
        .then(async (r) => ({ ok: r.ok, json: (await r.json().catch(() => null)) as { matches?: CompanyMatch[] } | null }))
        .then(({ ok, json }) => {
          if (id !== asked.current) return
          setState(ok ? 'idle' : 'failed')
          setMatches(ok ? (json?.matches ?? []) : null)
        })
        .catch(() => id === asked.current && setState('failed'))
    }, 300)
    return () => clearTimeout(timer)
  }, [words])

  return (
    <div className="rounded-xl bg-surface p-4" data-testid="uk-find">
      <label htmlFor="uk-find-input" className="text-sm font-semibold text-text-primary">Find your company</label>
      <input id="uk-find-input" className={`${field} mt-1`} type="search" autoComplete="organization" placeholder="Your company’s name or number" value={words} onChange={(e) => setWords(e.target.value)} aria-describedby="uk-find-hint" data-testid="uk-find-input" />
      <p id="uk-find-hint" className="mt-1 text-xs text-text-muted" data-testid="uk-find-hint">Type your company’s name, or its company number, such as 01234567. From the official register, Companies House. Picking your company fills in its number and registered address.</p>
      <div aria-live="polite">
        {state === 'looking' && <p className="mt-3 text-sm text-text-secondary">Looking…</p>}
        {state === 'failed' && <p className="mt-3 text-sm text-danger">The register did not answer. Try again, or enter the details yourself.</p>}
        {matches && state !== 'looking' && matches.length === 0 && <p className="mt-3 text-sm text-text-secondary">No open company by that name or number.</p>}
        {matches && matches.length > 0 && (
          <ul className="mt-3 grid gap-2" data-testid="uk-matches">
            {matches.map((m) => (
              <li key={m.number}>
                <button type="button" onClick={() => onPick(m)} className="w-full rounded-xl border border-field bg-white p-3 text-left transition-colors duration-hover-in hover:border-primary hover:bg-mint" data-testid={`uk-match-${m.number}`}>
                  <span className="block text-sm font-semibold text-text-primary">{m.name}</span>
                  <span className="figure block text-xs text-text-secondary">{m.number}</span>
                  <span className="block text-xs text-text-secondary">{m.addressText}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <button type="button" className={`${link} mt-2`} onClick={onManual} data-testid="uk-manual">Enter the details yourself</button>
    </div>
  )
}

/** What each file is, as the phone company names it */
const ID_KINDS = [
  { value: 'passport', label: 'Passport' },
  { value: 'government_issued_document', label: 'Driving licence or other photo ID' },
] as const
const ADDRESS_KINDS = [
  { value: 'utility_bill', label: 'Utility bill (gas, electricity, water, phone)' },
  { value: 'tax_document', label: 'Council tax bill or other tax letter' },
  { value: 'rental_receipt', label: 'Tenancy agreement or rent receipt' },
] as const

export type IdFiles = { id: File; address: File; idType: string; addressType: string }

/** The upload asked for only when a sole trader's details were refused for want of identity: photo ID and proof of address */
export function IdUpload({ busy, send }: { busy: boolean; send: (files: IdFiles) => void }) {
  const [files, setFiles] = useState<{ id?: File; address?: File }>({})
  const [types, setTypes] = useState<{ id: string; address: string }>({ id: ID_KINDS[0].value, address: ADDRESS_KINDS[0].value })
  const [error, setError] = useState<string | null>(null)
  const take = (which: 'id' | 'address', file: File | undefined) => {
    setError(null)
    if (!file) return
    if (!UK_ID_TYPES[file.type]) return setError('Use a PDF, JPG or PNG file.')
    if (file.size > UK_ID_MAX_BYTES) return setError('Each file can be up to 5 MB.')
    setFiles((f) => ({ ...f, [which]: file }))
  }
  return (
    <div className="mt-5 rounded-xl border border-field bg-white p-4" data-testid="uk-upload">
      <p className="font-semibold text-text-primary">Your documents</p>
      <p className="mt-1 text-sm text-text-secondary">A photo ID, and a proof of your address from the last year. The names and address must match the details you sent. They go only to the phone company for this check, are kept privately, and are deleted once you are approved. Nobody else sees them.</p>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        {(['id', 'address'] as const).map((which) => (
          <div key={which}>
            <label htmlFor={`uk-type-${which}`} className="text-sm font-semibold text-text-primary">{which === 'id' ? 'Photo ID' : 'Proof of address'}</label>
            <select id={`uk-type-${which}`} className={`${field} mt-1`} value={types[which]} onChange={(e) => setTypes((t) => ({ ...t, [which]: e.target.value }))} data-testid={`uk-type-${which}`}>
              {(which === 'id' ? ID_KINDS : ADDRESS_KINDS).map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
            <input aria-label={which === 'id' ? 'Photo ID file' : 'Proof of address file'} type="file" accept="application/pdf,image/jpeg,image/png" className="mt-2 block w-full text-sm text-text-secondary file:mr-3 file:min-h-[44px] file:rounded-lg file:border file:border-field file:bg-white file:px-3 file:text-sm file:font-semibold file:text-text-primary" onChange={(e) => take(which, e.target.files?.[0])} data-testid={`uk-file-${which}`} />
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-text-muted">PDF, JPG or PNG, up to 5 MB each.</p>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      <button type="button" className={`${main} mt-4`} disabled={busy || !files.id || !files.address} onClick={() => files.id && files.address && send({ id: files.id, address: files.address, idType: types.id, addressType: types.address })} data-testid="uk-upload-send">{busy ? 'Sending…' : 'Send my documents'}</button>
    </div>
  )
}

/** "Confirm your business details": every field filled from what we hold, every field editable */
export function UkConfirm({ uk, busy, send, onCancel }: { uk: UkView; busy: boolean; send: UkSend; onCancel: (() => void) | null }) {
  // a saved mobile shown the readable way (+44 7700 900123)
  const [details, setDetails] = useState<UkDetails>({ ...uk.details, mobile: uk.details.mobile.startsWith('+') ? phoneDisplay(uk.details.mobile) : uk.details.mobile })
  const [errors, setErrors] = useState<Errors>(uk.refusal?.field ? { [uk.refusal.field]: uk.refusal.message } : {})
  const [manual, setManual] = useState(!uk.search || Boolean(uk.details.companyNumber))
  const [error, setError] = useState<string | null>(null)
  const set = (f: UkField, v: string) => {
    setDetails((d) => ({ ...d, [f]: v }))
    setErrors((e) => ({ ...e, [f]: undefined }))
  }
  const company = details.kind === 'company'
  const pick = (m: CompanyMatch) => {
    setDetails((d) => ({ ...d, businessName: m.name, companyNumber: m.number, line1: m.address.line1, line2: m.address.line2, city: m.address.city, postcode: m.address.postcode }))
    setErrors({})
    setManual(true)
  }
  const submit = async (form: HTMLFormElement) => {
    setError(null)
    // send what the fields show: a value a browser fills in (autofill) does not always reach the page's own copy
    const shown = new FormData(form)
    const sent: UkDetails = { ...details }
    for (const f of UK_FIELDS) {
      const v = shown.get(f)
      if (typeof v === 'string') sent[f] = v
    }
    setDetails(sent)
    const r = await send({ action: 'register', details: sent })
    if (r.errors) setErrors(r.errors)
    if (r.error && !r.errors) setError(r.error)
  }
  const fieldProps = { details, set, errors }

  return (
    <section className={card} aria-labelledby="uk-title" data-testid="uk-confirm">
      <h2 id="uk-title" className={bigTitle}>Confirm your business details</h2>
      <p className="mt-2 max-w-2xl text-sm text-text-secondary">UK phone rules ask every business with a UK number to be registered with the phone company. We send these details for you. It is free, and {UK_WAITING_LINE.charAt(0).toLowerCase() + UK_WAITING_LINE.slice(1)}</p>

      <div role="radiogroup" aria-label="Your kind of business" className="mt-5 grid gap-2 sm:grid-cols-2">
        {(['company', 'sole_trader'] as const).map((kind) => (
          <label key={kind} className={choice} data-testid={`uk-kind-${kind}`}>
            <input type="radio" name="uk-kind" className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-primary)]" checked={details.kind === kind} onChange={() => setDetails((d) => ({ ...d, kind }))} />
            <span className="text-sm">
              <span className="block font-semibold text-text-primary">{kind === 'company' ? 'Limited company' : 'Sole trader or partnership'}</span>
              <span className="block text-text-secondary">{kind === 'company' ? 'Registered at Companies House, with a company number.' : 'No company number. Your trading name is enough.'}</span>
            </span>
          </label>
        ))}
      </div>

      {company && uk.search && !manual && <div className="mt-5"><FindCompany onPick={pick} onManual={() => setManual(true)} /></div>}

      {(!company || manual) && (
        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault()
            void submit(e.currentTarget)
          }}
          noValidate
          data-testid="uk-form"
        >
          <fieldset disabled={busy}>
            <legend className="font-display text-base font-bold text-text-primary">Your business</legend>
            {company && uk.search && (
              <button type="button" className={`${link} mt-1`} onClick={() => setManual(false)} data-testid="uk-search-again">Find your company on the register</button>
            )}
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <Field id="businessName" {...fieldProps} autoComplete="organization" hint={company ? 'As registered at Companies House.' : 'The name your customers know you by.'} wide={!company} />
              {company && <Field id="companyNumber" {...fieldProps} hint="8 characters, such as 01234567 or SC123456." />}
              <Field id="website" {...fieldProps} type="url" inputMode="url" autoComplete="url" optional wide hint="No website? Your quote page on our site is used instead." />
              <Field id="line1" {...fieldProps} autoComplete="address-line1" hint={company ? 'Your registered office address.' : undefined} wide />
              <Field id="line2" {...fieldProps} autoComplete="address-line2" optional wide />
              <Field id="city" {...fieldProps} autoComplete="address-level2" />
              <Field id="postcode" {...fieldProps} autoComplete="postal-code" />
            </div>
          </fieldset>
          <fieldset disabled={busy} className="mt-6">
            <legend className="font-display text-base font-bold text-text-primary">The person authorised for the business</legend>
            <p className="mt-0.5 text-xs text-text-muted">{company ? 'A director, or someone the company has authorised.' : 'You, or a partner.'}</p>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <Field id="firstName" {...fieldProps} autoComplete="given-name" />
              <Field id="lastName" {...fieldProps} autoComplete="family-name" />
              <Field id="mobile" {...fieldProps} type="tel" inputMode="tel" autoComplete="tel" hint={`Their own UK mobile, starting 07. Not your ${ASSISTANT_NAME} number.`} />
              <Field id="email" {...fieldProps} type="email" inputMode="email" autoComplete="email" />
            </div>
          </fieldset>
          {error && <p role="alert" className="mt-4 rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger">{error}</p>}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button type="submit" className={main} disabled={busy} data-testid="uk-send">{busy ? 'Sending…' : uk.approval === 'rejected' ? 'Send again for approval' : 'Send for approval'}</button>
            {onCancel && <button type="button" className={quiet} onClick={onCancel} disabled={busy}>Not now</button>}
          </div>
          <p className="mt-3 text-xs text-text-muted">We send only these details, and only to the phone company that provides your number, for this check. You can still change them after.</p>
        </form>
      )}

    </section>
  )
}
