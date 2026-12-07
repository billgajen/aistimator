/**
 * T-231: a UK business's details for its phone line's approval. The UK phone regulator's rules
 * make the business that uses a UK number register itself with the phone company that provides it,
 * so before a UK business gets an assistant number we send its details for approval. Pure and
 * client-safe: what the "Confirm your business details" screen starts from, how each field is
 * checked, and how an approval's status and a refusal's reason read.
 *
 * Asked only when a UK business presses "Set up <the assistant>'s phone line"; nothing at sign-up.
 */
import { ukE164 } from './phone-numbers'
import { ASSISTANT_NAME } from './assistant'

/** "Limited company" (a company number at Companies House) or "Sole trader or partnership" (none) */
export type UkBusinessKind = 'company' | 'sole_trader'

export interface UkDetails {
  kind: UkBusinessKind
  /** The company's registered name, or a sole trader's trading name */
  businessName: string
  /** Companies House number (limited companies only): eight characters, "16175650", "SC123456" */
  companyNumber: string
  /** Optional for a sole trader */
  website: string
  line1: string
  line2: string
  city: string
  postcode: string
  /** The authorised person */
  firstName: string
  lastName: string
  /** Their own UK mobile, never a number we provide */
  mobile: string
  /** Their work email */
  email: string
}

export type UkField = Exclude<keyof UkDetails, 'kind'>

export const UK_FIELDS: readonly UkField[] = ['businessName', 'companyNumber', 'website', 'line1', 'line2', 'city', 'postcode', 'firstName', 'lastName', 'mobile', 'email']

export const UK_FIELD_LABEL: Record<UkField, string> = {
  businessName: 'Business name',
  companyNumber: 'Company number',
  website: 'Website',
  line1: 'Address',
  line2: 'Address line 2',
  city: 'Town or city',
  postcode: 'Postcode',
  firstName: 'First name',
  lastName: 'Last name',
  mobile: 'Mobile',
  email: 'Work email',
}

export const emptyUkDetails = (kind: UkBusinessKind = 'company'): UkDetails => ({ kind, businessName: '', companyNumber: '', website: '', line1: '', line2: '', city: '', postcode: '', firstName: '', lastName: '', mobile: '', email: '' })

const clean = (value: unknown, max = 120): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** A UK postcode written the standard way ("SW1A 1AA"), or null */
export function ukPostcode(value: unknown): string | null {
  const v = clean(value, 12).toUpperCase().replace(/\s+/g, '')
  if (!/^([A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}|GIR0AA)$/.test(v)) return null
  return `${v.slice(0, -3)} ${v.slice(-3)}`
}

/** A Companies House number: eight characters, digits padded with zeros ("1234567" → "01234567"), or two letters and six digits ("SC123456"). Null otherwise. */
export function companyNumberOf(value: unknown): string | null {
  const v = clean(value, 12).toUpperCase().replace(/\s+/g, '')
  if (/^\d{1,8}$/.test(v)) return v.padStart(8, '0')
  if (/^[A-Z]{2}\d{6}$/.test(v)) return v
  return null
}

/**
 * A UK mobile as E.164, or null. Mobiles start 07 then 1–5 or 7–9 (070 is a personal number that
 * follows you anywhere, 076 is pagers); 07624 is the Isle of Man's mobiles.
 */
export function ukMobileE164(value: unknown): string | null {
  const n = ukE164(value)
  if (!n || !/^\+447([1-57-9]\d{8}|624\d{6})$/.test(n)) return null
  return n
}

/** A website as people write it ("example.com", "https://www.example.com/") with https://, or null */
export function websiteOf(value: unknown): string | null {
  const v = clean(value, 200)
  if (!v) return null
  // no URL parser here (this module runs everywhere): scheme, host, then any path
  const m = /^(https?:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(\/[^\s?#]*)?(?:[?#]\S*)?$/i.exec(v)
  if (!m || !m[2]) return null
  const scheme = (m[1] ?? 'https://').toLowerCase()
  const path = m[3] && m[3] !== '/' ? m[3] : ''
  return `${scheme}${m[2].toLowerCase()}${path}`
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Why a mobile cannot be the authorised person's, or null when it can: a UK mobile that is not a
 * number we provide (the assistant's number, or any number we hold). `ours`: the numbers we hold, E.164.
 */
export function mobileProblem(value: unknown, ours: readonly string[]): string | null {
  if (!clean(value)) return 'Enter the authorised person’s mobile.'
  const any = ukE164(value)
  if (!any) return 'That number could not be read. Enter a UK mobile, such as 07700 900123.'
  const mobile = ukMobileE164(value)
  if (!mobile) return 'This must be a UK mobile number (starting 07), not a landline.'
  if (ours.includes(mobile)) return `This is a number we provide, such as your ${ASSISTANT_NAME} number. Use the authorised person’s own mobile: the approval needs a real person at your business.`
  return null
}

/** The longest each field may be; anything longer is refused, never cut */
const UK_FIELD_MAX: Partial<Record<UkField, number>> = { website: 200, email: 254 }

/**
 * A limited company's registered name ends in one of the endings the UK allows: Limited, Ltd, PLC, LLP, or
 * the Welsh Cyfyngedig or Cyf (any case, a full stop allowed). T-232 added PLC, LLP and the Welsh endings.
 */
export const LIMITED_ENDINGS = ['Limited', 'Ltd', 'PLC', 'LLP', 'Cyfyngedig', 'Cyf'] as const
export const endsAsLimited = (name: string): boolean => /(?:^|\s)(?:limited|ltd|plc|llp|cyfyngedig|cyf)\.?$/i.test(name.trim())

/** T-232: the business's website, or, when it has none, its quote page on our site (as a website address) */
export function websiteOrQuotePage(website: string | null | undefined, quotePage: string | null | undefined): string {
  const own = (website ?? '').trim()
  return own || (quotePage ?? '').trim()
}

export type UkCheck = { ok: true; details: UkDetails } | { ok: false; errors: Partial<Record<UkField, string>> }

/**
 * The details checked and written the standard way, or what is wrong with each field. A limited
 * company needs its company number and a website (T-232: its quote page when it has none); a sole trader neither.
 */
export function checkUkDetails(input: unknown, ours: readonly string[], quotePage: string | null = null): UkCheck {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const kind: UkBusinessKind = raw.kind === 'sole_trader' ? 'sole_trader' : 'company'
  const errors: Partial<Record<UkField, string>> = {}
  const d: UkDetails = { ...emptyUkDetails(kind) }
  for (const field of UK_FIELDS) {
    // never cut short: a value longer than the phone company takes is refused, so what is sent is what was typed
    const max = UK_FIELD_MAX[field] ?? 120
    d[field] = clean(raw[field], Number.MAX_SAFE_INTEGER)
    if (d[field].length > max) errors[field] = `This is too long to send: ${max} characters at most.`
  }

  if (!d.businessName) errors.businessName = kind === 'company' ? 'Enter your company’s name.' : 'Enter your business’s trading name.'
  else if (kind === 'company' && !errors.businessName && !endsAsLimited(d.businessName)) errors.businessName = 'A limited company’s name ends in “Limited”, “Ltd”, “PLC”, “LLP”, “Cyfyngedig” or “Cyf”, as registered at Companies House.'
  if (kind === 'company') {
    const number = companyNumberOf(d.companyNumber)
    if (!number) errors.companyNumber = 'Enter your 8-character company number, such as 01234567 or SC123456.'
    else d.companyNumber = number
  } else d.companyNumber = ''
  // T-232: a business with no website is sent with its quote page on our site as its website (our own
  // address: used as it is, never through the check for what a business types)
  if (!d.website && quotePage) d.website = websiteOrQuotePage(d.website, quotePage)
  else if (d.website || kind === 'company') {
    const site = websiteOf(d.website)
    if (!site) errors.website = kind === 'company' ? 'Enter your website, such as yourbusiness.co.uk.' : 'That website could not be read. Leave it empty if you have none.'
    else d.website = site
  }
  if (!d.line1) errors.line1 = 'Enter the first line of your address.'
  if (!d.city) errors.city = 'Enter the town or city.'
  const postcode = ukPostcode(d.postcode)
  if (!postcode) errors.postcode = 'Enter a UK postcode, such as SW1A 1AA.'
  else d.postcode = postcode
  if (!d.firstName) errors.firstName = 'Enter the authorised person’s first name.'
  if (!d.lastName) errors.lastName = 'Enter the authorised person’s last name.'
  const mobileWrong = mobileProblem(d.mobile, ours)
  if (mobileWrong) errors.mobile = mobileWrong
  else d.mobile = ukMobileE164(d.mobile)!
  if (!EMAIL.test(d.email)) errors.email = 'Enter a work email, such as you@yourbusiness.co.uk.'
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, details: d }
}

/**
 * An address typed as one line ("Unit 4, 12 High Street, Leeds, LS1 4AB") split into its parts:
 * the postcode where there is one, the last part before it as the town, the first as line 1.
 */
export function splitUkAddress(text: string | null | undefined): Pick<UkDetails, 'line1' | 'line2' | 'city' | 'postcode'> {
  const out = { line1: '', line2: '', city: '', postcode: '' }
  let rest = clean(text, 300)
  if (!rest) return out
  const found = /\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i.exec(rest)
  const code = found?.[1]
  if (found && code) {
    out.postcode = ukPostcode(code) ?? ''
    rest = (rest.slice(0, found.index) + rest.slice(found.index + code.length)).trim()
  }
  const parts = rest.split(',').map((p) => p.trim()).filter((p) => p && !/^(uk|united kingdom|england|scotland|wales|northern ireland)$/i.test(p))
  if (parts.length === 1 && !/\d/.test(parts[0] ?? '')) return { ...out, city: parts[0] ?? '' }
  if (parts.length >= 2) out.city = parts.pop()!
  out.line1 = parts.shift() ?? ''
  out.line2 = parts.join(', ')
  return out
}

/**
 * What the screen starts from: what we already hold about the business, every field editable. The
 * owner's name only when it is a name (sign-up stores the email's first part when none is given);
 * the business phone only when it is a UK mobile and not one of ours.
 */
export function prefillUkDetails(input: {
  businessName?: string | null
  website?: string | null
  email?: string | null
  displayName?: string | null
  businessPhone?: string | null
  address?: string | null
  basedIn?: string | null
  ours?: readonly string[]
}): UkDetails {
  // a limited company first: a sole trader picks the other choice at the top
  const d = emptyUkDetails('company')
  d.businessName = clean(input.businessName)
  d.website = clean(input.website, 200)
  d.email = clean(input.email, 254)
  const name = clean(input.displayName, 80)
  const emailStart = clean(input.email).split('@')[0] ?? ''
  if (name && !name.includes('@') && name.toLowerCase() !== emailStart.toLowerCase() && /\s/.test(name) && !/^(owner|admin)$/i.test(name)) {
    const words = name.split(' ')
    d.firstName = words.slice(0, -1).join(' ')
    d.lastName = words[words.length - 1] ?? ''
  }
  const mobile = ukMobileE164(input.businessPhone)
  if (mobile && !(input.ours ?? []).includes(mobile)) d.mobile = mobile
  Object.assign(d, splitUkAddress(input.address))
  if (!d.city && input.basedIn) d.city = clean(input.basedIn, 80)
  return d
}

/** Where a business's approval stands, as the Phone tab shows it */
export type UkApproval = 'pending' | 'approved' | 'rejected'

/**
 * A status the phone company reports for a registration, as ours. Waiting covers a registration
 * not yet sent, sent and waiting, and being looked at; approved also covers provisionally approved
 * (numbers may be used while the last checks finish). Null for a status we do not know.
 */
export function approvalOf(status: unknown): UkApproval | null {
  switch (status) {
    case 'draft':
    case 'pending-review':
    case 'in-review':
      return 'pending'
    case 'twilio-approved':
    case 'provisionally-approved':
      return 'approved'
    case 'twilio-rejected':
      return 'rejected'
    default:
      return null
  }
}

/** A refusal's reason as the business reads it: the field it is about (when one is named), and whether identity documents are asked for */
export interface UkRefusal {
  message: string
  field: UkField | null
  needsId: boolean
}

/**
 * A refusal's reason in plain words, and the field to fix. The provider's own name is taken out of
 * the words (the Phone tab never names it). Asking for identity or proof of address opens the upload.
 */
export function refusalOf(reason: unknown): UkRefusal {
  const said = clean(typeof reason === 'string' ? reason : '', 600)
    // "Twilio: the address…" reads as "The address…"
    .replace(/^twilio\s*[:,-]\s*/i, '')
    .replace(/\bTwilio('s)?\b/gi, 'the phone company$1')
    .replace(/\bBundle\b/gi, 'registration')
    .replace(/\bEnd[- ]?User\b/gi, 'business')
  const text = said.charAt(0).toUpperCase() + said.slice(1)
  const message = text || 'The details could not be approved. Check them and send them again.'
  const lower = text.toLowerCase()
  const needsId = /\b(identity|identification|photo id|passport|driving licen[cs]e|proof of (address|identity)|id document|supporting document)\b/.test(lower)
  const field: UkField | null = /\b(company|registration) (number|no\.?)\b|\bregistration\b|\bcompanies house\b/.test(lower)
    ? 'companyNumber'
    : /\bemail\b/.test(lower)
      ? 'email'
      : /\bwebsite|\burl\b|\bdomain\b/.test(lower)
        ? 'website'
        : /\bpostcode|\bpostal\b/.test(lower)
          ? 'postcode'
          : /\baddress\b/.test(lower) && !needsId
            ? 'line1'
            : /\b(mobile|phone number|phone)\b/.test(lower)
              ? 'mobile'
              : /\b(business|company|trading) name\b|\bname\b/.test(lower)
                ? /\b(first|last|representative|authori[sz]ed|person)\b/.test(lower)
                  ? 'firstName'
                  : 'businessName'
                : null
  return { message, field, needsId }
}

/** What the Phone tab says while a registration waits */
export const UK_WAITING_LINE = 'Usually minutes for limited companies, up to 3 working days otherwise.'

/** Files accepted for identity and proof of address: what, and at most how big */
export const UK_ID_TYPES: Readonly<Record<string, string>> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }
export const UK_ID_MAX_BYTES = 5 * 1024 * 1024
