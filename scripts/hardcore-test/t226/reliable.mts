// T-226, the "reliable" section of verify-t226 (H4 review 1.15b: bounces and spam complaints; H1: the two
// small text checks' settings). Against the built web app and the local database. No model is asked, no
// email is sent, and Postmark is never reached.
//
// The checks' web app has no POSTMARK_WEBHOOK_SECRET (not in apps/web/.env.local, not in the checks'
// settings), so the webhook there must refuse every event. A bounce is then put on the suppression list
// the way the webhook would write it (the same row, through the service role), and what the business
// sees is checked through the real dashboard route and page.
//
// What it proves
//   H4  the Postmark webhook refuses everything on a server where it is not set up, and writes nothing;
//       Postmark's events read as the owner asked (a bounce for good and a complaint mark the address, a
//       soft bounce does not, a reactivation takes it off); the list is closed to signed-in businesses;
//       a quote whose customer's address bounced (or complained) says so on the dashboard, and no other
//   H1  the registry: service_match and whatsapp_intent on the faster flash model, thinking "low", no overflow
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import type { Harness } from '../t201/harness.mts'
import { ROOT, http, shortId } from '../lib.mjs'
import { browserCookies } from '../t224/kit.mts'
import { accepted, ask, countryBusiness, said } from './area-kit.mts'

type Shared = typeof import('../../../packages/shared/src/email-suppression.ts')

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app, cfg } = h
  const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
  const listed = async (email: string) => (await rows('email_suppressions', `email=eq.${encodeURIComponent(email)}&select=email,reason,detail`))[0] ?? null
  const mine: string[] = []

  // =========================================================================
  section('H4. The Postmark webhook, on a server where it is not set up')
  // =========================================================================
  {
    const address = `bounce.${shortId()}@example.com`
    const bounce = { RecordType: 'Bounce', Type: 'HardBounce', Email: address, Inactive: true }
    const hook = `${app}/api/webhooks/postmark`
    const bare = await http('POST', hook, { body: bounce })
    const header = await http('POST', hook, { headers: { 'X-Postmark-Webhook-Secret': 'a-guess' }, body: bounce })
    const basic = await http('POST', hook, { headers: { Authorization: `Basic ${Buffer.from('postmark:a-guess').toString('base64')}` }, body: bounce })
    const code = (r: { json: unknown }) => (r.json as { error?: { code?: string } } | null)?.error?.code
    check('a bounce posted to the webhook with no secret is refused as "not set up" (503), so Postmark keeps it and tries later', bare.status === 503 && code(bare) === 'NOT_CONFIGURED', { status: bare.status, body: bare.json })
    check('…and so is one with a guessed secret, in the header or as basic auth', header.status === 503 && basic.status === 503, { header: header.status, basic: basic.status })
    check('…and none of the three put the address on the suppression list', (await listed(address)) === null)
    const log = process.env.WEB_LOG && existsSync(process.env.WEB_LOG) ? readFileSync(process.env.WEB_LOG, 'utf8') : null
    if (log !== null) check('the web app\'s log says the webhook is not set up, and never holds the address', log.includes('[Postmark webhook] Not configured') && !log.includes(address))
  }

  // =========================================================================
  section('H4. What Postmark\'s events do to an address (the webhook\'s own reader)')
  // =========================================================================
  {
    // The product's reader of Postmark's events, run on the four shapes the webhook is sent
    const { readPostmarkEvent } = (await import('../../../packages/shared/src/email-suppression.ts')) as Shared
    const hard = readPostmarkEvent({ RecordType: 'Bounce', Type: 'HardBounce', Email: 'Jo.Bounce@Example.com', Inactive: true })
    const soft = readPostmarkEvent({ RecordType: 'Bounce', Type: 'SoftBounce', Email: 'jo@example.com', Inactive: false })
    const spam = readPostmarkEvent({ RecordType: 'SpamComplaint', Email: 'jo@example.com' })
    const back = readPostmarkEvent({ RecordType: 'SubscriptionChange', Recipient: 'jo.bounce@example.com', SuppressSending: false })
    check('a bounce for good marks the address "bounced", in small letters', hard.kind === 'suppress' && hard.email === 'jo.bounce@example.com' && hard.reason === 'bounced', hard)
    check('…a soft bounce changes nothing', soft.kind === 'ignore', soft)
    check('…a spam complaint marks it "spam_complaint"', spam.kind === 'suppress' && spam.reason === 'spam_complaint', spam)
    check('…and Postmark reactivating the address takes it off the list', back.kind === 'reactivate' && back.email === 'jo.bounce@example.com', back)
  }

  // =========================================================================
  section('H4. The business sees that its customer\'s emails are not delivered')
  // =========================================================================
  {
    const biz = await countryBusiness('t226rel', 'US', 'USD')
    const id = shortId()
    const bounced = { name: 'Jordan Bounce', email: `Jordan.Bounce.${id}@Example.com` }
    const complained = { name: 'Riley Complaint', email: `riley.complaint.${id}@example.com` }
    const fine = { name: 'Avery Fine', email: `avery.fine.${id}@example.com` }
    const [a, b, c] = await Promise.all([ask(biz, '63021', bounced), ask(biz, '63021', complained), ask(biz, '63021', fine)])
    check('the fixture: three customers\' requests are accepted', accepted(a) && accepted(b) && accepted(c), [said(a), said(b), said(c)])

    // the rows the webhook writes for a hard bounce and a complaint (it is not set up on this server)
    const bouncedKey = bounced.email.toLowerCase()
    mine.push(bouncedKey, complained.email)
    await h.sb.insert('email_suppressions', { email: bouncedKey, reason: 'bounced', detail: 'HardBounce' })
    await h.sb.insert('email_suppressions', { email: complained.email, reason: 'spam_complaint', detail: 'SpamComplaint' })

    const quoteOf = async (quoteId: string) => {
      const res = await http('GET', `${app}/api/quotes/${quoteId}`, { headers: biz.cookie })
      return { status: res.status, undelivered: (res.json as { emailUndelivered?: unknown } | null)?.emailUndelivered }
    }
    const [qa, qb, qc] = await Promise.all([quoteOf(a.id), quoteOf(b.id), quoteOf(c.id)])
    check('the quote of a customer whose address bounced (typed with capitals) says it is undelivered: "bounced"', qa.status === 200 && JSON.stringify(qa.undelivered) === JSON.stringify({ address: bouncedKey, reason: 'bounced' }), qa)
    check('…the quote of a customer who marked an email as spam says "spam_complaint"', qb.status === 200 && JSON.stringify(qb.undelivered) === JSON.stringify({ address: complained.email, reason: 'spam_complaint' }), qb)
    check('…and any other customer\'s quote says nothing (emailUndelivered null)', qc.status === 200 && qc.undelivered === null, qc)

    // the list is the server's alone: a signed-in business cannot read it, even its own customer's row
    const peek = await http('GET', `${cfg.supabaseUrl}/rest/v1/email_suppressions?select=email`, { headers: { apikey: cfg.anonKey, Authorization: `Bearer ${biz.accessToken}` } })
    const seen = Array.isArray(peek.json) ? peek.json.length : null
    check('a signed-in business cannot read the suppression list', !peek.ok || seen === 0, { status: peek.status, seen })

    const { browserDeps } = await import('../browser.mjs')
    const browser = await browserDeps().chromium.launch()
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', timezoneId: 'America/Chicago', locale: 'en-US' })
      await ctx.addCookies(browserCookies(biz))
      const page = await ctx.newPage()
      const lineOn = async (quoteId: string) => {
        await page.goto(`${app}/app/quotes/${quoteId}`, { waitUntil: 'networkidle' })
        await page.getByTestId('back-to-quotes').first().waitFor({ timeout: 30_000 }).catch(() => undefined)
        return (await page.getByTestId('email-undelivered').count()) ? (await page.getByTestId('email-undelivered').innerText()).trim() : null
      }
      const shownA = await lineOn(a.id)
      check(`the dashboard quote reads "Emails to ${bouncedKey} are not delivered: it bounced. Check the address with the customer, or reach them another way."`, shownA === `Emails to ${bouncedKey} are not delivered: it bounced. Check the address with the customer, or reach them another way.`, shownA)
      const shownB = await lineOn(b.id)
      check('…the complaint\'s quote reads "…are not sent any more: the customer marked one of our emails as spam. Reach them another way."', shownB === `Emails to ${complained.email} are not sent any more: the customer marked one of our emails as spam. Reach them another way.`, shownB)
      const shownC = await lineOn(c.id)
      const loaded = (await page.getByTestId('back-to-quotes').count()) > 0
      check('…and another customer\'s quote has no such line', loaded && shownC === null, { loaded, shownC })
      await ctx.close()
    } finally {
      await browser.close()
    }

    // taken off again, the line goes (the reactivation's delete)
    await http('DELETE', `${cfg.supabaseUrl}/rest/v1/email_suppressions?email=eq.${encodeURIComponent(bouncedKey)}`, { headers: admin })
    const cleared = await quoteOf(a.id)
    check('once the address is off the list, its quote says nothing again', cleared.status === 200 && cleared.undelivered === null, cleared)
  }

  // =========================================================================
  section('H1. The two small text checks\' settings')
  // =========================================================================
  {
    const registry = JSON.parse(readFileSync(path.join(ROOT, 'packages/shared/src/ai-models.json'), 'utf8')) as {
      tasks: Record<string, { provider?: string; model?: string; thinkingLevel?: string; overflow?: string }>
      models: Record<string, { thinkingLevels?: string[] }>
      prices: Record<string, { inputPerMTok?: number; outputPerMTok?: number }>
    }
    for (const task of ['service_match', 'whatsapp_intent']) {
      const line = registry.tasks[task]
      check(`"${task}" runs on gemini-3.6-flash, thinking "low", with no overflow model`, line?.provider === 'gemini' && line.model === 'gemini-3.6-flash' && line.thinkingLevel === 'low' && line.overflow === 'none', line)
    }
    const model = registry.models['gemini-3.6-flash']
    const price = registry.prices['gemini-3.6-flash']
    // the model both tasks ran on before T-226 (git: HEAD's registry)
    const before = registry.prices['gemini-3.8-flash'] ?? null
    check('…a model the registry knows, that takes "low", and that is priced', !!model?.thinkingLevels?.includes('low') && typeof price?.inputPerMTok === 'number' && typeof price?.outputPerMTok === 'number', { model, price })
    if (before) check('…at the same price per token as the model it replaced', before.inputPerMTok === price?.inputPerMTok && before.outputPerMTok === price?.outputPerMTok, { before, price })
  }

  // leave no address of this run on the platform-wide list
  for (const email of mine) await http('DELETE', `${cfg.supabaseUrl}/rest/v1/email_suppressions?email=eq.${encodeURIComponent(email)}`, { headers: admin })
}
