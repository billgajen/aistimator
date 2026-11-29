/**
 * T-220: which model key the worker asks with.
 *
 * Production: the deployment's own key, always. Anywhere else (a developer's machine, the
 * checks): the tests' own key, GEMINI_API_KEY_TEST, when it is set. It belongs to a separate
 * project with its own spending limit, so an hour of real-model checks can never use up what
 * production's customers need (on 29 Nov 2026 the engine refused every call for a while with "your
 * project has exceeded its monthly spending cap"). With no test key set, a local worker falls back
 * to the main key, and the full check level refuses to run (scripts/checks/run.mjs).
 */
export interface ModelKeyEnv {
  GEMINI_API_KEY?: string
  GEMINI_API_KEY_TEST?: string
  ENVIRONMENT?: string
}

export function geminiKey(env: ModelKeyEnv): { key: string | undefined; which: 'test' | 'main' | 'none' } {
  const test = env.ENVIRONMENT === 'production' ? undefined : env.GEMINI_API_KEY_TEST?.trim()
  if (test) return { key: test, which: 'test' }
  return env.GEMINI_API_KEY ? { key: env.GEMINI_API_KEY, which: 'main' } : { key: undefined, which: 'none' }
}
