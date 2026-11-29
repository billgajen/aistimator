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
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const TEST_KEY_NAME = 'GEMINI_API_KEY_TEST'

function fromFile(file) {
  if (!existsSync(file)) return null
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*GEMINI_API_KEY_TEST\s*=\s*(.*)$/.exec(line)
    if (m) return m[1].trim().replace(/^["']|["']$/g, '') || null
  }
  return null
}

/** The tests' own key for each local server; null where it is not set */
export function testModelKeys(root, env = process.env) {
  const given = (env[TEST_KEY_NAME] ?? '').trim() || null
  return { web: given ?? fromFile(path.join(root, 'apps/web/.env.local')), worker: fromFile(path.join(root, 'apps/worker/.dev.vars')) ?? null }
}
