// T-218b check: a call from the quote link and from the website form STARTS, with the bot check
// really run. Every earlier check ran on a server with no bot check at all, which is why a call
// component that never ran it passed them all. This one does not stand in for Cloudflare:
// the web app is started with Cloudflare's own published TEST keys (the site key and the secret
// that always pass; they are in its documentation and protect nothing), the browser really loads
// challenges.cloudflare.com, and the server really asks Cloudflare about the token.
// IT NEEDS THE INTERNET. Nothing here touches production; no voice engine is asked (the Live
// token and the engine's socket are stand-ins), and no model.
//
// What it proves
//   A  the server, asked directly: no token = refused as "could not run" (with a call-back
//      offered, and no word about being a person), and the log says which refusal it was
//      (Cloudflare's own "no" is verify-t218bno's: these keys say yes to anything)
//   B  in a browser, 390 and 1280 px, on the quote link: the check's script is asked of Cloudflare
//      as soon as the details form opens; pressing Start sends a token and the server answers 200;
//      the check's element is the SAME element on the details form, while connecting, during the
//      call and after it
//   C  the same from the website form, in a frame on a page of another origin
//   D  a refused microphone leads to the call-back form, which sends a token too
//   E  a visit and "Already have a quote?" send a token (they use the request form's own check)
//   F  with Cloudflare blocked in the browser: one silent second try, then a plain line and the
//      call-back form, never "we could not confirm you are a person"; the call-back still goes
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t218b --sets t218b
// It needs the web app's development server started with the `t218b` set's settings
// (scripts/checks/manifest.mjs). The harness is T-201's.
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { h } from './t201/harness.mts'
import { ROOT, http, shortId } from './lib.mjs'
import { CLOUDFLARE, PORT, callsOf, done, openBusiness, openPage, refusalLines, sleep, type Json } from './t218b-kit.mts'
import { ASSISTANT_NAME } from '../../packages/shared/src/assistant'
import { CHECK_NOT_RUN_MESSAGE } from '../../apps/web/src/lib/assistant/human-check'
import { ASK_ANSWER } from '../../apps/web/src/lib/start-screen'

const { app, check, section } = h
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t218b')
mkdirSync(outDir, { recursive: true })
const { key, slug, service } = await openBusiness()

try {
  section('The business, and Cloudflare')
  {
    const quote = await h.submit(key, service, 'Dana Reyes')
    await h.waitForQuote(quote.id, (row) => ['sent', 'viewed'].includes(String(row.status)))
    const config = (await http('GET', `${app}/api/public/widget/config?tenantKey=${key}`)).json as Json
    check('the business offers all three, and the link for a quote already sent', JSON.stringify((config.start as Json | undefined)?.choices) === JSON.stringify(['estimate', 'talk', 'visit']) && (config.start as Json).ask === true, config.start)
    const reach = await fetch(`https://${CLOUDFLARE}/turnstile/v0/api.js`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.status).catch((e: Error) => e.name)
    check('Cloudflare can be reached from this machine (THIS CHECK NEEDS THE INTERNET: every check below fails without it)', reach === 200, reach)
  }

  // -------------------------------------------------------------------------
  section('A. The server, asked directly: the two refusals are told apart')
  {
    const body = (more: Json) => ({ tenantKey: key, placedOn: 'quote_link', contact: { name: 'Dana Reyes', email: 'dana.reyes@example.com', phone: '(555) 201-3434' }, deviceId: `device-t218b-${shortId()}-000001`, ...more })
    const before = (await callsOf()).length
    const none = await http('POST', `${app}/api/public/assistant/start`, { body: body({ checkNote: 'no-container' }), timeoutMs: 30_000 })
    const noneJson = none.json as { error?: { code?: string; message?: string }; callBack?: boolean } | null
    check('no token: refused (403) as a check that could not run, with a call-back offered', none.status === 403 && noneJson?.error?.code === 'HUMAN_CHECK_NOT_RUN' && noneJson.callBack === true, { status: none.status, json: noneJson })
    check('…and what the visitor is told says nothing about being a person', noneJson?.error?.message === CHECK_NOT_RUN_MESSAGE && !/person/i.test(String(noneJson?.error?.message)))
    check('…and it opened no call', (await callsOf()).length === before)
    // (Cloudflare's own "no" cannot be had from these keys: their secret says yes to anything. verify-t218bno has the keys that say no.)
    await sleep(500)
    const lines = refusalLines()
    check('the log says which refusal it was, in fixed words, with what the page said of its missing token', lines !== null && lines.some((line) => line.includes('[Assistant] the human check refused a call: no token (placed on: quote_link; the page said: no-container)')), lines?.slice(-2) ?? 'no WEB_LOG: run this through the checks')
  }

  // -------------------------------------------------------------------------
  section('B to F. In a browser, with the real check')
  {
    const { browserDeps } = await import('./browser.mjs')
    const browser = await browserDeps().chromium.launch()
    const pageErrors: string[] = []
    const open = (width: number, url: string, options: { mic?: 'ok' | 'refused'; blockCloudflare?: boolean } = {}) => openPage(browser, pageErrors, width, url, options)
    type Opened = Awaited<ReturnType<typeof openPage>>
    type Root = Opened['p'] | ReturnType<Opened['p']['frameLocator']>
    const stage = (root: Root, name: string, ms = 30_000) => root.locator(`[data-testid=assistant][data-stage=${name}]`).waitFor({ timeout: ms }).then(() => true).catch(() => false)
    /** Mark the check's element, and later ask whether the element on the page is still that one */
    const mark = (root: Root) => root.locator('[data-testid=human-check]').evaluate((el) => { (el as unknown as { marked: boolean }).marked = true })
    const same = async (root: Root) => (await root.locator('[data-testid=human-check]').count()) === 1 && (await root.locator('[data-testid=human-check]').evaluate((el) => (el as unknown as { marked?: boolean }).marked === true))
    const fillDetails = async (root: Root, who: string) => {
      await root.locator('#call-name').fill(who)
      await root.locator('#call-email').fill(`${who.toLowerCase().replace(/\s+/g, '.')}@example.com`)
      await root.locator('#call-phone').fill('(555) 201-3434')
    }
    const hasToken = (body: Json | undefined) => typeof body?.turnstileToken === 'string' && body.turnstileToken.length > 10
    const toTalk = async (root: Root) => {
      await root.locator('[data-testid=start-choice][data-choice=talk]').click({ timeout: 40_000 })
      return stage(root, 'details')
    }

    /** B and C: a whole call from the details form, with the element watched at every stage */
    async function wholeCall(label: string, o: Opened, root: Root, who: string) {
      const openedAt = Date.now()
      check(`${label}: "Talk to ${ASSISTANT_NAME}" opens her details form, and the check's element is on the page, outside the form`, (await toTalk(root)) && (await root.locator('[data-testid=human-check]').count()) === 1 && (await root.locator('form [data-testid=human-check]').count()) === 0)
      await mark(root)
      // the check starts as the form opens: Cloudflare's script is asked for before anything is pressed
      for (let i = 0; i < 100 && !o.cloudflare.some((c) => c.url.includes('/turnstile/v0/api.js')); i++) await sleep(100)
      const script = o.cloudflare.find((c) => c.url.includes('/turnstile/v0/api.js'))
      check(`${label}: Cloudflare's script is asked for as soon as the form opens, before Start is pressed (a request to ${CLOUDFLARE})`, !!script && o.sent.every((s) => s.path !== '/api/public/assistant/start'), { after: script ? script.at - openedAt : null, requests: o.cloudflare.length })
      await fillDetails(root, who)
      const before = (await callsOf()).length
      await root.locator('[data-testid=start-call]').click()
      const start = await o.posted('/api/public/assistant/start')
      check(`${label}: pressing Start sends the check's token, and /api/public/assistant/start answers 200`, start?.status === 200 && hasToken(start.body), { status: start?.status, token: typeof start?.body.turnstileToken, note: start?.body.checkNote })
      check(`${label}: the challenge itself ran in the browser (more of Cloudflare than its script was loaded)`, o.cloudflare.length >= 2, o.cloudflare.length)
      const live = await stage(root, 'live')
      check(`${label}: the call is live, and one call was opened for the business`, live && (await callsOf()).length === before + 1, { calls: (await callsOf()).length - before })
      check(`${label}: the check's element is still the one that was there on the details form`, await same(root))
      await sleep(1200) // a call under half a second counts nothing: a script is faster than a caller
      await root.locator('[data-testid=call-end]').click()
      const ended = await root.locator('[data-testid=call-ended]').waitFor({ timeout: 15_000 }).then(() => true).catch(() => false)
      check(`${label}: End ends it, and the element is still that one on the end screen`, ended && (await same(root)))
      check(`${label}: nobody was told they could not be confirmed as a person`, !(await root.locator('[data-testid=assistant]').innerText()).includes('could not confirm'))
    }

    try {
      for (const width of [390, 1280]) {
        // ---- B. the quote link ----
        const o = await open(width, `${app}/quote/${slug}`)
        await wholeCall(`${width} quote link`, o, o.p, width === 390 ? 'Robin Vale' : 'Morgan Hale')
        await o.p.screenshot({ path: path.join(outDir, `call-ended-${width}.png`) })
        await o.ctx.close()
      }

      // ---- C. the website form, in a frame on a page of another origin ----
      {
        const o = await open(1280, `http://127.0.0.1:${PORT}/outside?src=${encodeURIComponent(`${app}/embed/${key}`)}`)
        const frame = o.p.frameLocator('#form')
        await wholeCall('1280 website form in a frame', o, frame, 'Nadia Okoro')
        const start = o.sent.filter((s) => s.path === '/api/public/assistant/start').pop()
        check('1280 website form in a frame: the call is recorded as placed on the website form', start?.body.placedOn === 'widget' && (await callsOf()).pop()?.placed_on === 'widget', start?.body.placedOn)
        await o.ctx.close()
      }

      // ---- D. a refused microphone: the call-back form sends a token too ----
      {
        const o = await open(390, `${app}/quote/${slug}`, { mic: 'refused' })
        await toTalk(o.p)
        await mark(o.p)
        await fillDetails(o.p, 'Lena Fischer')
        await o.p.locator('[data-testid=start-call]').click()
        check('390 microphone refused: the call-back form is offered, and no call was asked of the server', (await stage(o.p, 'unavailable')) && /microphone/i.test(await o.p.locator('[data-testid=assistant-message]').innerText()) && o.sent.every((s) => s.path !== '/api/public/assistant/start'))
        check("390 microphone refused: the check's element is still the same one beside the call-back form", await same(o.p))
        await o.p.locator('[data-testid=send-call-back]').click()
        const back = await o.posted('/api/public/assistant/call-back')
        check('390 microphone refused: the call-back is sent WITH a token (it used to go with none), and is taken', back?.status === 200 && hasToken(back.body) && (await stage(o.p, 'sent', 15_000)), { status: back?.status, token: typeof back?.body.turnstileToken })
        await o.ctx.close()
      }

      // ---- E. a visit and "Already have a quote?": the request form's own check ----
      {
        const o = await open(1280, `${app}/quote/${slug}`)
        await o.p.locator('[data-testid=start-choice][data-choice=visit]').click({ timeout: 40_000 })
        await o.p.locator('#visit-note').fill('The side gate sticks.')
        await o.p.locator('[data-testid=visit-next]').click()
        await o.p.locator('#visit-name').fill('Vera Lindqvist')
        await o.p.locator('#visit-email').fill('vera.lindqvist@example.com')
        await o.p.locator('#visit-phone').fill('(555) 201-9090')
        await o.p.locator('#visit-address').fill('48 Birch Lane, Springfield')
        await o.p.locator('[data-testid=visit-next]').click()
        await o.p.locator('[data-testid=visit-flow][data-stage=time] input[type=radio]').first().waitFor({ timeout: 30_000 }).catch(() => undefined)
        await o.p.locator('[data-testid=visit-flow][data-stage=time] input[type=radio]').first().check({ force: true })
        await o.p.locator('[data-testid=visit-book]').click()
        const visit = await o.posted('/api/public/visits')
        check('1280 visit: booked three screens after the start screen, and the booking carries a token', visit?.status === 200 && hasToken(visit.body) && (await o.p.locator('[data-testid=visit-done]').waitFor({ timeout: 30_000 }).then(() => true).catch(() => false)), { status: visit?.status, token: typeof visit?.body.turnstileToken })
        await o.ctx.close()

        const a = await open(1280, `${app}/quote/${slug}`)
        await a.p.locator('[data-testid=ask-link]').click({ timeout: 40_000 })
        await a.p.locator('#ask-email').fill('dana.reyes@example.com')
        await a.p.locator('[data-testid=ask-send]').click()
        const ask = await a.posted('/api/public/ask-quote')
        check('1280 "Already have a quote?": the request carries a token, and the one answer is given', ask?.status === 200 && hasToken(ask.body) && (await a.p.locator('[data-testid=ask-answer]').innerText({ timeout: 20_000 }).catch(() => '')) === ASK_ANSWER, { status: ask?.status, token: typeof ask?.body.turnstileToken })
        await a.ctx.close()
      }

      // ---- F. Cloudflare blocked in the browser: one more try, then a plain line; never "not a person" ----
      {
        const o = await open(390, `${app}/quote/${slug}`, { blockCloudflare: true })
        await toTalk(o.p)
        await fillDetails(o.p, 'Tomas Reed')
        const before = (await callsOf()).length
        // let the run made ahead fail first, so the press is the second try and no more
        for (let i = 0; i < 80 && o.cloudflare.length < 1; i++) await sleep(100)
        await sleep(600)
        await o.p.locator('[data-testid=start-call]').click()
        const start = await o.posted('/api/public/assistant/start')
        check('390 Cloudflare blocked: its script was asked for twice (one silent second try), and no more', o.cloudflare.filter((c) => c.url.includes('/turnstile/v0/api.js')).length === 2, o.cloudflare.map((c) => c.url))
        check('390 Cloudflare blocked: the call is asked for with no token and the page says why; the server refuses it as "could not run"', start?.status === 403 && !hasToken(start.body) && start.body.checkNote === 'no-script', { status: start?.status, note: start?.body.checkNote })
        const unavailable = await stage(o.p, 'unavailable')
        const told = await o.p.locator('[data-testid=assistant-message]').innerText().catch(() => '')
        check('390 Cloudflare blocked: the visitor reads a plain line and the call-back form, and is NOT told they could not be confirmed as a person', unavailable && told === CHECK_NOT_RUN_MESSAGE && !/person/i.test(told) && (await o.p.locator('[data-testid=call-back-form]').count()) === 1, told)
        check('390 Cloudflare blocked: no call was opened', (await callsOf()).length === before)
        const lines = refusalLines()
        check('390 Cloudflare blocked: the log says so in fixed words (no token; the page said: no-script), and no line about a refusal holds an address', lines !== null && lines.some((line) => line.includes('no token (placed on: quote_link; the page said: no-script)')) && lines.every((line) => !/\d{1,3}(\.\d{1,3}){3}|::1|@/.test(line)), lines?.slice(-2) ?? 'no WEB_LOG: run this through the checks')
        await o.p.screenshot({ path: path.join(outDir, 'check-could-not-run-390.png') })
        await o.p.locator('[data-testid=send-call-back]').click()
        const back = await o.posted('/api/public/assistant/call-back')
        check('390 Cloudflare blocked: the call-back still goes (a form goes ahead without a token, AD-060)', back?.status === 200 && (await stage(o.p, 'sent', 15_000)), { status: back?.status })
        await o.ctx.close()
      }
      check('no page raised a script error', pageErrors.length === 0, pageErrors.slice(0, 3))
    } finally {
      await browser.close()
    }
  }
} catch (error) {
  check('the script ran to its end', false, error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 400) : String(error))
}
done()
