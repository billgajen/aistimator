/**
 * T-232: the small UK fixes (the name rule, the website fallback, the number search) and the Reditus pieces
 * that are pure (when the sign-up is told, the loader).
 */
import { describe, expect, it } from 'vitest'
import { checkUkDetails, endsAsLimited, websiteOrQuotePage } from '@qolumns/shared'
import { companyOfProfile, numberSearched } from '@/lib/phone/companies-house'
import { joinedAllowed, joinedPending } from '@/lib/reditus-joined'
import { reditusLoader } from '@/components/marketing/Reditus'
import { bannerText } from '@/components/marketing/CookieBanner'
import { customerForCheckout } from '@/lib/stripe'
import type Stripe from 'stripe'

const good = { kind: 'company', businessName: 'Harlow Test Limited', companyNumber: '01234567', website: 'harlow-test.co.uk', line1: '12 High Street', line2: '', city: 'Leeds', postcode: 'LS1 4AB', firstName: 'Sam', lastName: 'Rivers', mobile: '07700 900123', email: 'sam@harlow-test.co.uk' }

describe('the name rule: every ending a UK company may have', () => {
  it('Limited, Ltd, PLC, LLP, Cyfyngedig and Cyf, any case, with or without a full stop', () => {
    for (const ending of ['Limited', 'LIMITED', 'Ltd', 'Ltd.', 'ltd', 'PLC', 'plc', 'P.L.C'.replace(/\./g, ''), 'Plc.', 'LLP', 'llp.', 'Cyfyngedig', 'CYFYNGEDIG', 'Cyf', 'cyf.']) {
      expect(endsAsLimited(`Harlow Test ${ending}`), ending).toBe(true)
      expect(checkUkDetails({ ...good, businessName: `Harlow Test ${ending}` }, []).ok, ending).toBe(true)
    }
  })
  it('anything else is refused, naming every ending', () => {
    for (const name of ['Harlow Test', 'Harlow Test lim', 'Harlow Limited Partners', 'HarlowLtd', 'Harlow Cyfyng', 'Harlow PLCs']) expect(endsAsLimited(name), name).toBe(false)
    const refused = checkUkDetails({ ...good, businessName: 'Harlow Test lim' }, [])
    expect(refused.ok ? '' : refused.errors.businessName).toBe('A limited company’s name ends in “Limited”, “Ltd”, “PLC”, “LLP”, “Cyfyngedig” or “Cyf”, as registered at Companies House.')
  })
  it('a sole trader’s name has no rule', () => {
    expect(checkUkDetails({ ...good, kind: 'sole_trader', businessName: 'Harlow Decorating' }, []).ok).toBe(true)
  })
})

describe('the website fallback: no website, the quote page', () => {
  const page = 'https://qolumns.com/quote/harlow-test'
  it('its own website wins; none: the quote page', () => {
    expect(websiteOrQuotePage('harlow-test.co.uk', page)).toBe('harlow-test.co.uk')
    expect(websiteOrQuotePage('', page)).toBe(page)
    expect(websiteOrQuotePage(null, page)).toBe(page)
    expect(websiteOrQuotePage('  ', null)).toBe('')
  })
  it('a limited company with no website is sent with its quote page', () => {
    const checked = checkUkDetails({ ...good, website: '' }, [], page)
    expect(checked.ok && checked.details.website).toBe(page)
  })
  it('a sole trader with no website too', () => {
    const checked = checkUkDetails({ ...good, kind: 'sole_trader', website: '' }, [], page)
    expect(checked.ok && checked.details.website).toBe(page)
  })
  it('a website typed is kept, written the standard way', () => {
    const checked = checkUkDetails(good, [], page)
    expect(checked.ok && checked.details.website).toBe('https://harlow-test.co.uk')
  })
  it('with no quote page either, a limited company is still asked for a website', () => {
    const checked = checkUkDetails({ ...good, website: '' }, [], null)
    expect(checked.ok ? '' : checked.errors.website).toMatch(/Enter your website/)
  })
})

describe('Companies House: by number', () => {
  it('a company number is looked up as one; a short number or a name is not', () => {
    expect(numberSearched('16175650')).toBe('16175650')
    expect(numberSearched('1617 5650')).toBe('16175650')
    expect(numberSearched('175650')).toBe('00175650')
    expect(numberSearched('sc123456')).toBe('SC123456')
    expect(numberSearched('1234')).toBeNull()
    expect(numberSearched('Harlow')).toBeNull()
    expect(numberSearched('3M Limited')).toBeNull()
  })
  it('the company profile becomes a match like a search result', () => {
    expect(companyOfProfile({ company_name: 'HARLOW TEST LIMITED', company_number: '01234567', company_status: 'active', registered_office_address: { address_line_1: '12 High Street', locality: 'Leeds', postal_code: 'ls1 4ab' } })).toMatchObject({ name: 'HARLOW TEST LIMITED', number: '01234567', address: { line1: '12 High Street', city: 'Leeds', postcode: 'LS1 4AB' } })
    expect(companyOfProfile({ company_name: 'GONE LTD', company_number: '07654321', company_status: 'dissolved' })).toBeNull()
  })
})

describe('Reditus', () => {
  it('the sign-up is told only for a visitor from a partner’s link, without GPC, with consent where it is asked', () => {
    expect(joinedAllowed('_gr_id=abc', false)).toBe(true)
    expect(joinedAllowed('', false)).toBe(false)
    expect(joinedAllowed('_gr_id=abc', true)).toBe(false)
    expect(joinedAllowed('_gr_id=abc; q_ask=1', false)).toBe(false)
    expect(joinedAllowed('_gr_id=abc; q_ask=1; q_consent=rejected', false)).toBe(false)
    expect(joinedAllowed('q_ask=1; _gr_id=abc; q_consent=accepted', false)).toBe(true)
    expect(joinedPending('a=1; q_joined=1')).toBe(true)
    expect(joinedPending('q_joined=')).toBe(false)
  })
  it('the loader: the queue, the 60 days, the customer, one page view, from the script address', () => {
    const code = reditusLoader('9b5a5ae1-ae28-49f4-a642-968714813c2d')
    expect(code).toContain('"https://script.getreditus.com/v2.js"')
    expect(code).toContain("gr('initCustomer',\"9b5a5ae1-ae28-49f4-a642-968714813c2d\")")
    expect(code).toContain("gr('track','pageview')")
    expect(code).toContain('w.gr.ce=60')
  })
  it('the banner names what is on', () => {
    expect(bannerText(true, false)).toMatch(/Meta advertising cookie/)
    expect(bannerText(false, true)).toMatch(/partner programme \(Reditus\)/)
    expect(bannerText(true, true)).toMatch(/Meta and from our partner programme/)
  })
})

describe('the Stripe customer for a first purchase', () => {
  const fake = (existing: Array<{ id: string; metadata: Record<string, string> }>, fail = false) => {
    const made: unknown[] = []
    const stripe = {
      customers: {
        list: async () => ({ data: existing }),
        create: async (params: unknown) => {
          if (fail) throw new Error('down')
          made.push(params)
          return { id: 'cus_new' }
        },
      },
    } as unknown as Stripe
    return { stripe, made }
  }
  it('made with the email and the business id as user_id (what Reditus matches on)', async () => {
    const { stripe, made } = fake([])
    expect(await customerForCheckout(stripe, 'tnt_1', 'sam@harlow-test.co.uk')).toBe('cus_new')
    expect(made).toEqual([{ email: 'sam@harlow-test.co.uk', metadata: { user_id: 'tnt_1', tenant_id: 'tnt_1' } }])
  })
  it('one an abandoned checkout left for this business is used again; another business’s is not', async () => {
    const { stripe, made } = fake([{ id: 'cus_other', metadata: { user_id: 'tnt_2' } }, { id: 'cus_mine', metadata: { user_id: 'tnt_1' } }])
    expect(await customerForCheckout(stripe, 'tnt_1', 'sam@harlow-test.co.uk')).toBe('cus_mine')
    expect(made).toEqual([])
  })
  it('never blocks a purchase: Stripe down or no email, Checkout makes the customer as before', async () => {
    expect(await customerForCheckout(fake([], true).stripe, 'tnt_1', 'sam@harlow-test.co.uk')).toBeNull()
    expect(await customerForCheckout(fake([]).stripe, 'tnt_1', null)).toBeNull()
  })
})
