// T-221 check, against a web app that has NO Upstash and whose limits are NOT switched off (the
// `t221db` set): what costs money is rate limited from our own database, and everything else still
// goes ahead. Before T-221 a web app with no Upstash limited nothing at all.
//
// No model is asked and nothing is made: every request names a business that does not exist, so
// each is counted (the count comes before anything is read) and then turned away.
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t221db --sets t221db
import { h, finish } from './t201/harness.mts'
import { http, shortId } from './lib.mjs'
import { RATE_LIMITS } from '../../apps/web/src/lib/rate-limit-config'

const { app, cfg, check, section } = h
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
const rest = `${cfg.supabaseUrl}/rest/v1`
const counters = async () => ((await http('GET', `${rest}/abuse_counters?select=key,count,expires_at`, { headers: admin })).json ?? []) as Array<{ key: string; count: number; expires_at: string }>

try {
  section('With no Upstash: what costs money is counted in the database')
  const key = `tkey_none${shortId()}`
  const before = (await counters()).length
  // the route is compiled by its first request; then a burst well past a minute's worth from one address
  await http('POST', `${app}/api/public/widget/chat`, { body: { tenantKey: key, message: 'Hello', conversationHistory: [] }, timeoutMs: 120_000 })
  const perMinute = RATE_LIMITS.chat[0].perIp
  const burst = [] as number[]
  for (let i = 0; i < perMinute * 2 + 6; i++) burst.push((await http('POST', `${app}/api/public/widget/chat`, { body: { tenantKey: key, message: 'Hello', conversationHistory: [] }, timeoutMs: 60_000 })).status)
  const refused = burst.filter((status) => status === 429).length
  check(`a burst of ${burst.length} chat turns from one address (the limit is ${perMinute} a minute): some go through to be answered, and the rest are refused`, refused >= 6 && burst.some((status) => status === 400), { refused, of: burst.length })
  check('…a refusal comes before anything is read, with when to try again', burst.at(-1) === 429)
  const after = await counters()
  check('the counts are rows of our own database, each with an expiry', after.length > before && after.every((row) => Date.parse(row.expires_at) > 0))
  check('…under a hashed name: no address and no business is written there', after.every((row) => /^[0-9a-f]{40}$/.test(row.key)) && !JSON.stringify(after).includes('127.0.0.1') && !JSON.stringify(after).includes(key), after.slice(0, 2))
  const signedOut = await http('GET', `${rest}/abuse_counters?select=key`, { headers: { apikey: cfg.anonKey as string, Authorization: `Bearer ${cfg.anonKey as string}` } })
  check('nobody but the server reads them', signedOut.status >= 400 || (Array.isArray(signedOut.json) && signedOut.json.length === 0), signedOut.status)

  section('…and what does not cost money still goes ahead')
  const views = [] as number[]
  for (let i = 0; i < RATE_LIMITS.widget_config[0].perIp + 15; i++) views.push((await http('GET', `${app}/api/public/widget/config?tenantKey=${key}`, { timeoutMs: 60_000 })).status)
  check(`${views.length} reads of a form's settings from one address (past its limit of ${RATE_LIMITS.widget_config[0].perIp} a minute): none is refused, as before`, views.every((status) => status !== 429), [...new Set(views)])
} catch (error) {
  check('the script ran to its end', false, error instanceof Error ? error.message : String(error))
}
process.exit(finish())
