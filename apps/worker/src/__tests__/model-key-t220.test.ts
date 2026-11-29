/**
 * T-220: which model key a worker asks with. Production: its own, always. Anywhere else: the
 * tests' own key when there is one, so a run of real-model checks never spends what production's
 * customers need.
 */
import { describe, expect, it } from 'vitest'
import { geminiKey } from '../ai/model-key'

describe('T-220 the tests’ own model key', () => {
  it('outside production the test key wins when it is set', () => {
    expect(geminiKey({ GEMINI_API_KEY: 'main', GEMINI_API_KEY_TEST: 'test' })).toEqual({ key: 'test', which: 'test' })
    expect(geminiKey({ GEMINI_API_KEY: 'main', GEMINI_API_KEY_TEST: 'test', ENVIRONMENT: 'development' })).toEqual({ key: 'test', which: 'test' })
    expect(geminiKey({ GEMINI_API_KEY_TEST: ' test ' })).toEqual({ key: 'test', which: 'test' })
  })

  it('production never uses it, even if it were set there by mistake', () => {
    expect(geminiKey({ GEMINI_API_KEY: 'main', GEMINI_API_KEY_TEST: 'test', ENVIRONMENT: 'production' })).toEqual({ key: 'main', which: 'main' })
    expect(geminiKey({ GEMINI_API_KEY_TEST: 'test', ENVIRONMENT: 'production' })).toEqual({ key: undefined, which: 'none' })
  })

  it('with no test key a local worker uses the main one (and the full checks refuse to run: scripts/checks/run.mjs)', () => {
    expect(geminiKey({ GEMINI_API_KEY: 'main' })).toEqual({ key: 'main', which: 'main' })
    expect(geminiKey({ GEMINI_API_KEY: 'main', GEMINI_API_KEY_TEST: '  ' })).toEqual({ key: 'main', which: 'main' })
    expect(geminiKey({})).toEqual({ key: undefined, which: 'none' })
  })
})
