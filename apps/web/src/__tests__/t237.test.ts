/**
 * T-237: the sign-up form keeps only Business name, Email and Password. The server decides the country and currency
 * (the request's country, the q_cc cookie, the browser's time zone, the United States) and puts them in the new
 * account's metadata exactly as before (handle_new_user reads `country` and `currency`).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const links = vi.hoisted(() => [] as Array<Record<string, unknown>>)
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ allowed: true }),
  emailKey: (email: string) => email,
  getClientIp: () => '203.0.113.9',
  rateLimitedResponse: () => new Response('limited', { status: 429 }),
}))
vi.mock('@/lib/turnstile', () => ({ verifyTurnstileToken: async () => ({ ok: true }), HUMAN_CHECK_FAILED_MESSAGE: 'no' }))
vi.mock('@/lib/postmark', () => ({ isPostmarkConfigured: () => false, sendEmail: async () => ({ success: true }) }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({}),
  createAdminClient: () => ({
    auth: {
      admin: {
        generateLink: async (input: { options?: { data?: Record<string, unknown> } }) => {
          links.push(input.options?.data ?? {})
          return { data: { properties: { hashed_token: 'a'.repeat(40) } }, error: null }
        },
      },
    },
  }),
}))

import { POST as signup } from '@/app/api/auth/signup/route'

const SRC = join(__dirname, '..')

async function signUp(headers: Record<string, string>, extra: Record<string, unknown> = {}) {
  const response = await signup(
    new Request('http://localhost:3000/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ email: 'owner@example.com', password: 'a-long-password', businessName: 'Harbor Lane Painting', ...extra }),
    })
  )
  expect(response.status).toBe(200)
  const data = links[links.length - 1]!
  return { place: `${String(data.country)}/${String(data.currency)}`, answer: (await response.json()) as { ok: boolean; country?: string } }
}

describe('T-237: the server decides the country and currency', () => {
  beforeEach(() => {
    links.length = 0
  })

  it('the request\'s country first, then the q_cc cookie, then the time zone, then the United States', async () => {
    expect((await signUp({ 'x-vercel-ip-country': 'GB' }, { timeZone: 'America/Chicago' })).place).toBe('GB/GBP')
    expect((await signUp({ 'x-vercel-ip-country': 'US' }, { timeZone: 'Europe/London' })).place).toBe('US/USD')
    expect((await signUp({ cookie: 'q_cc=NL' })).place).toBe('NL/EUR')
    expect((await signUp({}, { timeZone: 'Europe/London' })).place).toBe('GB/GBP')
    expect((await signUp({})).place).toBe('US/USD')
    expect((await signUp({ 'x-vercel-ip-country': 'XX' }, { timeZone: 'Asia/Tokyo' })).place).toBe('US/USD')
  })

  it('a country or currency in the body is not read; the decided country is given back for Meta\'s consent check', async () => {
    const sent = await signUp({ 'x-vercel-ip-country': 'GB' }, { country: 'US', currency: 'USD' })
    expect(sent.place).toBe('GB/GBP')
    expect(sent.answer).toEqual({ ok: true, country: 'GB' })
    expect((await signUp({}, { country: 'NL', currency: 'EUR' })).place).toBe('US/USD')
  })
})

describe('T-237: the form', () => {
  it('has no country, currency or heard-from field; it sends the time zone and uses the country it is given back', () => {
    const page = readFileSync(join(SRC, 'app/(auth)/signup/page.tsx'), 'utf8')
    expect(page).not.toMatch(/CountryCurrencyFields|heardFrom|HEARD_FROM|country-select|currency-select|heard-from/)
    expect(page.match(/<input\b/g)).toHaveLength(3)
    expect(page).not.toMatch(/<select\b/)
    expect(page).toContain('timeZone: browserTimeZone()')
    expect(page).toContain("country: typeof result.data?.country === 'string' ? result.data.country : undefined")
    // the admin list shows the answer only when there is one
    expect(readFileSync(join(SRC, 'app/admin/signups/page.tsx'), 'utf8')).not.toContain('Not answered')
  })
})
