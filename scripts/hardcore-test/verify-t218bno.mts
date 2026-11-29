// T-218b check, the other half: Cloudflare's own "no". The web app is started with Cloudflare's
// published TEST keys that ALWAYS FAIL (its documentation's pair: they protect nothing), and there
// is no stand-in for Cloudflare: the browser really runs its challenge and is refused by it, and
// the server really asks Cloudflare about a token and is told no. IT NEEDS THE INTERNET.
// verify-t218b is the half where Cloudflare says yes; t218b-kit.mts is what the two share.
//
// What it proves
//   A  the server, asked directly: a token Cloudflare refuses = 403 as its own no, with the
//      human-check words, no call opened, and the log says "Cloudflare said no"
//   B  in a browser: Cloudflare fails the visitor's challenge (its code 600010). That is NOT tried
//      a second time; the call is refused; and this is the one case where the visitor reads "We
//      could not confirm you are a person". The call-back form is still offered.
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t218bno --sets t218bno
import { h } from './t201/harness.mts'
import { http, shortId } from './lib.mjs'
import { CLOUDFLARE, callsOf, done, openBusiness, openPage, refusalLines, sleep } from './t218b-kit.mts'
import { HUMAN_CHECK_MESSAGE } from '../../apps/web/src/lib/assistant/human-check'

const { app, check, section } = h
const { key, slug } = await openBusiness()

try {
  section('Cloudflare')
  const reach = await fetch(`https://${CLOUDFLARE}/turnstile/v0/api.js`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.status).catch((e: Error) => e.name)
  check('Cloudflare can be reached from this machine (THIS CHECK NEEDS THE INTERNET: every check below fails without it)', reach === 200, reach)

  section("A. The server, asked directly: Cloudflare's own no")
  {
    const before = (await callsOf()).length
    const answer = await http('POST', `${app}/api/public/assistant/start`, { body: { tenantKey: key, placedOn: 'widget', contact: { name: 'Dana Reyes', email: 'dana.reyes@example.com', phone: '(555) 201-3434' }, deviceId: `device-t218b-${shortId()}-000001`, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' }, timeoutMs: 30_000 })
    const json = answer.json as { error?: { code?: string; message?: string }; callBack?: boolean } | null
    check("a token Cloudflare refuses: 403 as Cloudflare's own no, with the human-check words", answer.status === 403 && json?.error?.code === 'HUMAN_CHECK' && json.error.message === HUMAN_CHECK_MESSAGE, { status: answer.status, json })
    check('…and no call was opened', (await callsOf()).length === before)
    await sleep(500)
    const lines = refusalLines()
    check('the log says it in fixed words: Cloudflare said no', lines !== null && lines.some((line) => line.includes('[Assistant] the human check refused a call: Cloudflare said no (placed on: widget)')), lines?.slice(-2) ?? 'no WEB_LOG: run this through the checks')
  }

  section('B. In a browser: Cloudflare fails the challenge')
  {
    const { browserDeps } = await import('./browser.mjs')
    const browser = await browserDeps().chromium.launch()
    const pageErrors: string[] = []
    try {
      const o = await openPage(browser, pageErrors, 390, `${app}/quote/${slug}`)
      await o.p.locator('[data-testid=start-choice][data-choice=talk]').click({ timeout: 40_000 })
      await o.p.locator('[data-testid=assistant][data-stage=details]').waitFor({ timeout: 30_000 })
      await o.p.locator('#call-name').fill('Tomas Reed')
      await o.p.locator('#call-email').fill('tomas.reed@example.com')
      await o.p.locator('#call-phone').fill('(555) 201-3434')
      // let the run made as the form opened be refused first
      for (let i = 0; i < 100 && o.cloudflare.length < 2; i++) await sleep(100)
      await sleep(4000)
      const asked = o.cloudflare.filter((c) => c.url.includes('/turnstile/v0/api.js')).length
      const before = (await callsOf()).length
      await o.p.locator('[data-testid=start-call]').click()
      const start = await o.posted('/api/public/assistant/start')
      check("Cloudflare's script loaded once, and its refusal is not tried a second time", asked === 1 && o.cloudflare.filter((c) => c.url.includes('/turnstile/v0/api.js')).length === 1, o.cloudflare.length)
      check('the call is asked for with no token, the page saying Cloudflare failed the challenge; the server refuses it (403)', start?.status === 403 && typeof start.body.turnstileToken !== 'string' && start.body.checkNote === 'challenge-failed', { status: start?.status, note: start?.body.checkNote })
      const unavailable = await o.p.locator('[data-testid=assistant][data-stage=unavailable]').waitFor({ timeout: 30_000 }).then(() => true).catch(() => false)
      const told = await o.p.locator('[data-testid=assistant-message]').innerText().catch(() => '')
      check('THE ONE CASE: the visitor reads "We could not confirm you are a person", and the call-back form is offered', unavailable && told === HUMAN_CHECK_MESSAGE && (await o.p.locator('[data-testid=call-back-form]').count()) === 1, told)
      check('no call was opened', (await callsOf()).length === before)
      const lines = refusalLines()
      check('the log: no token; the page said: challenge-failed', lines !== null && lines.some((line) => line.includes('no token (placed on: quote_link; the page said: challenge-failed)')), lines?.slice(-2) ?? 'no WEB_LOG: run this through the checks')
      await o.ctx.close()
      check('no page raised a script error', pageErrors.length === 0, pageErrors.slice(0, 3))
    } finally {
      await browser.close()
    }
  }
} catch (error) {
  check('the script ran to its end', false, error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 400) : String(error))
}
done()
