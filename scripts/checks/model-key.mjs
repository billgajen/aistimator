// T-220: the tests' own model key.
//
// Every check that asks a real model asks with GEMINI_API_KEY_TEST: a key from a Google project of
// its own, with its own spending limit. It is never production's key. On 29 Nov 2026 the voice
// engine refused every call for a while with "your project has exceeded its monthly spending cap",
// after an evening of full check runs on the key this machine shares: a customer's call must never
// depend on how many checks were run that day.
//
// The key is read from where each local server reads its own settings:
//   apps/web/.env.local     for the web app, and for a script that asks the model itself
//   apps/worker/.dev.vars   for the worker (which prefers it by itself outside production)
// An environment variable of the same name wins over both. The value is never printed.
//
// T-224 (E3): `requireTestModelKey` is the ONE check every script run by hand calls before it asks a
// real model, directly or through the local servers: with no tests' own key it stops at once, with
// one plain sentence. Nothing here ever reads GEMINI_API_KEY or ANTHROPIC_API_KEY, so a script that
// takes its keys from here cannot fall back to them. Where a script asks Anthropic's models too, it
// asks for ANTHROPIC_API_KEY_TEST the same way. A unit test (apps/web/src/__tests__/test-cost-t224.test.ts)
// walks scripts/hardcore-test and scripts/load-test and fails when a by-hand script that asks a
// real model does not call it, or names a main key.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const TEST_KEY_NAME = 'GEMINI_API_KEY_TEST'
export const ANTHROPIC_TEST_KEY_NAME = 'ANTHROPIC_API_KEY_TEST'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const WEB_SETTINGS = 'apps/web/.env.local'
const WORKER_SETTINGS = 'apps/worker/.dev.vars'

/**
 * @param {string} file
 * @param {string} [name]
 * @returns {string | null}
 */
function fromFile(file, name = TEST_KEY_NAME) {
  if (!existsSync(file)) return null
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const at = line.indexOf('=')
    if (at === -1 || line.slice(0, at).trim() !== name) continue
    return line.slice(at + 1).trim().replace(/^["']|["']$/g, '') || null
  }
  return null
}

/**
 * The tests' own key for each local server; null where it is not set
 * @param {string} root
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ web: string | null, worker: string | null }}
 */
export function testModelKeys(root, env = process.env) {
  const given = (env[TEST_KEY_NAME] ?? '').trim() || null
  return { web: given ?? fromFile(path.join(root, WEB_SETTINGS)), worker: fromFile(path.join(root, WORKER_SETTINGS)) ?? null }
}

/**
 * Why a script run by hand may not ask a real model as things are, in one sentence; null when it may.
 * Pure: the keys are passed in (only whether each is set is used; no value is ever in the sentence).
 * @param {{ web: string | null, worker: string | null, anthropic: string | null }} keys  the tests' own keys found
 * @param {{ anthropic?: boolean, servers?: boolean }} [needs]
 * @returns {string | null}
 */
export function testKeyRefusal(keys, needs = {}) {
  const STOPPED = 'Stopped before anything was asked: this script asks a real model and only ever uses the tests\' own key'
  if (needs.servers) {
    // the local worker takes the key from its own settings file, the web app from its own
    const missing = [!keys.web && WEB_SETTINGS, !keys.worker && WORKER_SETTINGS].filter(Boolean)
    if (missing.length) return `${STOPPED}, and ${TEST_KEY_NAME} is not set in ${missing.join(' or in ')} (the local servers it drives read it there).`
  } else if (!keys.web && !keys.worker) {
    return `${STOPPED}, and ${TEST_KEY_NAME} is not set (in the environment, ${WEB_SETTINGS} or ${WORKER_SETTINGS}).`
  }
  if (needs.anthropic && !keys.anthropic) {
    return `Stopped before anything was asked: this script also asks Anthropic's models and only ever uses the tests' own key for them, and ${ANTHROPIC_TEST_KEY_NAME} is not set (create a key in an Anthropic workspace of its own, with its own spending limit, and set it in the environment or in ${WORKER_SETTINGS}).`
  }
  return null
}

/**
 * The check a script run by hand makes FIRST when it asks a real model, itself or through the local
 * servers. Without the tests' own key it prints one sentence and stops (exit code 2); it never
 * falls back to another key.
 *
 *   const testKeys = requireTestModelKey()                     a script that asks the model itself
 *   const testKeys = requireTestModelKey({ servers: true })    one that drives the local web app and worker
 *   const testKeys = requireTestModelKey({ anthropic: true })  one that also asks Anthropic's models
 *
 * `servers: true` asks for the key in BOTH local settings files. A local worker then asks with it by
 * itself (apps/worker/src/ai/model-key.ts prefers it outside production). A web app started by hand
 * reads GEMINI_API_KEY, so it must be STARTED with the tests' own key under that name (the script's
 * header says how); this check cannot see into a running server.
 *
 * @param {{ anthropic?: boolean, servers?: boolean, root?: string, env?: Record<string, string | undefined>, stop?: (sentence: string) => never }} [options]
 * @returns {{ gemini: string, anthropic: string | null }}  `anthropic` is null when it is not set and was not asked for
 */
export function requireTestModelKey(options = {}) {
  const { anthropic = false, servers = false, root = REPO, env = process.env } = options
  const stop =
    options.stop ??
    ((sentence) => {
      console.error(sentence)
      process.exit(2)
    })
  const found = testModelKeys(root, env)
  const anthropicKey = (env[ANTHROPIC_TEST_KEY_NAME] ?? '').trim() || fromFile(path.join(root, WORKER_SETTINGS), ANTHROPIC_TEST_KEY_NAME) || fromFile(path.join(root, WEB_SETTINGS), ANTHROPIC_TEST_KEY_NAME)
  const refusal = testKeyRefusal({ ...found, anthropic: anthropicKey }, { anthropic, servers })
  if (refusal) return stop(refusal)
  return { gemini: /** @type {string} */ (found.web ?? found.worker), anthropic: anthropicKey }
}
