// T-219 check, the other half: the assistant and the calendar open to EVERY business (the launch
// flag ON). The site shows her, her own page is there, the demo call starts and makes nothing
// real, and the start screen has presence on a wide screen. The demo is behind the bot check, so
// the web app has Cloudflare's published always-pass TEST keys and there is no stand-in for
// Cloudflare: IT NEEDS THE INTERNET. No voice engine and no model is asked (stand-ins, port 8804).
//
// What it proves
//   A  Home, as the server draws it: the tag above the headline, the menu item between Features and
//      Pricing, her section (four cards, the demo, a sample of what a business is sent, the time
//      picker), her tile, her three questions, the mission line; and nothing of "job updates"
//   B  /murph: found, with its own title and description, one h1, its sections in order, what is
//      coming marked as coming, and the plans' own minutes
//   C  the demo call, in a browser: it starts (the bot check passed), she "books" and "takes a
//      message" and the screen says each time that nothing happened; afterwards there is a call
//      of the example business's with what it cost, and NOTHING ELSE: no request, no booking, no
//      unfinished request, no handover, no email, no push
//   D  the limits: a visitor's own for the day, then the site's; past either the page shows a
//      sample call
//   E  the start screen at 390, 1280 and 1920 px: the cards as T-218 had them, a larger name and
//      logo, the block in the middle of a wide screen, a tint of the business's colour behind it
// Screens: scripts/hardcore-test/results/t219/
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t219on --sets t219on
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { h } from './t201/harness.mts'
import { ROOT, http, shortId } from './lib.mjs'
import { CLOUDFLARE, done, mails, openBusiness, openPage, pushes, sleep, type Json } from './t218b-kit.mts'
import { ASSISTANT_NAME } from '../../packages/shared/src/assistant'
import { DEMO_TENANT_ID } from '../../packages/shared/src/demo'
import { DEMO_NOT_REAL } from '../../apps/web/src/lib/assistant/demo'
import { DEMO_WORDS } from '../../apps/web/src/lib/assistant/demo-words'
import { MURPH_FAQ, MURPH_HOME, MURPH_JOBS, MURPH_PAGE } from '../../apps/web/src/lib/marketing/murph-copy'

const { app, cfg, check, section, rows } = h
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t219')
mkdirSync(outDir, { recursive: true })
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
const text = (html: string) => html.replace(/<script\b[\s\S]*?<\/script>/g, '').replace(/<style\b[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const demoRows = (table: string) => rows(table, `tenant_id=eq.${DEMO_TENANT_ID}&select=id`)
const demoCalls = () => rows('assistant_calls', `tenant_id=eq.${DEMO_TENANT_ID}&kind=eq.demo&select=*&order=created_at.asc`)
// the day's count starts from nothing each run
await http('DELETE', `${cfg.supabaseUrl}/rest/v1/assistant_calls?tenant_id=eq.${DEMO_TENANT_ID}&kind=eq.demo`, { headers: admin })
const before = { quotes: (await demoRows('quotes')).length, requests: (await demoRows('quote_requests')).length, bookings: (await demoRows('bookings')).length, leads: (await demoRows('request_leads')).length }

try {
  section('The example business, and Cloudflare')
  check('the example business is on this stack, with services to price', (await rows('tenants', `id=eq.${DEMO_TENANT_ID}&select=id,is_demo`))[0]?.is_demo === true && (await rows('services', `tenant_id=eq.${DEMO_TENANT_ID}&select=id`)).length > 0)
  const reach = await fetch(`https://${CLOUDFLARE}/turnstile/v0/api.js`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.status).catch((e: Error) => e.name)
  check('Cloudflare can be reached from this machine (THIS CHECK NEEDS THE INTERNET: the demo call fails without it)', reach === 200, reach)

  // -------------------------------------------------------------------------
  section('A. Home, with the flag on')
  {
    const html = await (await fetch(`${app}/`)).text()
    const words = text(html)
    const at = (mark: string) => html.indexOf(mark)
    // T-220b: the tag above the headline was removed
    check('there is no tag above the headline', at('data-testid="murph-tag"') < 0 && !words.includes('New: '))
    const menu = [...html.slice(at('<nav'), at('</nav>')).matchAll(/href="(\/[a-z]*)"/g)].map((m) => m[1])
    check('the menu has her page between Features and Pricing', menu.indexOf('/murph') === menu.indexOf('/features') + 1 && menu.indexOf('/pricing') === menu.indexOf('/murph') + 1, menu)
    // T-220b: it moved again: straight after "Set up in minutes", before "Add it anywhere"
    check('her section is straight after "Set up in minutes", before "Add it anywhere"', at('data-testid="hero"') < at('data-testid="statistics"') && at('data-testid="statistics"') < at('data-testid="notices"') && at('data-testid="setup"') < at('data-testid="murph"') && at('data-testid="murph"') < at('data-testid="add-it-section"') && words.includes(MURPH_HOME.heading) && words.includes(MURPH_HOME.line))
    check('four cards, outcomes only, in the owner’s words', (html.match(/data-testid="murph-card"/g) ?? []).length === 4 && MURPH_JOBS.every((job) => words.includes(`${job.title} ${job.text}`)), MURPH_JOBS.filter((job) => !words.includes(`${job.title} ${job.text}`)).map((job) => job.title))
    check(`the live demo ("Talk to ${ASSISTANT_NAME}", as the example business) is beside a sample of what a business is sent`, at('data-testid="murph-demo"') > 0 && at('data-testid="talk-to-assistant"') > 0 && at('data-testid="murph-sample-notes"') > at('data-testid="murph-demo"') && words.includes(DEMO_WORDS.notice) && /Call \w+ back about when the work can start, today/.test(words))
    check('under it: "Then they pick a time. No phone tag.", with the time picker', at('data-testid="murph-pick-time"') > at('data-testid="murph-sample-notes"') && words.includes(MURPH_HOME.pickTime.heading) && at('data-testid="launch-picture-times"') > 0)
    check('"Add it anywhere" has a "By voice" tile, and the earlier launch section is not drawn as well', (html.match(/data-testid="add-it-item"/g) ?? []).length === 6 && at('data-way="voice"') > 0 && words.includes(MURPH_HOME.tile.title) && at('data-testid="launch"') < 0)
    check('the plan cards carry her minutes, from the plans', /30 minutes a month of Murph/.test(words) && /120 minutes a month of Murph/.test(words))
    check('her three questions are among the questions, the honest "Not yet." included', MURPH_FAQ.every((item) => words.includes(item.q)) && words.includes('Not yet. Your customers talk to her on the web'))
    check('the closing band has the mission line', at('data-testid="closing-mission"') > at('data-testid="closing"') && words.includes(MURPH_HOME.mission))
    check('nothing on Home says "job updates", and neither ruled-out word is on it', !/job updates?/i.test(words) && !new RegExp(['recep', 'tionist'].join(''), 'i').test(words))
    check('the hero is unchanged: the same headline, and still two yellow buttons on the page', words.includes('Instant quotes for your customers, in your prices.') && (html.match(/data-cta="main"/g) ?? []).length === 2, (html.match(/data-cta="main"/g) ?? []).length)
  }

  // -------------------------------------------------------------------------
  section('B. /murph')
  {
    const res = await fetch(`${app}/murph`)
    const html = await res.text()
    const words = text(html)
    check('found, with its own title and description, for search and for sharing', res.status === 200 && html.includes(`<title>${MURPH_PAGE.meta.title}</title>`) && /<meta name="description" content="Murph is your always-on assistant: an AI assistant your customers talk to/.test(html) && /<meta property="og:title" content="Murph, your always-on assistant/.test(html) && /<meta name="twitter:card" content="summary_large_image"/.test(html) && /<link rel="canonical" href="[^"]*\/murph"/.test(html), html.match(/<title>[^<]*<\/title>/)?.[0])
    check('one h1: "Meet Murph. She doesn’t just take messages. She takes care of them."', (html.match(/<h1\b/g) ?? []).length === 1 && words.includes(`${MURPH_PAGE.hero.title} ${MURPH_PAGE.hero.line}`))
    const order = ['murph-hero', 'murph-demo', 'murph-does', 'murph-learns', 'murph-rules', 'murph-reach', 'murph-minutes', 'murph-next'].map((id) => html.indexOf(`data-testid="${id}"`))
    check('its sections in order: the demo, what she does, how she learns, her rules, how customers reach her, minutes, what is coming', order.every((place) => place > 0) && [...order].sort((a, b) => a - b).join() === order.join(), order)
    check('what is coming (job updates, phone numbers) is each marked "Coming soon", and is nowhere else on the page', (html.match(/data-testid="murph-coming"/g) ?? []).length === 2 && (words.match(/Coming soon/g) ?? []).length === 2 && (words.match(/Job updates/g) ?? []).length === 1)
    check('minutes on each plan are the plans’ own (30 and 120), with the free start’s 10', (html.match(/data-testid="murph-plan-minutes"/g) ?? []).length === 2 && /Starter\s*30\s*minutes a month/.test(words) && /Pro\s*120\s*minutes a month/.test(words) && words.includes('The free start includes 10 minutes in all'))
    check('her rules are on the page: prices only from the price list, an AI assistant, transcribed not recorded', MURPH_PAGE.rules.items.every((item) => words.includes(item.title)))
  }

  // -------------------------------------------------------------------------
  section('C. The demo call')
  const { browserDeps } = await import('./browser.mjs')
  const browser = await browserDeps().chromium.launch()
  const pageErrors: string[] = []
  try {
    for (const [width, url] of [[1280, '/'], [390, '/murph']] as const) {
      const o = await openPage(browser, pageErrors, width, `${app}${url}`)
      const label = `${width} ${url}`
      await o.p.waitForLoadState('networkidle').catch(() => undefined)
      check(`${label}: nothing scrolls sideways`, (await o.p.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')) === true)
      await o.p.screenshot({ path: path.join(outDir, `${url === '/' ? 'home' : 'murph'}-${width}.png`), fullPage: true })
      const talk = o.p.locator('[data-testid=murph-demo] [data-testid=talk-to-assistant]').first()
      await talk.scrollIntoViewIfNeeded()
      mails.length = 0
      pushes.length = 0
      const callsBefore = (await demoCalls()).length
      await talk.click()
      const started = await o.posted('/api/public/assistant/demo')
      check(`${label}: "Talk to ${ASSISTANT_NAME}" starts a demo call: the bot check ran, and the route answers 200`, started?.status === 200 && typeof started.body.turnstileToken === 'string' && o.cloudflare.length >= 2, { status: started?.status, cloudflare: o.cloudflare.length })
      const live = await o.p.locator('[data-testid=assistant][data-stage=live]').waitFor({ timeout: 30_000 }).then(() => true).catch(() => false)
      check(`${label}: the call is live, with no details asked for first`, live && (await o.p.locator('#call-name').count()) === 0)
      const engine = o.socket()
      if (live && engine) {
        // she asks for free times, books the first, and takes a message: each as the real engine would ask
        const answered = async (id: string) => {
          for (let i = 0; i < 200; i++) {
            const hit = engine.got.find((m) => ((m.toolResponse as { functionResponses?: Array<{ id: string }> } | undefined)?.functionResponses ?? []).some((r) => r.id === id))
            if (hit) return ((hit.toolResponse as { functionResponses: Array<{ id: string; response: Json }> }).functionResponses.find((r) => r.id === id)!.response ?? {}) as Json
            await sleep(100)
          }
          return null
        }
        engine.send({ toolCall: { functionCalls: [{ id: 't1', name: 'get_free_times', args: { kind: 'visit', why: 'caller_asked' } }] } })
        const free = await answered('t1')
        const slots = ((free?.output ?? free) as { freeTimes?: Array<{ id: string; when: string }> } | null)?.freeTimes ?? []
        check(`${label}: she is given free times to offer (made up for the demo)`, slots.length >= 2, free)
        engine.send({ toolCall: { functionCalls: [{ id: 't2', name: 'book_time', args: { slot: slots[0]?.id, kind: 'visit' } }] } })
        const bookedAnswer = await answered('t2')
        const booked = await o.p.locator('[data-testid=card-done]').first().innerText({ timeout: 10_000 }).catch(() => '')
        check(`${label}: "booked" on the screen says that nothing was: "${DEMO_NOT_REAL.booked}"`, booked.includes('Visit booked') && booked.includes(DEMO_NOT_REAL.booked), { booked, answer: bookedAnswer })
        engine.send({ toolCall: { functionCalls: [{ id: 't3', name: 'take_message', args: { message: 'Please ring me about the start date.', about: 'the start date' } }] } })
        const passed = await answered('t3')
        await sleep(600)
        const cards = await o.p.locator('[data-testid=card-done]').allInnerTexts()
        check(`${label}: a message "passed on" says the business would be told in a real call`, cards.some((c) => c.includes('Message passed on') && c.includes(DEMO_NOT_REAL.told)) && /will get back to you today/.test(JSON.stringify(passed)), cards)
        await sleep(1200)
        await o.p.locator('[data-testid=call-end]').click()
        const ended = await o.p.locator('[data-testid=call-ended]').innerText({ timeout: 15_000 }).catch(() => '')
        check(`${label}: it ends on "${DEMO_WORDS.ended}"`, ended.includes(DEMO_WORDS.ended), ended)
      }
      // T-222: wait for the call's end to be recorded, not for a fixed time. (The end is one request to a
      // route the development server compiles when it is first asked for; that compile has been seen to take
      // 3 seconds, longer than the 2.5 this used to wait, and the check then read the row a moment too early.)
      for (let i = 0; i < 60 && ((await demoCalls()).at(-1) as Json | undefined)?.status !== 'ended'; i++) await sleep(250)
      const calls = await demoCalls()
      const mine = calls.at(-1) as Json | undefined
      check(`${label}: one call is kept, the example business's own, of its own kind, with what it cost us`, calls.length === callsBefore + 1 && mine?.kind === 'demo' && mine.placed_on === 'site' && mine.status === 'ended' && !!mine.cost_json && (mine.cost_json as Json).engine === 'gemini', { n: calls.length - callsBefore, kind: mine?.kind, status: mine?.status, cost: mine?.cost_json })
      check(`${label}: no name, email or phone number is kept with it, and nothing was passed on`, JSON.stringify(Object.keys((mine?.contact_json ?? {}) as Json).sort()) === JSON.stringify(['demoVisitor', 'email', 'name', 'phone']) && (mine?.contact_json as Json).name === '' && (mine?.contact_json as Json).email === null && mine?.handover_json === null && mine?.booking_id === null && mine?.made_quote_id === null && mine?.notes_sent_at === null, mine?.contact_json)
      const after = { quotes: (await demoRows('quotes')).length, requests: (await demoRows('quote_requests')).length, bookings: (await demoRows('bookings')).length, leads: (await demoRows('request_leads')).length }
      check(`${label}: NOTHING real was made: no request, no estimate, no booking, no unfinished request, no email, no push`, JSON.stringify(after) === JSON.stringify(before) && mails.length === 0 && pushes.length === 0, { before, after, mails: mails.map((m) => m.Tag), pushes: pushes.length })
      await o.ctx.close()
    }

    // -----------------------------------------------------------------------
    section('D. The limits, and the sample call')
    {
      const start = (address: string) => http('POST', `${app}/api/public/assistant/demo`, { headers: { 'x-forwarded-for': address }, body: { turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', deviceId: `device-t219-${shortId()}-000001` }, timeoutMs: 60_000 })
      const none = await http('POST', `${app}/api/public/assistant/demo`, { body: { deviceId: `device-t219-${shortId()}-000001` } })
      check('no bot check, no demo call: refused as "could not run", and the page is told to show the sample', none.status === 403 && (none.json as Json).sample === true && ((none.json as { error?: { code?: string } }).error?.code === 'HUMAN_CHECK_NOT_RUN'), none.json)
      const a = [await start('203.0.113.7'), await start('203.0.113.7'), await start('203.0.113.7'), await start('203.0.113.7')]
      check('one visitor: three demo calls in a day, and the fourth is refused with the sample', a.slice(0, 3).every((r) => r.status === 200) && a[3]!.status === 429 && (a[3]!.json as { error?: { code?: string; message?: string }; sample?: boolean }).error?.code === 'DEMO_LIMIT' && (a[3]!.json as Json).sample === true && (a[3]!.json as { error: { message: string } }).error.message === DEMO_WORDS.visitor_limit, a.map((r) => r.status))
      const b = [await start('203.0.113.9'), await start('203.0.113.9')]
      check("the site's cap for the day (6 on this stack): the next visitor's call is refused, with the sample", b[0]!.status === 200 && b[1]!.status === 429 && (b[1]!.json as { error?: { code?: string; message?: string } }).error?.code === 'DEMO_BUSY' && (b[1]!.json as { error: { message: string } }).error.message === DEMO_WORDS.site_cap, b.map((r) => r.status))
      check('what a visitor’s page is sent holds no instructions of hers and nothing of what a call costs', a[0]!.status === 200 && ['instruction', 'prices', 'tuning', 'guard', 'typical', 'contact'].every((key) => !(key in (a[0]!.json as Json))) && typeof (a[0]!.json as Json).session === 'string' && (a[0]!.json as { limits?: { callSeconds?: number } }).limits?.callSeconds === 120, Object.keys(a[0]!.json as Json))
      const o = await openPage(browser, pageErrors, 390, `${app}/`)
      // the page has to be awake before the press (section C waits the same way): a press on the
      // server's own markup, before the page's script has taken it over, does nothing at all
      await o.p.waitForLoadState('networkidle').catch(() => undefined)
      const talk = o.p.locator('[data-testid=murph-demo] [data-testid=talk-to-assistant]').first()
      await talk.scrollIntoViewIfNeeded()
      await talk.click()
      const busy = await o.posted('/api/public/assistant/demo')
      const sample = await o.p.locator('[data-testid=murph-demo-sample]').waitFor({ timeout: 20_000 }).then(() => true).catch(() => false)
      const told = await o.p.locator('[data-testid=assistant-message]').innerText().catch(() => '')
      check('with the cap reached, the page says so and shows a sample call in its place', busy?.status === 429 && sample && told === DEMO_WORDS.site_cap && (await o.p.locator('[data-testid=murph-sample-call]').innerText()).includes(`Hello, I'm ${ASSISTANT_NAME}`) && (await o.p.locator('[data-testid=call-back-form]').count()) === 0, { status: busy?.status, told })
      await o.p.locator('[data-testid=murph-demo-card]').first().screenshot({ path: path.join(outDir, 'demo-sample-390.png') })
      await o.ctx.close()
    }

    // -----------------------------------------------------------------------
    section('E. The start screen at 390, 1280 and 1920 px')
    {
      const biz = await openBusiness('tnt_t219presence00000000a')
      // a logo, drawn here
      {
        const ctx = await browser.newContext({ viewport: { width: 800, height: 400 }, deviceScaleFactor: 1 })
        const p = await ctx.newPage()
        await p.setContent('<div id="l" style="width:520px;height:200px;display:flex;align-items:center;gap:24px;font:700 84px Georgia,serif;color:#14342b;background:transparent"><span style="display:inline-block;width:150px;height:150px;border-radius:32px;background:#1f6f5c"></span>Harlow</div>')
        const png = await p.locator('#l').screenshot({ omitBackground: true })
        await ctx.close()
        const form = new FormData()
        form.append('file', new Blob([png], { type: 'image/png' }), 'logo.png')
        await fetch(`${app}/api/tenant/logo`, { method: 'POST', headers: biz.cookie, body: form })
      }
      const want: Record<number, { logo: number; name: string; centred: boolean }> = { 390: { logo: 56, name: '24px', centred: false }, 1280: { logo: 96, name: '48px', centred: true }, 1920: { logo: 96, name: '48px', centred: true } }
      for (const width of [390, 1280, 1920]) {
        const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : width === 1280 ? 900 : 1080 }, reducedMotion: 'reduce' })
        const p = await ctx.newPage()
        await p.goto(`${app}/quote/${biz.slug}`, { waitUntil: 'networkidle' })
        await p.locator('[data-testid=start-choices]').waitFor({ timeout: 40_000 })
        await p.waitForTimeout(700)
        // (written as text: a function handed to the page must not carry this script's own helpers with it)
        const m = (await p.evaluate(`(() => {
          const page = document.querySelector('[data-testid=request-form]')
          const spacers = [...page.children].filter((el) => el.getAttribute('aria-hidden') === 'true' && /flex-\\[/.test(el.className)).map((el) => Math.round(el.getBoundingClientRect().height))
          const tint = document.querySelector('[data-testid=start-tint]')
          const cards = [...document.querySelectorAll('[data-testid=start-choice]')].map((el) => [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)])
          const logo = document.querySelector('[data-testid=start-logo]')
          return {
            logo: logo ? Math.round(logo.getBoundingClientRect().height) : 0,
            name: getComputedStyle(document.querySelector('[data-testid=start-heading]')).fontSize,
            spacers,
            cards,
            tint: tint ? { image: getComputedStyle(tint).backgroundImage, height: Math.round(tint.getBoundingClientRect().height), top: Math.round(tint.getBoundingClientRect().top) } : null,
            primary: getComputedStyle(page).getPropertyValue('--color-primary-rgb').trim(),
            sideways: document.documentElement.scrollWidth > window.innerWidth + 1,
            viewport: window.innerHeight,
          }
        })()`)) as { logo: number; name: string; spacers: number[]; cards: number[][]; tint: { image: string; height: number; top: number } | null; primary: string; sideways: boolean; viewport: number }
        const w = want[width]!
        check(`${width}: the business's logo is ${w.logo} px tall and its name ${w.name}`, m.logo === w.logo && m.name === w.name, { logo: m.logo, name: m.name })
        check(`${width}: the cards are as T-218 had them: the estimate 112 px or more, the others 96 or more, in a column no wider than 560 px`, m.cards.length === 3 && m.cards[0]![1]! >= 112 && m.cards.slice(1).every((c) => c[1]! >= 96) && m.cards.every((c) => c[0]! <= 560), m.cards)
        check(w.centred ? `${width}: the block is in the middle of the screen (the same room above it as below)` : `${width}: on a phone the block sits in the upper middle, as before`, m.spacers.length === 2 && (w.centred ? Math.abs(m.spacers[0]! - m.spacers[1]!) <= 2 && m.spacers[0]! > 20 : m.spacers[0]! <= m.spacers[1]!), m.spacers)
        check(`${width}: a tint of the business's own colour lies behind its name, from the top of the page, fading out`, !!m.tint && m.tint.top === 0 && /gradient/.test(m.tint.image) && m.tint.image.includes(m.primary.split(' ').join(', ')) && Math.abs(m.tint.height - Math.round(m.viewport * 0.55)) <= 2, m.tint)
        check(`${width}: nothing scrolls sideways`, m.sideways === false)
        await p.screenshot({ path: path.join(outDir, `start-${width}.png`) })
        await ctx.close()
      }
    }
    check('no page raised a script error', pageErrors.length === 0, pageErrors.slice(0, 3))
  } finally {
    await browser.close()
  }
} catch (error) {
  check('the script ran to its end', false, error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 400) : String(error))
}
done()
