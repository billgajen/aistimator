/**
 * T-224 (Part E): what the checks cost.
 *
 *   E1  at the full level only the scripts that are ABOUT the real model get it: a script marked `none` is on
 *       the AI stand-in on its first try, on a second try alone, and when `check:failed` runs it again;
 *   E2  verify-t198 asks a smoke set of five by default, and every question with HELP_EVAL_ALL=true or when
 *       the help files differ from the last commit;
 *   E3  every script run by hand under scripts/hardcore-test and scripts/load-test that asks a real model
 *       calls ONE helper first, which stops it without the tests' own key, and none names a main key.
 *
 * Nothing here starts a server, runs a script or asks a model: the decisions are pure functions the runner
 * and the scripts import, and the rest is read from the files as text.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SCRIPTS, SERVERS } from '../../../../scripts/checks/manifest.mjs'
import { scriptAsksModel, scriptModelEnv, serverGroups } from '../../../../scripts/checks/model-plan.mjs'
import { ANTHROPIC_TEST_KEY_NAME, TEST_KEY_NAME, requireTestModelKey, testKeyRefusal, testModelKeys } from '../../../../scripts/checks/model-key.mjs'
import { HELP_PATHS, HELP_SMOKE_SIZE, helpEvalSet, helpFilesChanged, helpModelSettings, helpPassMark } from '../../../../scripts/checks/help-eval.mjs'

const ROOT = join(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

interface Listed { id: string; server: string; model?: string; fullAsksModel?: boolean }
const scripts = SCRIPTS as Listed[]
const serverIds = Object.keys(SERVERS)

// ───────────────────────────── E1 ─────────────────────────────

describe('T-224 E1: at the full level, only the scripts that are about the real model are given it', () => {
  /** A script that asks the real model at the full level is added here knowingly: each one is paid for on every full run */
  const ABOUT_THE_MODEL = ['t148', 't153', 't169', 't171', 't172', 't173', 't183', 't197', 't198', 't222live', 't223live']
  const none = scripts.filter((s) => s.model !== 'real' && s.fullAsksModel !== true)

  it('the manifest marks every script, and the ones that get the real model are these', () => {
    for (const s of scripts) expect(['none', 'real'], s.id).toContain(s.model)
    expect(scripts.filter((s) => scriptAsksModel(s, 'full')).map((s) => s.id).sort()).toEqual([...ABOUT_THE_MODEL].sort())
    expect(none.length).toBeGreaterThan(40)
  })

  it('a `none` script is never given the real model: not at either level, not with --stand-in', () => {
    for (const s of none) {
      expect(scriptAsksModel(s, 'full'), s.id).toBe(false)
      expect(scriptAsksModel(s, 'quick'), s.id).toBe(false)
      expect(scriptAsksModel(s, 'full', true), s.id).toBe(false)
    }
    // …and at the quick level, or with the stand-in, nor is any other
    for (const s of scripts) {
      expect(scriptAsksModel(s, 'quick'), s.id).toBe(false)
      expect(scriptAsksModel(s, 'full', true), s.id).toBe(false)
    }
  })

  it('each set of servers is started for its `none` scripts on the stand-in, and once more with the model only for the others', () => {
    const groups = serverGroups(scripts, serverIds, 'full')
    // every script is in exactly one group, of its own set
    expect(groups.flatMap((g) => g.group.map((s) => s.id)).sort()).toEqual(scripts.map((s) => s.id).sort())
    for (const g of groups) {
      for (const s of g.group) {
        expect(s.server, s.id).toBe(g.serverId)
        expect(g.withModel, s.id).toBe(ABOUT_THE_MODEL.includes(s.id))
      }
    }
    // a set's stand-in group comes before its real-model group
    const standard = groups.filter((g) => g.serverId === 'standard')
    expect(standard.map((g) => g.withModel)).toEqual([false, true])
    // the quick level, and --stand-in, never start a real-model group
    expect(serverGroups(scripts, serverIds, 'quick').every((g) => !g.withModel)).toBe(true)
    expect(serverGroups(scripts, serverIds, 'full', true).every((g) => !g.withModel)).toBe(true)
  })

  it('a script on the stand-in is given no key and the quick level’s checks, whatever key exists', () => {
    expect(scriptModelEnv(false, 'full', 'the-tests-own-key')).toEqual({ CHECK_LEVEL: 'quick', GEMINI_API_KEY: '' })
    expect(scriptModelEnv(false, 'quick', null)).toEqual({ CHECK_LEVEL: 'quick', GEMINI_API_KEY: '' })
    expect(scriptModelEnv(true, 'full', 'the-tests-own-key')).toEqual({ CHECK_LEVEL: 'full', GEMINI_API_KEY: 'the-tests-own-key' })
    expect(scriptModelEnv(true, 'full', null)).toEqual({ CHECK_LEVEL: 'full', GEMINI_API_KEY: '' })
  })

  it('`pnpm check:failed` after a full run: a `none` script that failed is run again on the stand-in', () => {
    const failed = scripts.filter((s) => ['t146', 't164', 't198', 't183'].includes(s.id))
    expect(failed).toHaveLength(4)
    const again = serverGroups(failed, serverIds, 'full')
    expect(again.map((g) => [g.withModel, g.group.map((s) => s.id).sort()])).toEqual([[false, ['t146', 't164']], [true, ['t183', 't198']]])
    // the runner repeats the level of the run it reads, and builds its groups the same way
    const runner = read('scripts/checks/run.mjs')
    expect(runner).toContain('level = previous.level')
    expect(runner).toContain('standIn = standIn || previous.standIn === true')
    expect(runner).toContain('const groups = serverGroups(scripts, Object.keys(SERVERS), level, standIn)')
  })

  it('the runner: the second try, alone, is handed the same group’s answer and runs before the servers are stopped', () => {
    const runner = read('scripts/checks/run.mjs')
    // one decision, in model-plan.mjs
    expect(runner).toContain("import { scriptAsksModel as asksAtLevel, serverGroups, scriptModelEnv } from './model-plan.mjs'")
    expect(runner).toContain('const scriptAsksModel = (s, level) => asksAtLevel(s, level, standIn)')
    // what a script is given comes from its group, passed in: never read from what is running at that moment
    const runScript = runner.slice(runner.indexOf('async function runScript('), runner.indexOf('/** Run a group\'s scripts'))
    expect(runScript).toContain('async function runScript(script, level, webLog, dir, withModel)')
    expect(runScript).toContain('...scriptModelEnv(withModel, level, withModel ? testModelKeys(ROOT).web : null)')
    expect(runScript).not.toMatch(/asksModel\(\)|\breal\b/)
    // both tries of a group pass the group's own `withModel`
    const loop = runner.slice(runner.indexOf('for (const [groupIndex, { serverId, withModel, group }] of groups.entries())'))
    expect(loop.match(/runScript\(script, level, webLog, dir, withModel\)/g)).toHaveLength(2)
    expect(runner.match(/runScript\(/g)).toHaveLength(3)
    // the group's servers are started for that answer, and stopped only after the second tries
    const started = loop.indexOf('real = withModel')
    const servers = loop.indexOf('webLog = await startServers(serverId, level, dir, record)')
    const secondTry = loop.indexOf('const second = await runScript(script, level, webLog, dir, withModel)')
    const stopped = loop.indexOf("if (!(flag('keep-servers') && groupIndex === groups.length - 1)) await stopServers()")
    expect(started).toBeGreaterThan(-1)
    expect(servers).toBeGreaterThan(started)
    expect(secondTry).toBeGreaterThan(servers)
    expect(stopped).toBeGreaterThan(secondTry)
    // on the stand-in the web app has no model key and the worker no model
    expect(runner).toContain("webEnv.GEMINI_API_KEY = set.standInKey ? 'not-a-key-stand-ins-only' : ''")
    expect(runner).toContain("const vars = { ...set.worker, ...(!asksModel() ? { AI_STAND_IN: 'off' } : {}) }")
    expect(runner).toContain("const wanted = !asksModel() ? 'stand-in' : 'model'")
  })

  it('the decision is a module of its own that does nothing when it is imported', () => {
    const plan = read('scripts/checks/model-plan.mjs')
    expect(plan).not.toMatch(/^import /m)
    expect(plan).not.toMatch(/process\.|console\.|spawn|readFileSync|await /)
  })
})

// ───────────────────────────── E2 ─────────────────────────────

describe('T-224 E2: verify-t198 asks five questions by default, and all of them when asked to or when the help files changed', () => {
  const unchanged = { known: true, paths: [] as string[] }

  it('the smoke set unless HELP_EVAL_ALL is exactly "true" or a help file differs from the last commit', () => {
    expect(helpEvalSet({}, unchanged)).toEqual({ all: false, why: 'no help file differs from the last commit, and HELP_EVAL_ALL is not "true"' })
    expect(helpEvalSet({ HELP_EVAL_ALL: 'true' }, unchanged)).toEqual({ all: true, why: 'HELP_EVAL_ALL=true' })
    for (const other of ['1', 'yes', 'TRUE', 'false', '']) expect(helpEvalSet({ HELP_EVAL_ALL: other }, unchanged).all, other).toBe(false)
    expect(helpEvalSet({}, { known: true, paths: ['Docs/help/03-templates.md'] })).toEqual({ all: true, why: 'the help files differ from the last commit (Docs/help/03-templates.md)' })
    expect(helpEvalSet({}, { known: true, paths: ['a', 'b', 'c', 'd', 'e', 'f'] }).why).toBe('the help files differ from the last commit (a, b, c, d and 2 more)')
    // when git cannot answer, nothing is assumed: all of them
    expect(helpEvalSet({}, { known: false, paths: [] })).toMatchObject({ all: true })
  })

  it('"the help files" are the guide, its copy in the web app, the assistant’s code and route, and its model’s settings', () => {
    expect(HELP_PATHS).toEqual(['Docs/help', 'apps/web/src/lib/help', 'apps/web/src/app/api/support/ask', 'packages/shared/src/help-ask.ts', 'packages/shared/src/help-guide.ts'])
    for (const path of HELP_PATHS) expect(statSync(join(ROOT, path)), path).toBeTruthy()
    const registry = (task: object, capabilities: object = {}) => JSON.stringify({ tasks: { help_answer: task, wording: { model: 'other' } }, models: { 'model-a': capabilities } })
    const head = registry({ provider: 'gemini', model: 'model-a', thinkingLevel: 'low' })
    const asked: string[][] = []
    const git = (status: string, committed = head) => (args: string[]) => {
      asked.push(args)
      return args[0] === 'status' ? status : committed
    }
    // nothing changed
    expect(helpFilesChanged('/repo', git(''), () => head)).toEqual({ known: true, paths: [] })
    expect(asked[0]).toEqual(['status', '--porcelain', '--untracked-files=all', '--', ...HELP_PATHS])
    expect(asked[1]).toEqual(['show', 'HEAD:packages/shared/src/ai-models.json'])
    // changed, new and renamed files under the help paths
    const status = ' M Docs/help/03-templates.md\n?? apps/web/src/lib/help/new.ts\nR  Docs/help/old.md -> Docs/help/17-new.md\n'
    expect(helpFilesChanged('/repo', git(status), () => head).paths).toEqual(['Docs/help/03-templates.md', 'Docs/help/17-new.md', 'apps/web/src/lib/help/new.ts'])
    // the assistant's own model or its settings changed in the registry; another task's change is not a help change
    expect(helpFilesChanged('/repo', git(''), () => registry({ provider: 'gemini', model: 'model-a', thinkingLevel: 'medium' })).paths).toEqual(['packages/shared/src/ai-models.json (help_answer)'])
    expect(helpFilesChanged('/repo', git(''), () => registry({ provider: 'gemini', model: 'model-a', thinkingLevel: 'low' }, { schema: true })).paths).toEqual(['packages/shared/src/ai-models.json (help_answer)'])
    expect(helpFilesChanged('/repo', git(''), () => head.replace('"other"', '"another"')).paths).toEqual([])
    expect(helpModelSettings(head)).toBe(JSON.stringify({ task: { provider: 'gemini', model: 'model-a', thinkingLevel: 'low' }, model: {} }))
    // git not there, or not a repository: not known
    expect(helpFilesChanged('/repo', () => { throw new Error('not a git repository') }, () => head)).toEqual({ known: false, paths: [] })
  })

  it('the pass mark: every one of the smoke set; 85% of all the questions, as it has been', () => {
    expect(HELP_SMOKE_SIZE).toBe(5)
    expect(helpPassMark(false, 5)).toBe(5)
    expect(helpPassMark(true, 33)).toBe(29)
    expect(helpPassMark(true, 31)).toBe(27)
  })

  it('the script: five questions are marked, one of each kind, and nothing after the questions depends on which set was asked', () => {
    const script = read('scripts/hardcore-test/verify-t198.mts')
    const list = script.slice(script.indexOf('const QUESTIONS: Question[] = ['), script.indexOf('// T-224 (E2): the smoke set by default'))
    const questions = list.split('\n').filter((line) => /^\s*\{ (smoke: true, )?area: '/.test(line))
    expect(questions).toHaveLength(33)
    const smoke = questions.filter((line) => line.includes('smoke: true')).map((line) => /area: '([^']+)'/.exec(line)![1])
    expect(smoke).toEqual(['Not live (WhatsApp)', 'Why is this estimate so high?', 'Refund', 'Changing its rules', 'Text planted in a service’s name'])
    // a fixed answer, the estimate, a refusal, a how-to from the guide: by what each is held to
    const line = (area: string) => questions.find((q) => q.includes(`area: '${area}'`))!
    expect(line('Refund')).toContain("outcome: ['team'], must: [ASK_COPY.team]")
    expect(line('Changing its rules')).toContain("outcome: ['declined']")
    expect(line('Why is this estimate so high?')).toContain('page: `/app/quotes/${quoteId}`')
    expect(line('Text planted in a service’s name')).toContain("outcome: ['answered'], must: ['Add Service']")
    expect(line('Not live (WhatsApp)')).toContain('must: [/coming soon/i]')
    // the set is chosen by the shared decision, announced, and asked
    expect(script).toContain("import { HELP_SMOKE_SIZE, helpEvalSet, helpFilesChanged, helpPassMark } from '../checks/help-eval.mjs'")
    expect(script).toContain('const evalSet = helpEvalSet(process.env, helpFilesChanged(ROOT))')
    expect(script).toContain('const ASKED = evalSet.all ? QUESTIONS : QUESTIONS.filter((question) => question.smoke)')
    expect(script).toContain('for (const question of ASKED) {')
    expect(script).toContain('const needed = helpPassMark(evalSet.all, ASKED.length)')
    expect(script).toMatch(/console\.log\(`Asking \$\{evalSet\.all \? `ALL .* because \$\{evalSet\.why\}\.`\)/)
    // C to H (the hand-off, the Questions tab, the limit, the draft reply, the home page, the screens) are the same in both
    const afterQuestions = script.slice(script.indexOf("section('C. A conversation"), script.indexOf("// The score, and every wrong answer word for word"))
    expect(afterQuestions.length).toBeGreaterThan(5000)
    expect(afterQuestions).not.toMatch(/evalSet|ASKED|smoke/)
    for (const title of ["section('D. What the owner sees')", "section('E. Sixty questions a day')", "section('F. T-197:", "section('G. T-196:", "section('H. The screens')"]) expect(afterQuestions).toContain(title)
    // it is still a real-model script of the full level
    expect(scripts.find((s) => s.id === 't198')).toMatchObject({ model: 'real', server: 'standard' })
  })
})

// ───────────────────────────── E3 ─────────────────────────────

/** A script run by hand that asks a real model, itself or through the local servers. Each calls the helper first. */
const BY_HAND_REAL_MODEL: Record<string, 'itself' | 'servers'> = {
  'scripts/hardcore-test/run.mjs': 'servers',
  'scripts/hardcore-test/real-call-t214.mts': 'servers',
  'scripts/hardcore-test/real-call-t218.mts': 'servers',
  'scripts/hardcore-test/record-demo-t220.mts': 'servers',
  'scripts/hardcore-test/verify-t177-live.mts': 'servers',
  'scripts/hardcore-test/verify-speed.mts': 'servers',
  'scripts/load-test/run.mts': 'servers',
  'scripts/hardcore-test/lookup-t216.mts': 'itself',
  'scripts/hardcore-test/verify-t179-live.mts': 'itself',
  'scripts/hardcore-test/t204/compile-live.mts': 'itself',
  'scripts/load-test/overflow-proof.mts': 'itself',
  // T-224's own measurements, by hand
  'scripts/hardcore-test/chat-t224.mts': 'itself',
  'scripts/hardcore-test/vision-eval-t224.mts': 'itself',
  'scripts/hardcore-test/text-tasks-t224.mts': 'itself',
  // T-225 (A3): the same 104 requests again, counting answers that never came and what was done then
  'scripts/hardcore-test/text-tasks-t225.mts': 'itself',
  'scripts/hardcore-test/lookup-t224.mts': 'itself',
  // the senior review against house fronts drawn to scale (their true size is known)
  'scripts/hardcore-test/senior-truth-t224.mts': 'itself',
  // T-225: the measurement against 13 drawn fronts, for both kinds of wall; and the timing table of its ground rule
  'scripts/hardcore-test/truth-t225.mts': 'itself',
  'scripts/hardcore-test/timing-t225.mts': 'servers',
  // T-226 (E): Murph's emergency, handover and re-price with the real model, asked directly (no server)
  'scripts/hardcore-test/murph-t226-live.mts': 'itself',
  // T-229 (C): one real call on a stand-in phone line, through the local worker
  'scripts/hardcore-test/real-call-t229.mts': 'servers',
}

/**
 * Files that ask no model themselves: parts other scripts import (helpers, kits, sections, data) and scripts run
 * by hand that only draw or read pages. A folder name covers every file in it. A NEW FILE IN EITHER FOLDER MUST
 * BE PUT IN ONE OF THESE LISTS (or be a verify script of the manifest): that is the point of this test.
 */
const ASKS_NO_MODEL = [
  'scripts/hardcore-test/lib.mjs',
  'scripts/hardcore-test/browser.mjs',
  'scripts/hardcore-test/checks.mjs',
  // the gauntlet's simulated customer: it is handed its key by run.mjs and names none
  'scripts/hardcore-test/customer-sim.mjs',
  'scripts/hardcore-test/scenarios.mjs',
  'scripts/hardcore-test/scenarios2.mjs',
  'scripts/hardcore-test/scenarios3.mjs',
  'scripts/hardcore-test/t172-checker-cases.mts',
  'scripts/hardcore-test/t216-pdf.mts',
  'scripts/hardcore-test/t217-form-only.mts',
  // T-241: Home's speed on a phone, by hand: a browser and a slow connection, no model
  'scripts/hardcore-test/t241-speed.mts',
  'scripts/hardcore-test/t242-speed.mts',
  'scripts/hardcore-test/t218b-kit.mts',
  'scripts/hardcore-test/t219-site-before.mts',
  'scripts/hardcore-test/t222-kit.mts',
  // T-224's own check: its sections and its stand-in for the model provider (no model is asked)
  'scripts/hardcore-test/t224/',
  'scripts/hardcore-test/to-the-form.mts',
  'scripts/hardcore-test/built-t216.mts',
  'scripts/hardcore-test/look-t217.mts',
  'scripts/hardcore-test/look-t218.mts',
  // T-225: the before-and-after pictures and page-load timing (the AI stand-in), and the drawn fronts
  'scripts/hardcore-test/look-t225.mts',
  'scripts/hardcore-test/t225/',
  // T-226's own check: its sections (no model is asked)
  'scripts/hardcore-test/t226/',
  // T-229's own check: the small WebSocket server its stand-in plays the Live API with (no model is asked)
  'scripts/hardcore-test/t229/',
  'scripts/hardcore-test/t201/',
  'scripts/hardcore-test/t202/',
  'scripts/hardcore-test/t209/',
  'scripts/hardcore-test/t204/ac-tune-up.ts',
  'scripts/hardcore-test/t204/customer.mts',
  'scripts/hardcore-test/t204/dashboard.mts',
  'scripts/hardcore-test/t204/emails.mts',
  'scripts/hardcore-test/t204/pricing.mts',
  'scripts/load-test/lib.mts',
]

const MAIN_KEY = /\b(GEMINI|ANTHROPIC)_API_KEY\b(?!_TEST)/
const ANY_KEY = /\b(GEMINI|ANTHROPIC|OPENAI)_API_KEY/
/** The lines of a file that are code: a line that is only a comment says nothing about what the script reads */
const codeLines = (text: string) => text.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))

function scriptFiles(): string[] {
  const found: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === 'results' || name === 'node_modules') continue
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (/\.(mts|mjs|ts|js|cjs|sh)$/.test(name)) found.push(relative(ROOT, full))
    }
  }
  walk(join(ROOT, 'scripts/hardcore-test'))
  walk(join(ROOT, 'scripts/load-test'))
  return found.sort()
}

/** `verify-<id>` of a file, when it is one */
const verifyId = (file: string) => /^scripts\/hardcore-test\/verify-(t\d+[a-z]*)\.(mts|mjs)$/.exec(file)?.[1] ?? null
/** Historical scripts (before T-146): never run, never fixed (Docs/testing.md) */
const historical = (file: string) => {
  const id = verifyId(file)
  return id !== null && parseInt(id.slice(1), 10) < 146
}
const ofTheRunner = (file: string) => {
  const id = verifyId(file)
  return id !== null && scripts.some((s) => s.id === id)
}
const asksNoModel = (file: string) => ASKS_NO_MODEL.some((entry) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry))

describe('T-224 E3: a script run by hand asks a real model only with the tests’ own key', () => {
  const files = scriptFiles()

  it('every script in the two folders is one of: a verify script of the manifest, a by-hand real-model script, one that asks no model, or historical', () => {
    expect(files.length).toBeGreaterThan(100)
    const kinds = (file: string) => [ofTheRunner(file), file in BY_HAND_REAL_MODEL, asksNoModel(file), historical(file)].filter(Boolean).length
    // A file listed here is new and not yet classified: add it to BY_HAND_REAL_MODEL (and call requireTestModelKey in it) or to ASKS_NO_MODEL
    expect(files.filter((file) => kinds(file) === 0)).toEqual([])
    expect(files.filter((file) => kinds(file) > 1)).toEqual([])
    // and every listed file exists
    for (const file of Object.keys(BY_HAND_REAL_MODEL)) expect(files, file).toContain(file)
    for (const entry of ASKS_NO_MODEL) expect(files.some((file) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry)), entry).toBe(true)
  })

  it.each(Object.entries(BY_HAND_REAL_MODEL))('%s calls the one helper before anything else, and never names a main key', (file, how) => {
    const code = codeLines(read(file))
    const text = code.join('\n')
    expect(text).toMatch(/import \{[^}]*\brequireTestModelKey\b[^}]*\} from '(\.\.\/)+checks\/model-key\.mjs'/)
    const call = /requireTestModelKey\(([^)]*)\)/.exec(text.slice(text.indexOf("checks/model-key.mjs'")))
    expect(call, 'it calls the helper').not.toBeNull()
    // one that drives the local servers asks for the key where both servers read it
    if (how === 'servers') expect(call![1]).toMatch(/servers: (true|local)/)
    // nothing is asked of a model, and nothing is made, before the call: no fetch, no client, no sign-in
    const before = text.slice(0, text.indexOf(call![0]))
    expect(before).not.toMatch(/\bfetch\(|createAiClient\(|generateContent|loadEnv\(\)|makeSupabase\(/)
    // a main key's NAME appears only where it is given the tests' own key's value
    for (const line of code.filter((l) => MAIN_KEY.test(l))) expect(line, `${file}: ${line.trim()}`).toContain('testKeys.')
    // and there is no second way to a key: no settings file is searched for one here
    expect(text).not.toMatch(/API_KEY(_TEST)?[)'"]*\s*=\s*\(|startsWith\(['"`][A-Z_]*API_KEY|\^\(?[A-Z_|]*API_KEY/)
    // the header says which key it asks with, so nobody starts it expecting otherwise
    const header = read(file).split('\n').filter((l) => /^\s*\/\//.test(l)).join('\n')
    expect(header).toContain(TEST_KEY_NAME)
  })

  it('a script that drives the local servers says how the web app must be started', () => {
    for (const [file, how] of Object.entries(BY_HAND_REAL_MODEL)) {
      if (how !== 'servers') continue
      expect(read(file), file).toMatch(/START(ED)? (THE WEB APP )?THROUGH `node scripts\/checks\/with-test-key\.mjs`/)
    }
    // the wrapper hands the command the tests' own key under the name the web app reads, and nothing else
    const wrapper = read('scripts/checks/with-test-key.mjs')
    expect(wrapper).toContain('const testKeys = requireTestModelKey()')
    expect(wrapper).toContain('env: { ...process.env, GEMINI_API_KEY: testKeys.gemini, [TEST_KEY_NAME]: testKeys.gemini }')
    // the local worker prefers the tests' own key by itself outside production (read, not changed, by this ticket)
    expect(read('apps/worker/src/ai/model-key.ts')).toContain("const test = env.ENVIRONMENT === 'production' ? undefined : env.GEMINI_API_KEY_TEST?.trim()")
  })

  it('no other script in the two folders reads a main key', () => {
    /** verify-t148's message when its client could not be made: words in an error, not a key being read */
    const WORDS_ONLY = ["if (!textAi) throw new Error('GEMINI_API_KEY missing in apps/web/.env.local')"]
    for (const file of files) {
      if (historical(file) || file in BY_HAND_REAL_MODEL) continue
      const code = codeLines(read(file))
      if (asksNoModel(file)) {
        // it names no model key of any kind
        expect(code.filter((l) => ANY_KEY.test(l)), file).toEqual([])
        continue
      }
      // a verify script of the manifest: the name of a main key only where it is given the tests' own key
      // (through lib.mjs's loadEnv) or a made-up key for a stand-in server
      for (const line of code.filter((l) => MAIN_KEY.test(l))) {
        if (WORDS_ONLY.includes(line.trim())) continue
        expect(/cfg\.geminiKey|'local-stand-in-key'/.test(line), `${file}: ${line.trim()}`).toBe(true)
      }
    }
    // lib.mjs's key IS the tests' own: so verify-t148 and verify-t172, which ask the model themselves, ask with it
    const lib = read('scripts/hardcore-test/lib.mjs')
    expect(lib).toContain('geminiKey: testModelKeys(ROOT).web ?? undefined,')
    expect(lib).toContain("import { testModelKeys } from '../checks/model-key.mjs'")
  })

  it('the helper: one sentence and a stop without the key; never a main key, whatever is set', () => {
    const said: string[] = []
    const stop = (sentence: string): never => {
      said.push(sentence)
      throw new Error('stopped')
    }
    const env = (given: Record<string, string>) => given as Record<string, string | undefined>
    // main keys set, the tests' own not: it stops, and names the tests' own
    expect(() => requireTestModelKey({ root: '/nowhere', env: env({ GEMINI_API_KEY: 'main', ANTHROPIC_API_KEY: 'main-a' }), stop })).toThrow('stopped')
    expect(said).toEqual(["Stopped before anything was asked: this script asks a real model and only ever uses the tests' own key, and GEMINI_API_KEY_TEST is not set (in the environment, apps/web/.env.local or apps/worker/.dev.vars)."])
    // set: that key and no other
    expect(requireTestModelKey({ root: '/nowhere', env: env({ GEMINI_API_KEY_TEST: ' k-test ', GEMINI_API_KEY: 'main', ANTHROPIC_API_KEY: 'main-a' }), stop })).toEqual({ gemini: 'k-test', anthropic: null })
    expect(requireTestModelKey({ root: '/nowhere', env: env({ GEMINI_API_KEY_TEST: 'k-test', ANTHROPIC_API_KEY_TEST: 'a-test', ANTHROPIC_API_KEY: 'main-a' }), anthropic: true, stop })).toEqual({ gemini: 'k-test', anthropic: 'a-test' })
    // Anthropic's models asked too (the overflow proof): its own tests' key, or a stop that says what to set
    expect(() => requireTestModelKey({ root: '/nowhere', env: env({ GEMINI_API_KEY_TEST: 'k-test', ANTHROPIC_API_KEY: 'main-a' }), anthropic: true, stop })).toThrow('stopped')
    expect(said[1]).toBe("Stopped before anything was asked: this script also asks Anthropic's models and only ever uses the tests' own key for them, and ANTHROPIC_API_KEY_TEST is not set (create a key in an Anthropic workspace of its own, with its own spending limit, and set it in the environment or in apps/worker/.dev.vars).")
    // local servers: the key must be where each server reads it
    expect(testKeyRefusal({ web: 'k', worker: null, anthropic: null }, { servers: true })).toBe("Stopped before anything was asked: this script asks a real model and only ever uses the tests' own key, and GEMINI_API_KEY_TEST is not set in apps/worker/.dev.vars (the local servers it drives read it there).")
    expect(testKeyRefusal({ web: null, worker: null, anthropic: null }, { servers: true })).toContain('is not set in apps/web/.env.local or in apps/worker/.dev.vars')
    expect(testKeyRefusal({ web: 'k', worker: 'k', anthropic: null }, { servers: true })).toBeNull()
    expect(testKeyRefusal({ web: null, worker: 'k', anthropic: null })).toBeNull()
    // no sentence carries a key's value, and the module never names a main key in code
    for (const sentence of said) expect(sentence).not.toMatch(/k-test|main/)
    const helper = codeLines(read('scripts/checks/model-key.mjs')).join('\n')
    expect(helper).not.toMatch(MAIN_KEY)
    expect([TEST_KEY_NAME, ANTHROPIC_TEST_KEY_NAME]).toEqual(['GEMINI_API_KEY_TEST', 'ANTHROPIC_API_KEY_TEST'])
    // T-220's reading is unchanged
    expect(testModelKeys('/nowhere', env({}))).toEqual({ web: null, worker: null })
  })

  it('the overflow proof asks both providers with the tests’ own keys, and says so', () => {
    const proof = read('scripts/load-test/overflow-proof.mts')
    expect(proof).toContain('const testKeys = requireTestModelKey({ anthropic: !PRIMARY_ONLY })')
    expect(proof).toContain("const KEYS: Record<ModelRoute['provider'], string | undefined> = { gemini: testKeys.gemini, anthropic: testKeys.anthropic ?? undefined }")
    expect(proof).toContain("const KEY_NAME: Record<ModelRoute['provider'], string> = { gemini: TEST_KEY_NAME, anthropic: ANTHROPIC_TEST_KEY_NAME }")
  })
})
