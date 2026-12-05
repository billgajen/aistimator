/**
 * T-231: a UK business's registration for its Murph number. Server only.
 *
 * UK phone rules make the business that uses a UK number register itself with the phone company
 * that provides it (Twilio: a "regulatory bundle" whose end-user is that business). We are a
 * software company assigning numbers to our customers, so each UK business gets its own bundle,
 * created and sent for review by us under our account, saying so (business_identity
 * INDEPENDENT_SOFTWARE_VENDOR, is_subassigned YES). What is sent is built from the regulation as
 * Twilio publishes it (read from its Regulations API at the time of sending, not guessed): for a
 * UK local number and a business, its name, registration authority and number, website, the
 * authorised person's name, mobile and work email, and one document: the business's UK address.
 * No identity document. A person (`individual`) needs a photo ID and a proof of address.
 *
 *   limited company  → business, registration UK:CRN with its Companies House number
 *   sole trader      → business, registration OTHER with no number, first; only if refused for want
 *                      of identity, the business uploads a photo ID and a proof of address and it is
 *                      sent again as a person
 *
 * Before sending, Twilio's own check of the bundle (an evaluation) is asked: a field it finds
 * wrong is shown on the form at once, nothing is sent for review. Then it waits (minutes for a
 * limited company that matches Companies House; Twilio says up to 3 working days). Where it stands
 * comes from Twilio's status callback (`/api/phone/bundle-status`), the tab while it waits (at
 * most once a minute) and the daily job. Approved: the business is given a spare UK number we hold
 * (moved under its bundle) or one bought under it, and emailed. Refused: the reason, in plain
 * words, on the field to fix; emailed; sent again as a new bundle.
 *
 * PHONE_UK_HOLD=true: approved businesses are not given a number (the owner is alerted). Used while
 * the first real registration is tried; remove it to give numbers.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  ASSISTANT_NAME,
  approvalOf,
  checkUkDetails,
  knownE164,
  refusalOf,
  type UkApproval,
  type UkDetails,
  type UkField,
  type UkRefusal,
} from '@qolumns/shared'
import { resolveBusinessEmail } from '@/lib/business-email'
import { alertInBackground } from '@/lib/ops-alert'
import { sendEmail } from '@/lib/postmark'
import { deleteFromR2, readObject } from '@/lib/r2'
import { getNumber, loadLine, phoneOfferFor } from './lines'
import { askNumbers, createAddress, heldNumbers, twilioConfig, type MadeAddress, type TwilioConfig } from './twilio'
import { lineReadyEmail, notApprovedEmail } from './uk-emails'
import { PHONE_PATHS, phoneUrl, appUrl } from './webhook'
import { quoteLinkUrl } from '@/lib/quote-link-url'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>
type Env = Record<string, string | undefined>

export interface RegistrationRow {
  tenant_id: string
  kind: 'company' | 'sole_trader'
  end_user_type: 'business' | 'individual'
  details_json: UkDetails
  status: UkApproval
  bundle_sid: string | null
  end_user_sid: string | null
  address_sid: string | null
  document_sids: string[] | null
  refusal_json: UkRefusal | null
  needs_id: boolean
  id_files: Array<{ key: string; kind: string; type: string }> | null
  submitted_at: string | null
  decided_at: string | null
  checked_at: string | null
  emailed_status: string | null
}

export async function loadRegistration(db: Db, tenantId: string): Promise<RegistrationRow | null> {
  const { data } = await db.from('phone_registrations').select('*').eq('tenant_id', tenantId).maybeSingle()
  return (data as RegistrationRow | null) ?? null
}

/** Every number we provide (on a business's line, or held at the provider): none of them can be the authorised person's mobile */
export async function numbersWeProvide(db: Db, config: TwilioConfig | null): Promise<string[]> {
  const [{ data }, held] = await Promise.all([db.from('phone_lines').select('number').limit(2000), config ? heldNumbers(config) : Promise.resolve([])])
  const all = [...((data ?? []) as Array<{ number: string }>).map((r) => r.number), ...held.map((h) => h.number)]
  return [...new Set(all.map((n) => knownE164(n)).filter((n): n is string => Boolean(n)))]
}

// ---------------------------------------------------------------------------
// What is sent: pure, from the details
// ---------------------------------------------------------------------------

/** The end-user attributes of a business, as the UK local regulation names them */
export function businessAttributes(d: UkDetails): Record<string, string> {
  const a: Record<string, string> = {
    business_name: d.businessName,
    business_registration_identifier: d.kind === 'company' ? 'UK:CRN' : 'OTHER',
    first_name: d.firstName,
    last_name: d.lastName,
    phone_number: d.mobile,
    email: d.email,
    // we sell the number inside our product, and assign it to this business
    business_identity: 'INDEPENDENT_SOFTWARE_VENDOR',
    is_subassigned: 'YES',
  }
  if (d.kind === 'company') a.business_registration_number = d.companyNumber
  if (d.website) a.business_website = d.website
  if (d.kind === 'sole_trader') a.comments = 'Sole trader or partnership: not registered at Companies House, so there is no company registration number.'
  return a
}

/** The end-user attributes of a person (a sole trader sent again with identity documents) */
export const individualAttributes = (d: UkDetails): Record<string, string> => ({ first_name: d.firstName, last_name: d.lastName, email: d.email, phone_number: d.mobile })

/** The address, as the provider's address resource takes it */
export const addressForm = (d: UkDetails): Record<string, string> => ({
  CustomerName: d.businessName,
  FriendlyName: d.businessName.slice(0, 64), // the label only; CustomerName carries the whole name
  Street: d.line1,
  ...(d.line2 && { StreetSecondary: d.line2 }),
  City: d.city,
  // the UK has no states: the town stands in the required region
  Region: d.city,
  PostalCode: d.postcode,
  IsoCountry: 'GB',
  // the provider "corrects" an address by default (it once moved the town into the second line): keep it as typed
  AutoCorrectAddress: 'false',
})

/** The address fields the provider holds differently from what we sent: names only, never the values */
export function addressChanges(sent: Record<string, string>, made: MadeAddress): string[] {
  const pairs: Array<[string, string | null | undefined, string]> = [
    ['CustomerName', made.customer_name, sent.CustomerName ?? ''],
    ['Street', made.street, sent.Street ?? ''],
    ['StreetSecondary', made.street_secondary, sent.StreetSecondary ?? ''],
    ['City', made.city, sent.City ?? ''],
    ['Region', made.region, sent.Region ?? ''],
    ['PostalCode', made.postal_code, sent.PostalCode ?? ''],
  ]
  // a field the answer leaves out is not counted as changed
  return pairs.filter(([, held, mine]) => held !== undefined && (held ?? '') !== mine).map(([name]) => name)
}

/** The attribute names we can fill: a regulation asking for any other cannot be sent until we know what it means */
/** The label we give what we make at the provider: cut to its 64 characters. Only the label: the name itself is always sent whole */
export const bundleLabel = (d: UkDetails): string => `${ASSISTANT_NAME} line: ${d.businessName}`.slice(0, 64)

const KNOWN_FIELDS = new Set(['business_name', 'business_registration_identifier', 'business_registration_number', 'business_website', 'first_name', 'last_name', 'phone_number', 'email', 'business_identity', 'is_subassigned', 'comments'])

/** Which attribute is which field of the form */
const FIELD_OF: Record<string, UkField> = {
  business_name: 'businessName',
  business_registration_number: 'companyNumber',
  business_registration_identifier: 'companyNumber',
  business_website: 'website',
  first_name: 'firstName',
  last_name: 'lastName',
  phone_number: 'mobile',
  email: 'email',
  address_sids: 'line1',
  street: 'line1',
  city: 'city',
  postal_code: 'postcode',
}

export interface Regulation {
  sid: string
  endUserFields: string[]
  /** Each requirement: the document types it accepts */
  documents: Array<{ requirement: string; types: string[] }>
}

/** A regulation as the provider sends it, reduced to what we use; null when it is not there */
export function regulationOf(json: unknown): Regulation | null {
  const r = (json as { results?: unknown[] } | null)?.results?.[0] as { sid?: unknown; requirements?: { end_user?: Array<{ fields?: unknown }>; supporting_document?: unknown } } | undefined
  if (!r || typeof r.sid !== 'string') return null
  const endUserFields = (r.requirements?.end_user ?? []).flatMap((e) => (Array.isArray(e.fields) ? e.fields.filter((f): f is string => typeof f === 'string') : []))
  const groups = Array.isArray(r.requirements?.supporting_document) ? (r.requirements!.supporting_document as unknown[]) : []
  const documents = groups.flatMap((g) => (Array.isArray(g) ? g : [g])).flatMap((doc) => {
    const d = doc as { requirement_name?: unknown; accepted_documents?: Array<{ type?: unknown }> } | null
    if (!d || typeof d.requirement_name !== 'string') return []
    return [{ requirement: d.requirement_name, types: (d.accepted_documents ?? []).map((a) => a.type).filter((t): t is string => typeof t === 'string') }]
  })
  return { sid: r.sid, endUserFields, documents }
}

/**
 * What stops us sending to a regulation: a field we cannot fill, or a document type we would send
 * that it does not accept. Empty when it can be sent. Pure.
 */
export function regulationGaps(reg: Regulation, sending: { documentTypes: string[] }): string[] {
  const gaps = reg.endUserFields.filter((f) => !KNOWN_FIELDS.has(f)).map((f) => `field ${f}`)
  const accepted = new Set(reg.documents.flatMap((d) => d.types))
  for (const type of sending.documentTypes) if (!accepted.has(type)) gaps.push(`document ${type}`)
  return gaps
}

/** The provider's evaluation of a bundle, as a refusal on the form (the first field it names), or null when it passed. Pure. */
export function evaluationRefusal(json: unknown, kind: UkDetails['kind']): (UkRefusal & { errors: Partial<Record<UkField, string>> }) | null {
  const e = json as { status?: unknown; results?: Array<{ passed?: unknown; failure_reason?: unknown; invalid?: Array<{ object_field?: unknown; failure_reason?: unknown }> }> } | null
  if (!e || e.status === 'compliant') return null
  const errors: Partial<Record<UkField, string>> = {}
  let first: UkRefusal | null = null
  let missingNumber = false
  for (const result of e.results ?? []) {
    if (result.passed === true) continue
    const invalid = result.invalid?.length ? result.invalid : [{ object_field: null, failure_reason: result.failure_reason }]
    for (const item of invalid) {
      const words = refusalOf(item.failure_reason)
      const field = (typeof item.object_field === 'string' && FIELD_OF[item.object_field]) || words.field
      if (item.object_field === 'business_registration_number' || item.object_field === 'business_registration_identifier') missingNumber = true
      if (field && !errors[field]) errors[field] = words.message
      first ??= { ...words, field: field ?? null }
    }
  }
  if (!first) first = refusalOf('')
  // a sole trader the rules want a number from is sent as a person instead: that needs identity
  if (kind === 'sole_trader' && (missingNumber || first.needsId)) {
    return { message: 'For a business with no company number, the phone company asks for the owner’s identity instead. Add a photo ID and a proof of address below.', field: null, needsId: true, errors: {} }
  }
  return { ...first, errors }
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

const regulations = new Map<string, { at: number; reg: Regulation }>()

async function findRegulation(config: TwilioConfig, endUserType: 'business' | 'individual'): Promise<Regulation | null> {
  const kept = regulations.get(endUserType)
  if (kept && Date.now() - kept.at < 3_600_000) return kept.reg
  const asked = await askNumbers<unknown>(config, `/Regulations?${new URLSearchParams({ IsoCountry: 'GB', NumberType: 'local', EndUserType: endUserType, IncludeConstraints: 'true' })}`, { method: 'GET' })
  const reg = asked.ok ? regulationOf(asked.json) : null
  if (reg) regulations.set(endUserType, { at: Date.now(), reg })
  return reg
}

const sidOf = (asked: { ok: boolean; json?: unknown }): string | null => (asked.ok && typeof (asked.json as { sid?: unknown })?.sid === 'string' ? (asked.json as { sid: string }).sid : null)

export type Sent = { ok: true; row: RegistrationRow } | { ok: false; status: number; code: string; message: string; errors?: Partial<Record<UkField, string>> }

const PROVIDER_FAIL: Sent = { ok: false, status: 502, code: 'PROVIDER', message: 'Your details could not be sent just now. Try again in a few minutes.' }

/** A file for the person's documents: what it is, and its bytes */
export interface IdFile { kind: 'proof_of_identity' | 'proof_of_address'; documentType: string; contentType: string; bytes: Uint8Array }

/**
 * Build the bundle at the provider and send it for review. `asPerson`: the sole trader's second
 * try, with the identity files. Answers what was stored.
 */
async function sendBundle(db: Db, tenantId: string, d: UkDetails, config: TwilioConfig, env: Env, asPerson: IdFile[] | null): Promise<Sent> {
  const endUserType = asPerson ? 'individual' : 'business'
  const notify = env.ALERT_EMAIL?.trim()
  if (!notify) {
    console.error('[PhoneUK] ALERT_EMAIL is not set: a registration names an address of ours for the provider’s notices')
    return { ok: false, status: 503, code: 'NOT_SET_UP', message: 'Phone numbers are not switched on yet. They will be soon.' }
  }
  const reg = await findRegulation(config, endUserType)
  if (!reg) return PROVIDER_FAIL
  const addressType = asPerson ? asPerson.find((f) => f.kind === 'proof_of_address')!.documentType : 'business_address'
  const identityType = asPerson ? asPerson.find((f) => f.kind === 'proof_of_identity')!.documentType : null
  const gaps = regulationGaps(reg, { documentTypes: [addressType, ...(identityType ? [identityType] : [])] })
  if (gaps.length) {
    console.error('[PhoneUK] the UK regulation asks for what we do not send:', gaps.join(', '))
    alertInBackground({ kind: 'phone_uk', details: { what: 'regulation changed', asks: gaps.join(', ').slice(0, 200) } })
    return { ok: false, status: 503, code: 'NOT_SET_UP', message: 'UK phone lines are paused for a change in the phone rules. We are on it; try again later.' }
  }
  const name = bundleLabel(d)
  const endUser = sidOf(await askNumbers(config, '/EndUsers', { method: 'POST', form: { FriendlyName: name, Type: endUserType, Attributes: JSON.stringify(asPerson ? individualAttributes(d) : businessAttributes(d)) } }))
  if (!endUser) return PROVIDER_FAIL
  const addressSent = addressForm(d)
  const address = await createAddress(config, addressSent)
  const addressSid = sidOf(address)
  if (address.ok) {
    const changed = addressChanges(addressSent, address.json)
    if (changed.length) console.error('[PhoneUK] the provider holds the address differently from what was sent:', changed.join(', '))
  }
  if (!addressSid) {
    // 21628/21629: the address could not be found or verified
    if (!address.ok && (address.code === 21628 || address.code === 21629 || address.status === 400)) {
      return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: 'That address could not be found. Check it.', errors: { line1: 'That address could not be found. Check the street, town and postcode.' } }
    }
    return PROVIDER_FAIL
  }
  const documents: string[] = []
  if (asPerson) {
    for (const file of asPerson) {
      const form = new FormData()
      form.set('FriendlyName', `${name} ${file.kind === 'proof_of_identity' ? 'identity' : 'address'}`.slice(0, 64))
      form.set('Type', file.documentType)
      form.set('Attributes', JSON.stringify(file.kind === 'proof_of_identity' ? { first_name: d.firstName, last_name: d.lastName } : { address_sids: [addressSid] }))
      form.set('File', new Blob([file.bytes as BlobPart], { type: file.contentType }), `${file.kind}.${file.contentType === 'application/pdf' ? 'pdf' : file.contentType === 'image/png' ? 'png' : 'jpg'}`)
      const doc = sidOf(await askNumbers(config, '/SupportingDocuments', { method: 'POST', body: form, upload: true }))
      if (!doc) return PROVIDER_FAIL
      documents.push(doc)
    }
  } else {
    const doc = sidOf(await askNumbers(config, '/SupportingDocuments', { method: 'POST', form: { FriendlyName: `${name} address`.slice(0, 64), Type: addressType, Attributes: JSON.stringify({ address_sids: [addressSid] }) } }))
    if (!doc) return PROVIDER_FAIL
    documents.push(doc)
  }
  const bundle = sidOf(await askNumbers(config, '/Bundles', { method: 'POST', form: { FriendlyName: name, Email: notify, StatusCallback: phoneUrl(PHONE_PATHS.bundleStatus), RegulationSid: reg.sid } }))
  if (!bundle) return PROVIDER_FAIL
  for (const sid of [endUser, ...documents]) {
    if (!(await askNumbers(config, `/Bundles/${bundle}/ItemAssignments`, { method: 'POST', form: { ObjectSid: sid } })).ok) return PROVIDER_FAIL
  }
  const base = { tenant_id: tenantId, kind: d.kind, end_user_type: endUserType, details_json: d, bundle_sid: bundle, end_user_sid: endUser, address_sid: addressSid, document_sids: documents, checked_at: new Date().toISOString(), decided_at: null }
  // the provider's own check first: a field it finds wrong is shown at once, and nothing is sent for review
  const evaluation = await askNumbers<unknown>(config, `/Bundles/${bundle}/Evaluations`, { method: 'POST' })
  const refused = evaluation.ok ? evaluationRefusal(evaluation.json, d.kind) : null
  if (refused) {
    const row = await store(db, { ...base, status: 'rejected', refusal_json: { message: refused.message, field: refused.field, needsId: refused.needsId }, needs_id: refused.needsId || (asPerson !== null), submitted_at: new Date().toISOString(), emailed_status: 'rejected' })
    if (!row) return PROVIDER_FAIL
    if (refused.needsId) return { ok: true, row }
    return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: refused.message, errors: Object.keys(refused.errors).length ? refused.errors : refused.field ? { [refused.field]: refused.message } : undefined }
  }
  if (!(await askNumbers(config, `/Bundles/${bundle}`, { method: 'POST', form: { Status: 'pending-review' } })).ok) return PROVIDER_FAIL
  const row = await store(db, { ...base, status: 'pending', refusal_json: null, needs_id: false, submitted_at: new Date().toISOString(), emailed_status: null })
  return row ? { ok: true, row } : PROVIDER_FAIL
}

async function store(db: Db, row: Record<string, unknown>): Promise<RegistrationRow | null> {
  const { data, error } = await db.from('phone_registrations').upsert(row, { onConflict: 'tenant_id' }).select('*').single()
  if (error || !data) {
    console.error('[PhoneUK] a registration could not be stored:', error?.code ?? 'unknown')
    return null
  }
  return data as RegistrationRow
}

/** A bundle sent before and not approved is let go at the provider (a new one is sent in its place); failing that it is simply left */
async function dropOld(config: TwilioConfig, row: RegistrationRow | null) {
  if (!row?.bundle_sid || row.status === 'approved') return
  await askNumbers(config, `/Bundles/${row.bundle_sid}`, { method: 'DELETE' })
}

/**
 * "Send for approval": the details checked (the mobile never a number we provide), then sent. A
 * business waiting already, approved, or with a number is refused (409).
 */
/** T-232: the business's quote page on our site (its quote link), sent as its website when it has none; null without a slug */
export async function quotePageOf(db: Db, tenantId: string, env: Env = process.env): Promise<string | null> {
  const { data } = await db.from('tenants').select('slug').eq('id', tenantId).maybeSingle()
  const slug = (data as { slug?: string | null } | null)?.slug
  return slug ? quoteLinkUrl(env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000', slug) : null
}

export async function register(db: Db, tenantId: string, input: unknown, env: Env = process.env): Promise<Sent> {
  const [offer, line, old] = await Promise.all([phoneOfferFor(db, tenantId, env), loadLine(db, tenantId), loadRegistration(db, tenantId)])
  const config = twilioConfig(env)
  if (offer.country !== 'GB' || offer.offer !== 'offered' || !config) return { ok: false, status: 403, code: 'NOT_OFFERED', message: 'A number is not available for your account.' }
  if (line?.status === 'active') return { ok: false, status: 409, code: 'ALREADY', message: 'You already have a number.' }
  if (old?.status === 'pending') return { ok: false, status: 409, code: 'WAITING', message: 'Your details are already waiting for approval.' }
  if (old?.status === 'approved') return { ok: false, status: 409, code: 'APPROVED', message: 'Your business is already approved.' }
  const [ours, quotePage] = await Promise.all([numbersWeProvide(db, config), quotePageOf(db, tenantId, env)])
  const checked = checkUkDetails(input, ours, quotePage)
  if (!checked.ok) return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: 'Check the details marked below.', errors: checked.errors }
  await dropOld(config, old)
  return sendBundle(db, tenantId, checked.details, config, env, null)
}

/**
 * The sole trader's documents (already in our private storage, uploaded by the browser), sent with
 * the stored details as a person. Only when a refusal asked for them.
 */
export async function sendIdentity(db: Db, tenantId: string, files: Array<{ key: string; kind: IdFile['kind']; documentType: string; contentType: string }>, env: Env = process.env): Promise<Sent> {
  const row = await loadRegistration(db, tenantId)
  const config = twilioConfig(env)
  if (!row || !config || !row.needs_id || row.status !== 'rejected') return { ok: false, status: 409, code: 'NOT_ASKED', message: 'Your documents are not needed.' }
  const read: IdFile[] = []
  for (const file of files) {
    const got = await readObject(file.key, 5 * 1024 * 1024)
    if (!got || 'tooLarge' in got) return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: 'A file could not be read. Choose it again (PDF, JPG or PNG, up to 5 MB).' }
    if (!looksLike(got.bytes, file.contentType)) return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: 'Use a PDF, JPG or PNG file.' }
    read.push({ kind: file.kind, documentType: file.documentType, contentType: file.contentType, bytes: got.bytes })
  }
  await dropOld(config, row)
  const sent = await sendBundle(db, tenantId, row.details_json, config, env, read)
  // the documents stay in storage until approval (deleted then), and with the row: never shown to anyone
  if (sent.ok) await db.from('phone_registrations').update({ id_files: files.map((f) => ({ key: f.key, kind: f.kind, type: f.contentType })) }).eq('tenant_id', tenantId)
  return sent
}

/** A file is what it says it is: its first bytes (PDF, JPEG, PNG) */
export function looksLike(bytes: Uint8Array, contentType: string): boolean {
  const b = bytes
  if (contentType === 'application/pdf') return b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46
  if (contentType === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
  if (contentType === 'image/png') return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
  return false
}

// ---------------------------------------------------------------------------
// Where it stands, and what follows
// ---------------------------------------------------------------------------

/**
 * A status reported for a bundle, applied once. Approved: the identity files are deleted and the
 * number is given. Refused: the reason is kept and the business emailed (once per refusal).
 */
export async function applyStatus(db: Db, row: RegistrationRow, status: unknown, reason: string | null, env: Env = process.env): Promise<RegistrationRow> {
  const approval = approvalOf(status)
  const now = new Date().toISOString()
  if (!approval || approval === row.status || (row.status === 'approved' && approval !== 'rejected')) {
    await db.from('phone_registrations').update({ checked_at: now }).eq('tenant_id', row.tenant_id)
    if (row.status === 'approved') await giveUkNumber(db, row.tenant_id, env)
    return row
  }
  let refusal: UkRefusal | null = null
  if (approval === 'rejected') {
    const words = refusalOf(reason)
    const needsId = row.end_user_type === 'individual' || (row.kind === 'sole_trader' && (words.needsId || /registration (number|no)|company number/i.test(reason ?? '')))
    refusal = { ...words, needsId }
  }
  const { data } = await db
    .from('phone_registrations')
    .update({ status: approval, refusal_json: refusal, needs_id: refusal?.needsId ?? false, decided_at: approval === 'pending' ? null : now, checked_at: now })
    .eq('tenant_id', row.tenant_id)
    .eq('status', row.status)
    .select('*')
    .maybeSingle()
  const next = (data as RegistrationRow | null) ?? row
  if (!data) return next
  if (approval === 'approved') {
    if (row.id_files?.length) {
      await deleteFromR2(row.id_files.map((f) => f.key)).catch(() => 0)
      await db.from('phone_registrations').update({ id_files: null }).eq('tenant_id', row.tenant_id)
    }
    await giveUkNumber(db, row.tenant_id, env)
  }
  if (approval === 'rejected' && refusal && row.emailed_status !== 'rejected') {
    await emailBusiness(db, row.tenant_id, (businessName) => notApprovedEmail({ businessName, reason: refusal!.message, needsId: refusal!.needsId, appUrl: appUrl(env) }), 'phone-uk-not-approved')
    await db.from('phone_registrations').update({ emailed_status: 'rejected' }).eq('tenant_id', row.tenant_id)
  }
  return next
}

/** Ask the provider where a bundle stands (and, refused, why), and apply it */
export async function refreshRegistration(db: Db, row: RegistrationRow, env: Env = process.env): Promise<RegistrationRow> {
  const config = twilioConfig(env)
  if (!config || !row.bundle_sid) return row
  const asked = await askNumbers<{ status?: unknown }>(config, `/Bundles/${row.bundle_sid}`, { method: 'GET' })
  if (!asked.ok) {
    await db.from('phone_registrations').update({ checked_at: new Date().toISOString() }).eq('tenant_id', row.tenant_id)
    return row
  }
  let reason: string | null = null
  if (approvalOf(asked.json.status) === 'rejected' && row.status !== 'rejected') reason = await lastFailure(config, row.bundle_sid)
  return applyStatus(db, row, asked.json.status, reason, env)
}

/** The provider's last evaluation of a bundle: its first failure's reason */
async function lastFailure(config: TwilioConfig, bundleSid: string): Promise<string | null> {
  const asked = await askNumbers<{ results?: Array<{ results?: Array<{ passed?: unknown; failure_reason?: unknown }> }> }>(config, `/Bundles/${bundleSid}/Evaluations?PageSize=1`, { method: 'GET' })
  if (!asked.ok) return null
  const failed = (asked.json.results?.[0]?.results ?? []).find((r) => r.passed === false && typeof r.failure_reason === 'string')
  return (failed?.failure_reason as string | undefined) ?? null
}

/**
 * An approved business is given its number: a spare UK number we hold (moved under its bundle),
 * else one bought under it. Emailed once it is there. Safe to ask again (a business with a number,
 * or one held back, is left as it is).
 */
export async function giveUkNumber(db: Db, tenantId: string, env: Env = process.env): Promise<'given' | 'had' | 'held' | 'failed'> {
  const [row, line] = await Promise.all([loadRegistration(db, tenantId), loadLine(db, tenantId)])
  if (!row || row.status !== 'approved' || !row.bundle_sid || !row.address_sid) return 'failed'
  if (line?.status === 'active') return 'had'
  if (env.PHONE_UK_HOLD?.trim() === 'true') {
    alertInBackground({ kind: 'phone_uk', details: { what: 'approved, number held back (PHONE_UK_HOLD)', business: tenantId } }, { claimAs: `phone_uk:${tenantId}` })
    return 'held'
  }
  const got = await getNumber(db, tenantId, phoneUrl(PHONE_PATHS.voice), env, { bundleSid: row.bundle_sid, addressSid: row.address_sid })
  if (!got.ok) {
    if (got.code === 'ALREADY') return 'had'
    console.error('[PhoneUK] an approved business could not be given a number:', got.code)
    alertInBackground({ kind: 'phone_uk', details: { what: 'approved, no number given', reason: got.code, business: tenantId } }, { claimAs: `phone_uk:${tenantId}` })
    return 'failed'
  }
  if (row.emailed_status !== 'ready') {
    await emailBusiness(db, tenantId, (businessName) => lineReadyEmail({ businessName, number: got.line.number, appUrl: appUrl(env) }), 'phone-uk-ready')
    await db.from('phone_registrations').update({ emailed_status: 'ready' }).eq('tenant_id', tenantId)
  }
  return 'given'
}

async function emailBusiness(db: Db, tenantId: string, make: (businessName: string) => { subject: string; html: string }, tag: string) {
  try {
    const [to, { data: tenant }] = await Promise.all([resolveBusinessEmail(db, tenantId), db.from('tenants').select('name').eq('id', tenantId).maybeSingle()])
    if (!to) return
    const email = make((tenant as { name?: string } | null)?.name ?? '')
    await sendEmail({ from: { kind: 'business' }, to, subject: email.subject, htmlBody: email.html, tag })
  } catch (error) {
    console.error('[PhoneUK] email not sent:', error instanceof Error ? error.name : 'unknown')
  }
}

/** The tab asks at most once a minute while it waits; the daily job once a day */
export const REFRESH_EVERY_MS = 60_000

export const dueForCheck = (row: RegistrationRow, now: Date, everyMs: number = REFRESH_EVERY_MS): boolean =>
  (row.status === 'pending' || row.status === 'approved') && (!row.checked_at || now.getTime() - Date.parse(row.checked_at) >= everyMs)

/** The daily fallback: every registration still waiting is asked about; every approved one without a number is given one */
export async function checkRegistrations(db: Db, env: Env = process.env, now: Date = new Date()): Promise<{ checked: number; given: number }> {
  const { data } = await db.from('phone_registrations').select('*').in('status', ['pending', 'approved']).limit(200)
  let checked = 0
  let given = 0
  for (const row of (data ?? []) as RegistrationRow[]) {
    if (!dueForCheck(row, now, 30 * 60_000)) continue
    checked++
    if (row.status === 'pending') await refreshRegistration(db, row, env)
    else if ((await giveUkNumber(db, row.tenant_id, env)) === 'given') given++
  }
  return { checked, given }
}
