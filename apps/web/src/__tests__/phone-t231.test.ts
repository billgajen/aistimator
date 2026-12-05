/**
 * T-231: UK phone lines. Only what the ticket asks unit tests for: the confirm screen's prefill and
 * edits, the Companies House result mapping, the limited-company and sole-trader paths, the
 * approval's statuses (waiting, approved, refused), and the mobile rule.
 */
import { describe, expect, it } from 'vitest'
import { approvalOf, checkUkDetails, endsAsLimited, companyNumberOf, mobileProblem, prefillUkDetails, refusalOf, splitUkAddress, ukMobileE164, ukPostcode } from '@qolumns/shared'
import { companyOfItem } from '@/lib/phone/companies-house'
import { businessAttributes, evaluationRefusal, individualAttributes, addressForm, addressChanges, bundleLabel, regulationGaps, regulationOf, looksLike, type RegistrationRow } from '@/lib/phone/uk-register'
import { ukView } from '@/lib/phone/view'
import { idFilesOf } from '@/lib/phone/uk-files'

const OURS = ['+447700900999', '+442084325794']
const good = { kind: 'company', businessName: 'HARLOW TEST LIMITED', companyNumber: '1234567', website: 'harlow-test.co.uk', line1: '12 High Street', line2: '', city: 'Leeds', postcode: 'ls14ab', firstName: 'Sam', lastName: 'Rivers', mobile: '07700 900123', email: 'sam@harlow-test.co.uk' }

describe('prefill and edit', () => {
  it('starts from what we hold: name, website, email, a real name, a UK mobile, the address split', () => {
    const d = prefillUkDetails({ businessName: 'Harlow Test Ltd', website: 'https://harlow-test.co.uk', email: 'sam@harlow-test.co.uk', displayName: 'Sam Rivers', businessPhone: '07700 900123', address: 'Unit 4, 12 High Street, Leeds, LS1 4AB' })
    expect(d).toMatchObject({ kind: 'company', businessName: 'Harlow Test Ltd', website: 'https://harlow-test.co.uk', email: 'sam@harlow-test.co.uk', firstName: 'Sam', lastName: 'Rivers', mobile: '+447700900123', line1: 'Unit 4', line2: '12 High Street', city: 'Leeds', postcode: 'LS1 4AB' })
  })
  it('leaves out what is not what it seems: the email\'s first part as a name, a landline, one of our numbers', () => {
    expect(prefillUkDetails({ displayName: 'sam', email: 'sam@x.co.uk' }).firstName).toBe('')
    expect(prefillUkDetails({ businessPhone: '020 7946 0123' }).mobile).toBe('')
    expect(prefillUkDetails({ businessPhone: '07700 900999', ours: OURS }).mobile).toBe('')
    expect(prefillUkDetails({ basedIn: 'York' }).city).toBe('York')
  })
  it('an address on one line is split into its parts', () => {
    expect(splitUkAddress('12 High Street, Leeds LS1 4AB')).toEqual({ line1: '12 High Street', line2: '', city: 'Leeds', postcode: 'LS1 4AB' })
    expect(splitUkAddress('Leeds')).toEqual({ line1: '', line2: '', city: 'Leeds', postcode: '' })
  })
  it('edited details are checked and written the standard way', () => {
    const r = checkUkDetails(good, OURS)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.details).toMatchObject({ companyNumber: '01234567', website: 'https://harlow-test.co.uk', postcode: 'LS1 4AB', mobile: '+447700900123' })
    const bad = checkUkDetails({ ...good, companyNumber: 'ABC', postcode: 'nowhere', email: 'sam', line1: ' ' }, OURS)
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['companyNumber', 'email', 'line1', 'postcode'])
  })
  it('numbers and postcodes as people write them', () => {
    expect(companyNumberOf('sc 123456')).toBe('SC123456')
    expect(companyNumberOf('16175650')).toBe('16175650')
    expect(ukPostcode('sw1a1aa')).toBe('SW1A 1AA')
  })
})

describe('Companies House results', () => {
  it('a search result becomes name, number and registered address', () => {
    const m = companyOfItem({ title: 'HARLOW TEST LIMITED', company_number: '01234567', company_status: 'active', address_snippet: '12 High Street, Leeds, LS1 4AB', address: { address_line_1: '12 High Street', locality: 'Leeds', postal_code: 'ls1 4ab', country: 'England' } })
    expect(m).toEqual({ name: 'HARLOW TEST LIMITED', number: '01234567', status: 'active', address: { line1: '12 High Street', line2: '', city: 'Leeds', postcode: 'LS1 4AB' }, addressText: '12 High Street, Leeds, LS1 4AB' })
  })
  it('a building name and a street stay two lines; a house number joins its street', () => {
    expect(companyOfItem({ title: 'A LTD', company_number: '1', company_status: 'active', address: { premises: 'Unit 4', address_line_1: 'Mill Lane', locality: 'York', postal_code: 'YO1 7HH' } })?.address).toEqual({ line1: 'Unit 4', line2: 'Mill Lane', city: 'York', postcode: 'YO1 7HH' })
    expect(companyOfItem({ title: 'A LTD', company_number: '1', company_status: 'active', address: { premises: '12', address_line_1: 'Mill Lane', locality: 'York', postal_code: 'YO1 7HH' } })?.address.line1).toBe('12 Mill Lane')
  })
  it('dissolved companies and results without a number are left out', () => {
    expect(companyOfItem({ title: 'GONE LTD', company_number: '02345678', company_status: 'dissolved' })).toBeNull()
    expect(companyOfItem({ title: 'NO NUMBER' })).toBeNull()
  })
})

describe('limited company and sole trader', () => {
  const checked = checkUkDetails(good, OURS)
  const company = checked.ok ? checked.details : (null as never)
  const trader = { ...company, kind: 'sole_trader' as const, companyNumber: '', website: '' }
  it('a limited company is sent with its Companies House number, as one we assign a number to', () => {
    expect(businessAttributes(company)).toEqual({ business_name: 'HARLOW TEST LIMITED', business_registration_identifier: 'UK:CRN', business_registration_number: '01234567', business_website: 'https://harlow-test.co.uk', first_name: 'Sam', last_name: 'Rivers', phone_number: '+447700900123', email: 'sam@harlow-test.co.uk', business_identity: 'INDEPENDENT_SOFTWARE_VENDOR', is_subassigned: 'YES' })
  })
  it('a sole trader is sent as a business with no number first, saying why', () => {
    const a = businessAttributes(trader)
    expect(a.business_registration_identifier).toBe('OTHER')
    expect(a.business_registration_number).toBeUndefined()
    expect(a.business_website).toBeUndefined()
    expect(a.comments).toMatch(/no company registration number/)
    expect(checkUkDetails({ ...good, kind: 'sole_trader', companyNumber: '', website: '' }, OURS).ok).toBe(true)
  })
  it('refused for want of a number, a sole trader is asked for identity; then sent as a person', () => {
    const refusal = evaluationRefusal({ status: 'noncompliant', results: [{ passed: false, invalid: [{ object_field: 'business_registration_number', failure_reason: 'Business Registration Number is required' }] }] }, 'sole_trader')
    expect(refusal).toMatchObject({ needsId: true, field: null })
    expect(individualAttributes(trader)).toEqual({ first_name: 'Sam', last_name: 'Rivers', email: 'sam@harlow-test.co.uk', phone_number: '+447700900123' })
  })
  it('a limited company\'s wrong field is shown on that field', () => {
    const refusal = evaluationRefusal({ status: 'noncompliant', results: [{ passed: false, invalid: [{ object_field: 'business_registration_number', failure_reason: 'Twilio could not match the registration number' }] }] }, 'company')
    expect(refusal).toMatchObject({ field: 'companyNumber', needsId: false, errors: { companyNumber: 'The phone company could not match the registration number' } })
    expect(evaluationRefusal({ status: 'compliant', results: [] }, 'company')).toBeNull()
  })
  it('the address as the provider takes it, the town standing in the region', () => {
    expect(addressForm(company)).toMatchObject({ CustomerName: 'HARLOW TEST LIMITED', Street: '12 High Street', City: 'Leeds', Region: 'Leeds', PostalCode: 'LS1 4AB', IsoCountry: 'GB' })
  })
  it('the regulation is read, not guessed: a field we cannot fill stops the sending', () => {
    const published = { results: [{ sid: 'RNtest', requirements: { end_user: [{ fields: ['business_name', 'business_registration_identifier', 'business_registration_number', 'business_website', 'first_name', 'last_name', 'phone_number', 'email', 'business_identity', 'is_subassigned', 'comments'] }], supporting_document: [[{ requirement_name: 'business_address', accepted_documents: [{ type: 'business_address' }] }]] } }] }
    const reg = regulationOf(published)!
    expect(regulationGaps(reg, { documentTypes: ['business_address'] })).toEqual([])
    const changed = regulationOf({ results: [{ ...published.results[0], requirements: { ...published.results[0]!.requirements, end_user: [{ fields: ['business_name', 'vat_number'] }] } }] })!
    expect(regulationGaps(changed, { documentTypes: ['utility_bill'] })).toEqual(['field vat_number', 'document utility_bill'])
  })
  it('documents: only this business\'s own folder, and a file is what it says it is', () => {
    const files = [{ kind: 'proof_of_identity', key: 'tnt_a/phone-id/1.pdf', contentType: 'application/pdf', documentType: 'passport' }, { kind: 'proof_of_address', key: 'tnt_a/phone-id/2.png', contentType: 'image/png', documentType: 'utility_bill' }]
    expect(idFilesOf('tnt_a', files)).toHaveLength(2)
    expect(idFilesOf('tnt_b', files)).toBeNull()
    expect(idFilesOf('tnt_a', [files[0], { ...files[1], key: 'tnt_a/phone-id/../x.png' }])).toBeNull()
    expect(looksLike(new Uint8Array([0x25, 0x50, 0x44, 0x46]), 'application/pdf')).toBe(true)
    expect(looksLike(new Uint8Array([0x25, 0x50, 0x44, 0x46]), 'image/png')).toBe(false)
  })
})

describe('the approval\'s status', () => {
  it('the provider\'s statuses as ours', () => {
    expect(['draft', 'pending-review', 'in-review'].map(approvalOf)).toEqual(['pending', 'pending', 'pending'])
    expect(['twilio-approved', 'provisionally-approved'].map(approvalOf)).toEqual(['approved', 'approved'])
    expect(approvalOf('twilio-rejected')).toBe('rejected')
    expect(approvalOf('something-new')).toBeNull()
  })
  it('a refusal in plain words, without the provider\'s name, on the field to fix', () => {
    expect(refusalOf('Twilio: the business address is a PO Box')).toMatchObject({ field: 'line1', needsId: false })
    expect(refusalOf('Twilio rejected the Bundle: email domain does not match website').message).toBe('The phone company rejected the registration: email domain does not match website')
    expect(refusalOf('Twilio: the business address is a PO Box').message).toBe('The business address is a PO Box')
    expect(refusalOf('Proof of identity required')).toMatchObject({ needsId: true })
  })
  const row = (status: RegistrationRow['status'], more: Partial<RegistrationRow> = {}): RegistrationRow => ({ tenant_id: 't', kind: 'company', end_user_type: 'business', details_json: (checkUkDetails(good, OURS) as unknown as { details: RegistrationRow['details_json'] }).details, status, bundle_sid: 'BU1', end_user_sid: 'IT1', address_sid: 'AD1', document_sids: [], refusal_json: null, needs_id: false, id_files: null, submitted_at: '2026-12-05T10:00:00Z', decided_at: null, checked_at: null, emailed_status: null, ...more })
  it('the tab: not sent (the prefill), waiting, approved, refused with the reason and the upload only when asked', () => {
    const prefill = prefillUkDetails({ businessName: 'X' })
    expect(ukView({ registration: null, prefill, search: true })).toMatchObject({ approval: 'none', details: { businessName: 'X' }, search: true })
    expect(ukView({ registration: row('pending'), prefill, search: false })).toMatchObject({ approval: 'pending', refusal: null, needsId: false, submittedAt: '2026-12-05T10:00:00Z' })
    expect(ukView({ registration: row('approved'), prefill, search: false }).approval).toBe('approved')
    const refused = ukView({ registration: row('rejected', { refusal_json: { message: 'Check the postcode', field: 'postcode', needsId: false } }), prefill, search: false })
    expect(refused).toMatchObject({ approval: 'rejected', refusal: { field: 'postcode' }, needsId: false })
    expect(ukView({ registration: row('rejected', { needs_id: true, refusal_json: { message: 'ID', field: null, needsId: true } }), prefill, search: false }).needsId).toBe(true)
  })
})

describe('the mobile rule', () => {
  it('a real UK mobile only: not a landline, not one of our numbers', () => {
    expect(mobileProblem('07700 900123', OURS)).toBeNull()
    expect(mobileProblem('+44 7700 900999', OURS)).toMatch(/number we provide/)
    expect(mobileProblem('020 8432 5794', OURS)).toMatch(/UK mobile number/)
    expect(mobileProblem('hello', OURS)).toMatch(/could not be read/)
    expect(mobileProblem('', OURS)).toMatch(/Enter/)
    expect(ukMobileE164('07624 123456')).toBe('+447624123456')
    expect(ukMobileE164('07012 345678')).toBeNull()
  })
})

describe('the business name, in full', () => {
  it('a limited company\'s name ends in Limited or Ltd; a sole trader\'s need not', () => {
    for (const name of ['Billiom Limited', 'BILLIOM LIMITED', 'Billiom Ltd', 'Billiom Ltd.', 'billiom ltd']) expect(endsAsLimited(name)).toBe(true)
    for (const name of ['Billiom', 'Billiom lim', 'Billiom Limited Partners', 'BilliomLtd']) expect(endsAsLimited(name)).toBe(false)
    const short = checkUkDetails({ ...good, businessName: 'Billiom lim' }, OURS)
    expect(short.ok ? '' : short.errors.businessName).toMatch(/ends in “Limited”, “Ltd”, “PLC”, “LLP”, “Cyfyngedig” or “Cyf”/)
    expect(checkUkDetails({ ...good, kind: 'sole_trader', businessName: 'Harlow Decorating' }, OURS).ok).toBe(true)
  })
  it('a long name is sent whole; only the label is cut', () => {
    const long = 'Harlow Painting and Decorating Services of West Yorkshire and the Dales Limited'
    expect(long.length).toBeGreaterThan(64)
    const checked = checkUkDetails({ ...good, businessName: long }, OURS)
    const d = checked.ok ? checked.details : (null as never)
    expect(d.businessName).toBe(long)
    expect(businessAttributes(d).business_name).toBe(long)
    expect(addressForm(d).CustomerName).toBe(long)
    expect(bundleLabel(d).length).toBeLessThanOrEqual(64)
  })
  it('a value too long to send is refused, never cut', () => {
    const tooLong = checkUkDetails({ ...good, businessName: `${'A'.repeat(118)} Limited` }, OURS)
    expect(tooLong.ok ? '' : tooLong.errors.businessName).toMatch(/too long/)
  })
})

describe('the address, as typed', () => {
  it('line 2 goes as the second street line, and the provider is told not to correct it', () => {
    const checked = checkUkDetails({ ...good, line2: '5th Floor', city: 'London', postcode: 'EC1A 1BB' }, OURS)
    const d = checked.ok ? checked.details : (null as never)
    const form = addressForm(d)
    expect(form).toMatchObject({ Street: '12 High Street', StreetSecondary: '5th Floor', City: 'London', AutoCorrectAddress: 'false' })
  })
  it('a field the provider holds differently is named (never its value); one it leaves out is not', () => {
    const sent = { CustomerName: 'X Ltd', Street: '1 A St', StreetSecondary: '5th Floor', City: 'London', Region: 'London', PostalCode: 'EC1A 1BB' }
    expect(addressChanges(sent, { customer_name: 'X Ltd', street: '1 A St', street_secondary: 'London', city: 'London', region: 'London', postal_code: 'EC1A 1BB' })).toEqual(['StreetSecondary'])
    expect(addressChanges(sent, { sid: 'AD1' })).toEqual([])
    expect(addressChanges({ ...sent, StreetSecondary: '' }, { street_secondary: null })).toEqual([])
  })
})
