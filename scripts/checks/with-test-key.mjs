#!/usr/bin/env node
// T-224 (E3): run a command with the tests' own model key under the name the web app reads.
//
// A script run by hand that drives the local servers cannot choose the key those servers ask the
// model with. The local worker prefers GEMINI_API_KEY_TEST by itself (outside production). The web
// app reads GEMINI_API_KEY, so it is STARTED through this, which hands it the tests' own key under
// that name (a variable in the environment wins over apps/web/.env.local):
//
//   node scripts/checks/with-test-key.mjs pnpm dev:web
//   DEMO_LIVE=true node scripts/checks/with-test-key.mjs pnpm dev:web      (other settings go in front, as before)
//
// With no tests' own key it stops with one sentence and starts nothing. The key is never printed.
import { spawn } from 'node:child_process'
import { TEST_KEY_NAME, requireTestModelKey } from './model-key.mjs'

const [command, ...args] = process.argv.slice(2)
if (!command) {
  console.error('Usage: node scripts/checks/with-test-key.mjs <command> [its arguments]')
  process.exit(2)
}
const testKeys = requireTestModelKey()
const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, GEMINI_API_KEY: testKeys.gemini, [TEST_KEY_NAME]: testKeys.gemini } })
child.on('error', (error) => {
  console.error(`Could not start "${command}": ${error.message}`)
  process.exit(127)
})
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
