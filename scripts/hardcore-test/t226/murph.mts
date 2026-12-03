// T-226, the "murph" section of verify-t226 (Part E, and Part C's sentence about where the business works).
// Against the local database and the built web app. No model is asked and no call is made.
//
// How: what Murph is told is read the way a real call's start reads it: the product's own
// `loadVoiceBusiness` reads the business from the local database, and the product's own
// `buildInstruction` (Gemini Live) and `buildVoiceInstruction` (OpenAI's voice model) write her
// instructions, with the call set up as the start route sets it (apps/web/src/app/api/public/assistant/
// start/route.ts). They run in this process: the built web app opens no call without a model key and the
// assistant open (ASSISTANT_OPEN), neither of which the checks' web app has.
//
// What it proves
//   E1  the emergency line names the business's country's number: 999 for a UK business, 911 in the US
//       and Canada, 112 in the Netherlands; both engines; she ends the call (Gemini) after it
//   C4  the area: with no area set she names no country and promises nothing; with a distance, how far;
//       with a list, the list
//   E2  "Let customers call Murph from their estimate" is off for a business that never switched it on;
//       its estimate page keeps "Ask a question" and shows no call; switched on, the call is offered
//       (only where the assistant is open on this web app: otherwise listed as not proved here)
import type { Harness } from '../t201/harness.mts'
import { createRequire } from 'node:module'
import path from 'node:path'
import { ROOT, http } from '../lib.mjs'
import { get, words } from '../t224/kit.mts'
import { accepted, ask, countryBusiness, said, type CountryBiz } from './area-kit.mts'

type Instructions = typeof import('../../../apps/web/src/lib/assistant/instructions.ts')
type Business = typeof import('../../../apps/web/src/lib/assistant/business.ts')
type Voice = NonNullable<Awaited<ReturnType<Business['loadVoiceBusiness']>>>
type Db = Parameters<Business['loadVoiceBusiness']>[0]

export async function run(h: Harness): Promise<void> {
  const { check, section, app, cfg } = h
  const instructions = (await import('../../../apps/web/src/lib/assistant/instructions.ts')) as Instructions
  const business = (await import('../../../apps/web/src/lib/assistant/business.ts')) as Business
  // the web app's own database client, as the service role (the start route uses the admin client)
  const supabase = createRequire(path.join(ROOT, 'apps/web/package.json'))('@supabase/supabase-js') as { createClient: (url: string, key: string, options: unknown) => unknown }
  const db = supabase.createClient(cfg.supabaseUrl, cfg.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }) as Db

  /** Her instructions on a customer's call, set up as the start route sets it */
  const told = async (biz: CountryBiz) => {
    const voice = (await business.loadVoiceBusiness(db, biz.tenantId)) as Voice | null
    if (!voice) return { voice, gemini: '', openai: '' }
    const setup = { hasEmail: true, hasPhone: false, basedIn: voice.basedIn, generalAdvice: true, typical: [], noTypical: [], prices: 'full' as const, canBook: false, questions: true, real: true }
    return { voice, gemini: instructions.buildInstruction(voice, setup), openai: instructions.buildVoiceInstruction(voice, setup) }
  }
  /** The part of her instructions under a heading, up to the next blank line */
  const part = (text: string, heading: string) => {
    const at = text.indexOf(`\n${heading}\n`)
    if (at < 0) return ''
    const rest = text.slice(at + heading.length + 2)
    const end = rest.indexOf('\n\n')
    return end < 0 ? rest : rest.slice(0, end)
  }
  /** What she is told before "HOW YOU TALK" (the emergency rule comes first) */
  const opening = (text: string) => text.slice(0, Math.max(0, text.indexOf('HOW YOU TALK')))
  /** Her emergency rule itself (the business's name, with its random letters and figures, is left out) */
  const rule = (text: string) => opening(text).split('\n').find((line) => line.includes('say only "Please hang up now')) ?? ''

  const [gb, us, nl, ca] = await Promise.all([
    countryBusiness('t226mgb', 'GB', 'GBP'),
    countryBusiness('t226mus', 'US', 'USD'),
    countryBusiness('t226mnl', 'NL', 'EUR'),
    countryBusiness('t226mca', 'CA', 'CAD'),
  ])

  // =========================================================================
  section('E1. An emergency: hang up and call the number of the business\'s country')
  // =========================================================================
  {
    for (const [biz, where, number, others] of [
      [gb, 'a UK business', '999', ['911', '112']],
      [us, 'a US business', '911', ['999', '112']],
      [ca, 'a Canadian business', '911', ['999', '112']],
      [nl, 'a Dutch business', '112', ['999', '911']],
    ] as const) {
      const { voice, gemini, openai } = await told(biz)
      const line = `say only "Please hang up now and call ${number}."`
      const first = rule(gemini)
      check(`${where}: Murph is told first, in one short line, to say "Please hang up now and call ${number}." and then end the call`, !!voice && first.includes(line) && first.includes('then call end_call with reason "emergency"') && !others.some((n) => first.includes(n)), voice ? opening(gemini).slice(0, 600) : 'no business read')
      check(`…and on the OpenAI engine she is told the same line, ${number}`, rule(openai).includes(line) && !others.some((n) => rule(openai).includes(n)), opening(openai).slice(0, 600))
      check(`…the danger is named: gas, fire or smoke, someone hurt, water near wiring or sockets, "right now" (not past damage)`, ['gas', 'fire or smoke', 'someone hurt', 'water near wiring or sockets', 'Right now'].every((w) => first.includes(w)), first.slice(0, 600))
    }
    const nlVoice = (await told(nl)).voice
    check('the call page is handed 112 as the Dutch business\'s emergency number (what ends the call on her line)', nlVoice?.emergencyNumber === '112', { number: nlVoice?.emergencyNumber, ambulance: nlVoice?.emergencyAmbulance })
  }

  // =========================================================================
  section('C4. Where the business works, as Murph is told it')
  // =========================================================================
  {
    const none = await told(gb)
    const area = part(none.gemini, 'WHERE WE WORK')
    check('a UK business with no area set: Murph says "The team will confirm whether we cover the place."', area.includes('- Where we work: "The team will confirm whether we cover the place."'), area)
    check('…is told never to say that a place is or is not covered', area.includes("Never say that we do cover a place, and never say that we don't."), area)
    check('…and names no country (nothing about "a job outside the United Kingdom")', !/outside|United Kingdom|\bUK\b|Britain|England/.test(area), area)
    const nlArea = part((await told(nl)).gemini, 'WHERE WE WORK')
    check('a Dutch business with no area set: the same sentence, and no country named', nlArea.includes('The team will confirm whether we cover the place.') && !/outside|Netherlands|Holland/.test(nlArea), nlArea)

    // a town written for the business, and 25 miles from its base (saved through Settings' own route)
    await h.patch('tenants', `id=eq.${gb.tenantId}`, { based_in: 'Maidstone' })
    const saved = await http('PUT', `${app}/api/tenant/service-area`, { headers: gb.cookie, body: { mode: 'none', values: [], distance: { base: 'ME16 9AH', radius: 25 } } })
    const far = part((await told(gb)).gemini, 'WHERE WE WORK')
    check('a UK business based in Maidstone that works 25 miles from its base: "We work within about 25 miles of Maidstone. The team will confirm anything further out."', saved.status === 200 && far.includes('- Where we work: "We work within about 25 miles of Maidstone. The team will confirm anything further out."') && !/outside the United Kingdom/.test(far), { saved: saved.status, far })
    const kmSaved = await http('PUT', `${app}/api/tenant/service-area`, { headers: nl.cookie, body: { mode: 'none', values: [], distance: { base: '1012 AB', radius: 40 } } })
    const km = part((await told(nl)).gemini, 'WHERE WE WORK')
    check('a Dutch business 40 from its base, with no town given: "We work within about 40 kilometres of our base."', kmSaved.status === 200 && km.includes('We work within about 40 kilometres of our base. The team will confirm anything further out.'), { saved: kmSaved.status, km })
    const listed = await http('PUT', `${app}/api/tenant/service-area`, { headers: us.cookie, body: { mode: 'postcode_allowlist', values: ['112', '631'], distance: null } })
    const list = part((await told(us)).gemini, 'WHERE WE WORK')
    check('a US business with the ZIP code list "112, 631": Murph is told those areas and nothing else', listed.status === 200 && list.includes('We cover only these areas') && list.includes('112, 631'), { saved: listed.status, list })
  }

  // =========================================================================
  section('E2. "Let customers call Murph from their estimate": off unless the business switches it on')
  // =========================================================================
  {
    // Murph switched on for the business, as the portal's last setup step leaves her; estimate calls never touched
    const made = await h.sb.insert('assistant_settings', { tenant_id: ca.tenantId, enabled: true })
    check('a business with Murph switched on that never switched on estimate calls: they are off (the database\'s default)', made.enabled === true && made.estimate_calls === false, made)
    const sent = await ask(ca, 'K1A 0B1')
    const quote = await http('GET', `${app}/api/public/quotes/${sent.id}?token=${encodeURIComponent(sent.token)}`)
    const view = (quote.json ?? {}) as Record<string, unknown>
    check('…its customer\'s estimate is answered with no call option (no "assistant")', accepted(sent) && quote.status === 200 && !('assistant' in view), { sent: said(sent), status: quote.status, keys: Object.keys(view) })
    const page = await get(`/q/${sent.id}?token=${encodeURIComponent(sent.token)}`)
    check('…and its estimate page keeps "Ask a question" and shows no call with Murph', page.status === 200 && words(page.body).includes('Ask a question') && !page.body.includes('data-testid="assistant-block"'), { status: page.status, text: words(page.body).slice(0, 300) })

    // Switched on: only provable where the assistant is open for the business on this web app
    const portal = await http('GET', `${app}/api/assistant`, { headers: ca.cookie })
    if (portal.status === 404) {
      console.log('   (Murph is not open on this web app (ASSISTANT_OPEN unset): "switched on, the call is offered" is not proved here)')
    } else {
      const on = await http('PUT', `${app}/api/assistant`, { headers: ca.cookie, body: { estimateCalls: true } })
      const switches = ((on.json ?? {}) as { switches?: { estimateCalls?: boolean } }).switches
      check('switching on "Let customers call Murph from their estimate" is saved', on.status === 200 && switches?.estimateCalls === true, { status: on.status, switches })
      const again = (await http('GET', `${app}/api/public/quotes/${sent.id}?token=${encodeURIComponent(sent.token)}`)).json as Record<string, unknown> | null
      check('…and the same estimate now offers a call with Murph', !!again && typeof again.assistant === 'object' && again.assistant !== null, again && Object.keys(again))
    }
  }
}
