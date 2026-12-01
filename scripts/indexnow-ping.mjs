#!/usr/bin/env node
/**
 * T-223 (D7): tell IndexNow (Bing and the other search engines that take part)
 * which addresses of the site to read again. Run after a production deploy
 * that went through; scripts/deploy-web.sh does that.
 *
 *   node scripts/indexnow-ping.mjs            send the sitemap's addresses
 *   node scripts/indexnow-ping.mjs --dry-run  say what would be sent, send nothing
 *
 * What it does, in order:
 *   1. reads the key from INDEXNOW_KEY (the environment, or a line in
 *      apps/web/.env.local). No key: it sends nothing and says so.
 *   2. reads the live site's /sitemap.xml: the addresses come from the site's
 *      one list of pages, never from a list typed here.
 *   3. checks that the live site serves the same key at /indexnow-key.txt. If
 *      it does not, a ping would be refused, so nothing is sent.
 *   4. sends one request to api.indexnow.org with the addresses.
 *
 * The site's name comes from packages/shared/src/domains.json, the one file
 * the deploy scripts read. The key is never printed.
 *
 * IndexNow's rules relied on (indexnow.org/documentation, read 1 Dec 2026): a
 * key of 8 to 128 characters (a-z, A-Z, 0-9, "-"); a UTF-8 key file that holds
 * the key, whose address is given as `keyLocation`; up to 10,000 addresses in a
 * request, all on the one host; 200 or 202 means received.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow'
export const INDEXNOW_KEY_PATH = '/indexnow-key.txt'
export const INDEXNOW_KEY_RULE = /^[A-Za-z0-9-]{8,128}$/
export const INDEXNOW_MAX_URLS = 10000

/** The key: from the environment, else from a line of the env file. Null when there is none or it breaks the rules. */
export function keyFrom(env, envFileText = '') {
  const line = envFileText.split('\n').find((text) => /^\s*INDEXNOW_KEY\s*=/.test(text))
  const fromFile = line ? line.replace(/^\s*INDEXNOW_KEY\s*=\s*/, '').trim().replace(/^["']|["']$/g, '') : ''
  const key = (env.INDEXNOW_KEY ?? '').trim() || fromFile
  return INDEXNOW_KEY_RULE.test(key) ? key : null
}

/** The addresses a sitemap lists that are on this host (IndexNow refuses a request that mixes hosts) */
export function locsOf(xml, host) {
  const all = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((match) => match[1].replace(/&amp;/g, '&'))
  return [...new Set(all)].filter((url) => {
    try {
      return new URL(url).host === host
    } catch {
      return false
    }
  })
}

/** The request IndexNow asks for */
export function pingBody({ origin, key, urls }) {
  return { host: new URL(origin).host, key, keyLocation: `${origin}${INDEXNOW_KEY_PATH}`, urlList: urls.slice(0, INDEXNOW_MAX_URLS) }
}

const STATUS = {
  200: 'received',
  202: 'received; the key is still being checked',
  400: 'refused: the request was not in the right form',
  403: 'refused: the key was not found on the site, or is not the one in the key file',
  422: 'refused: an address is not on this host, or the key does not match',
  429: 'refused: too many requests',
}

/**
 * The whole run. Everything it needs from outside is given in, so a unit test
 * runs it with no network. Returns what happened; `ok` false means a ping was
 * due and did not go through.
 */
export async function run({ env, envFileText = '', origin, fetch: get, log, dryRun = false }) {
  const key = keyFrom(env, envFileText)
  if (!key) {
    log('IndexNow: no INDEXNOW_KEY is set (or it is not 8 to 128 letters, digits and dashes). Nothing sent.')
    return { ok: true, sent: false, reason: 'no_key' }
  }
  const host = new URL(origin).host

  let urls = []
  try {
    const sitemap = await get(`${origin}/sitemap.xml`)
    if (!sitemap.ok) throw new Error(`status ${sitemap.status}`)
    urls = locsOf(await sitemap.text(), host)
  } catch (error) {
    log(`IndexNow: could not read ${origin}/sitemap.xml (${error instanceof Error ? error.message : 'unknown error'}). Nothing sent.`)
    return { ok: false, sent: false, reason: 'no_sitemap' }
  }
  if (urls.length === 0) {
    log(`IndexNow: ${origin}/sitemap.xml lists no address on ${host}. Nothing sent.`)
    return { ok: false, sent: false, reason: 'no_urls' }
  }

  try {
    const file = await get(`${origin}${INDEXNOW_KEY_PATH}`)
    const served = file.ok ? (await file.text()).trim() : ''
    if (served !== key) {
      log(`IndexNow: the site does not serve this key at ${INDEXNOW_KEY_PATH} (set INDEXNOW_KEY for the web app in Vercel, with the same value, and deploy). Nothing sent.`)
      return { ok: false, sent: false, reason: 'key_not_served' }
    }
  } catch (error) {
    log(`IndexNow: could not read ${origin}${INDEXNOW_KEY_PATH} (${error instanceof Error ? error.message : 'unknown error'}). Nothing sent.`)
    return { ok: false, sent: false, reason: 'key_not_served' }
  }

  const body = pingBody({ origin, key, urls })
  if (dryRun) {
    log(`IndexNow (dry run): would send ${body.urlList.length} addresses of ${host}:`)
    for (const url of body.urlList) log(`  ${url}`)
    return { ok: true, sent: false, reason: 'dry_run', urls: body.urlList }
  }

  try {
    const answer = await get(INDEXNOW_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) })
    const words = STATUS[answer.status] ?? `answered ${answer.status}`
    const received = answer.status === 200 || answer.status === 202
    log(`IndexNow: ${body.urlList.length} addresses of ${host} sent: ${words}.`)
    return { ok: received, sent: received, reason: received ? 'sent' : `status_${answer.status}`, urls: body.urlList }
  } catch (error) {
    log(`IndexNow: the request did not go through (${error instanceof Error ? error.message : 'unknown error'}).`)
    return { ok: false, sent: false, reason: 'network' }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const domains = JSON.parse(readFileSync(join(root, 'packages', 'shared', 'src', 'domains.json'), 'utf8'))
  const envFile = join(root, 'apps', 'web', '.env.local')
  const result = await run({
    env: process.env,
    envFileText: existsSync(envFile) ? readFileSync(envFile, 'utf8') : '',
    origin: `https://${domains.main}`,
    fetch: (url, init) => fetch(url, init),
    log: (line) => console.log(line),
    dryRun: process.argv.includes('--dry-run'),
  })
  process.exit(result.ok ? 0 : 1)
}
