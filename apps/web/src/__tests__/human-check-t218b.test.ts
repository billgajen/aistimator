/**
 * T-218b: calls from the quote link and the website form never started, because the bot check never ran.
 *   mounted   the check's element is drawn once, beside the stages and never inside one
 *   order     the check starts when the details form opens; its token is taken before that form is left
 *   hook      why a token was null; a second try only when the check could not load or timed out;
 *             a run made ahead is used once; a script that failed to load is asked for again
 *   server    the two refusals are told apart, and the log says which of the three it was (names only)
 *   sweep     the other places a token is asked for after the screen has moved on
 */
import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AssistantCall } from '@/components/assistant/AssistantCall'
import { TOKEN_FRESH_MS, TOKEN_TIMEOUT_MS, useTurnstile } from '@/components/embed/useTurnstile'
import { CHECK_ASK_MESSAGE, CHECK_NOT_RUN_MESSAGE, HUMAN_CHECK_MESSAGE, refusalCodeOf, refusalLogLine } from '@/lib/assistant/human-check'
import { NO_TOKEN_REASONS, cloudflareSaidNo, noTokenReasonOf, worthAnotherTry } from '@/lib/turnstile-why'

const ROOT = resolve(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const CALL = 'apps/web/src/components/assistant/AssistantCall.tsx'
const business = { type: 'business', tenantKey: 'tk_test', placedOn: 'quote_link', needs: 'email' } as const

describe('T-218b the bot check’s element stays on the page across every stage of a call', () => {
  const draw = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(AssistantCall, { businessName: 'Harlow Works', engine: 'gemini', available: true, turnstileSiteKey: '1x00000000000000000000AA', ...props } as never))

  it('drawn on the first screen and on the details form, once, and outside the form', () => {
    for (const opened of [false, true]) {
      const markup = draw({ place: business, opened })
      expect(markup.split('data-testid="human-check"').length - 1, `opened: ${opened}`).toBe(1)
    }
    const details = draw({ place: business, opened: true })
    expect(details).toContain('data-stage="details"')
    // the element is after the form's end: leaving the form does not take it away
    expect(details.indexOf('data-testid="human-check"')).toBeGreaterThan(details.indexOf('</form>'))
  })

  it('a call from an estimate page or the owner’s own test has no check, so no element', () => {
    expect(draw({ place: { type: 'estimate', quoteId: 'q1', token: 't1' } })).not.toContain('human-check')
    expect(draw({ place: { type: 'owner' } })).not.toContain('human-check')
  })

  it('every stage is drawn by one function that holds no check; the component’s one return draws the check beside it', () => {
    const source = read(CALL)
    const from = source.indexOf('const stageView = () => {')
    const to = source.indexOf("// The component's ONE return.")
    expect(from).toBeGreaterThan(0)
    expect(to).toBeGreaterThan(from)
    const stages = source.slice(from, to)
    // all seven stages are in there (idle, details, unavailable and sent, and connecting, live and ended as {stage})
    expect(stages.match(/data-stage=/g)?.length).toBe(4)
    expect(source.match(/data-stage=/g)?.length).toBe(4)
    expect(stages).not.toContain('turnstileRef')
    // one element in the whole file, in the last return, after the stages
    expect(source.match(/ref=\{turnstileRef\}/g)?.length).toBe(1)
    const last = source.slice(to, source.indexOf('function PhoneMark()'))
    expect(last).toMatch(/return \(\s+<>\s+\{stageView\(\)\}\s+\{checked && <div ref=\{turnstileRef\}[^>]*data-testid="human-check" \/>\}\s+<\/>\s+\)/)
    // nothing above the stages returns a screen of its own
    const head = source.slice(source.indexOf('export function AssistantCall('), from)
    expect(head).not.toMatch(/\n {2}(if \(.*\) )?return \(/)
  })

  it('the check starts when the details form opens, and its token is taken before that form is left', () => {
    const source = read(CALL)
    expect(source).toMatch(/useEffect\(\(\) => \{\s+if \(stage === 'details'\) warm\(\)\s+\}, \[stage, warm\]\)/)
    const start = source.slice(source.indexOf('const start = useCallback(async () => {'), source.indexOf('const cards = results?.cards ?? []'))
    const order = ['const preparing = next.prepare()', 'turnstileToken = await getToken(2)', "setStage('connecting')", 'const ready = await preparing', "fetch(place.type === 'demo' ? '/api/public/assistant/demo' : '/api/public/assistant/start'"].map((mark) => start.indexOf(mark))
    expect(order.every((at) => at > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // one place leaves the details form for the call, and it is after the token
    expect(start.match(/setStage\('connecting'\)/g)?.length).toBe(1)
    // the request carries the token that was taken; nothing asks for one after the stage has changed
    expect(start.match(/getToken\(/g)?.length).toBe(1)
    expect(start).toContain('turnstileToken, ...(turnstileToken ? {} : { checkNote: whyNoToken() })')
  })

  it('when Cloudflare asks for a tick the page says what to do, in words, before Start and while a press waits', () => {
    const source = read(CALL)
    // T-219: a call from a visitor we do not know: the quote link, the website form, and the site's demo
    expect(source).toContain("const checked = place.type === 'business' || place.type === 'demo'")
    expect(source).toContain('useTurnstile(checked ? (turnstileSiteKey ?? undefined) : undefined, setAsked)')
    expect(source).toContain('{asked && <p role="status"')
    expect(source).toContain('{starting ? CHECK_ASK_MESSAGE.starting : CHECK_ASK_MESSAGE.before}')
    expect(source).toMatch(/if \(asked\) turnstileRef\.current\?\.scrollIntoView\(/)
    expect(CHECK_ASK_MESSAGE.before).toMatch(/tick the box below/)
    expect(CHECK_ASK_MESSAGE.starting).toMatch(/tick the box below.*starts as soon as you do/)
    // the page says "confirm you are a person" here, never that the visitor failed to
    for (const words of Object.values(CHECK_ASK_MESSAGE)) expect(words).not.toMatch(/could not|failed|robot|bot\b/i)
  })

  it('only Cloudflare’s own no is told as a failed human check; a check that could not run is a plain line', () => {
    const source = read(CALL)
    expect(source).toContain("const saidNo = code === 'HUMAN_CHECK' || (code === 'HUMAN_CHECK_NOT_RUN' && whyNoToken() === 'challenge-failed')")
    expect(source).toContain("setMessage(saidNo ? HUMAN_CHECK_MESSAGE : place.type === 'demo' ? (json?.error?.message ?? DEMO_WORDS.notNow) : code === 'HUMAN_CHECK_NOT_RUN' ? CHECK_NOT_RUN_MESSAGE :")
    expect(HUMAN_CHECK_MESSAGE).toMatch(/could not confirm you are a person/)
    expect(CHECK_NOT_RUN_MESSAGE).not.toMatch(/person|human|robot|bot\b/i)
    expect(CHECK_NOT_RUN_MESSAGE).toMatch(/call back/)
  })
})

// ---------------------------------------------------------------------------
// The hook, run for real against a made-up Cloudflare script
// ---------------------------------------------------------------------------
type Api = ReturnType<typeof useTurnstile>
function hook(siteKey: string | null = 'site-key'): Api {
  let api: Api | null = null
  const Probe = () => {
    api = useTurnstile(siteKey ?? undefined)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return api as unknown as Api
}
type Options = { callback: (token: string) => void; 'error-callback': (code?: unknown) => void; 'timeout-callback': () => void }
/** A stand-in for window.turnstile: `answers` are given one an execute, in order */
function cloudflare(answers: Array<string | { error: string } | 'silence'>) {
  const made = { renders: 0, executes: 0, resets: 0 }
  let options: Options | null = null
  const turnstile = {
    render: (_el: unknown, opts: Options) => {
      made.renders += 1
      options = opts
      return 'widget-1'
    },
    reset: () => {
      made.resets += 1
    },
    execute: () => {
      const answer = answers[made.executes] ?? 'silence'
      made.executes += 1
      if (answer === 'silence') return
      queueMicrotask(() => (typeof answer === 'string' ? options?.callback(answer) : options?.['error-callback'](answer.error)))
    },
  }
  vi.stubGlobal('window', { turnstile })
  return made
}
const onPage = (api: Api) => {
  api.containerRef.current = {} as HTMLDivElement
}

describe('T-218b the hook: why there was no token, one more try, a run made ahead', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('THE FAULT, by name: with its element off the page no check is run, and the hook says so', async () => {
    const made = cloudflare(['token-1'])
    const api = hook()
    expect(await api.getToken()).toBeNull()
    expect(api.whyNoToken()).toBe('no-container')
    expect(made).toEqual({ renders: 0, executes: 0, resets: 0 })
    // …and with the element on the page, the same call runs the check
    onPage(api)
    expect(await api.getToken()).toBe('token-1')
    expect(api.whyNoToken()).toBeNull()
    expect(made).toEqual({ renders: 1, executes: 1, resets: 0 })
  })

  it('no key: no check, and nothing is tried twice', async () => {
    const made = cloudflare(['token-1'])
    const api = hook(null)
    onPage(api)
    expect(await api.getToken(2)).toBeNull()
    expect(api.whyNoToken()).toBe('not-set-up')
    expect(made.executes).toBe(0)
  })

  it('Cloudflare’s own no (its 300 and 600 codes) is not tried again', async () => {
    for (const code of ['300030', '600010']) {
      const made = cloudflare([{ error: code }, 'token-2'])
      const api = hook()
      onPage(api)
      expect(await api.getToken(2), code).toBeNull()
      expect(api.whyNoToken()).toBe('challenge-failed')
      expect(made.executes).toBe(1)
    }
  })

  it('anything else is tried once more, and only when the caller asks for two tries', async () => {
    for (const code of ['110600', '200500', '110200']) {
      const made = cloudflare([{ error: code }, 'token-2'])
      const api = hook()
      onPage(api)
      expect(await api.getToken(2), code).toBe('token-2')
      expect(api.whyNoToken()).toBeNull()
      // the second run resets the widget first: a token is single-use
      expect(made).toEqual({ renders: 1, executes: 2, resets: 1 })
    }
    const made = cloudflare([{ error: '200500' }, 'token-2'])
    const api = hook()
    onPage(api)
    expect(await api.getToken()).toBeNull() // a request form asks once: it goes ahead without a token (AD-060)
    expect(api.whyNoToken()).toBe('error')
    expect(made.executes).toBe(1)
  })

  it('no answer in time is a timeout, tried once more and no further', async () => {
    vi.useFakeTimers()
    const made = cloudflare(['silence', 'silence', 'token-3'])
    const api = hook()
    onPage(api)
    const token = api.getToken(2)
    await vi.advanceTimersByTimeAsync(TOKEN_TIMEOUT_MS * 2 + 10)
    expect(await token).toBeNull()
    expect(api.whyNoToken()).toBe('timeout')
    expect(made.executes).toBe(2)
  })

  it('a run made ahead is the token the press gets: one check, used once', async () => {
    const made = cloudflare(['token-ahead', 'token-next'])
    const api = hook()
    onPage(api)
    api.warm()
    api.warm() // opening the form twice does not run it twice
    await Promise.resolve()
    expect(made.executes).toBe(1)
    expect(await api.getToken(2)).toBe('token-ahead')
    expect(made.executes).toBe(1)
    // a second press gets a fresh one
    expect(await api.getToken(2)).toBe('token-next')
    expect(made).toEqual({ renders: 1, executes: 2, resets: 1 })
  })

  it('a run made ahead that failed counts as the first try; one made too long ago is not used', async () => {
    const made = cloudflare([{ error: '200500' }, 'token-2'])
    const api = hook()
    onPage(api)
    api.warm()
    expect(await api.getToken(2)).toBe('token-2')
    expect(made.executes).toBe(2)

    vi.useFakeTimers()
    const later = cloudflare(['token-old', 'token-new'])
    const other = hook()
    onPage(other)
    other.warm()
    await vi.advanceTimersByTimeAsync(TOKEN_FRESH_MS + 1000)
    expect(await other.getToken()).toBe('token-new')
    expect(later.executes).toBe(2)
    expect(TOKEN_FRESH_MS).toBeLessThan(300_000) // Cloudflare's own limit for a token
  })

  it('when Cloudflare puts its box on screen the page is told, and told again when that run is over', async () => {
    const told: boolean[] = []
    let options: (Options & { 'before-interactive-callback': () => void }) | null = null
    vi.stubGlobal('window', { turnstile: { render: (_el: unknown, opts: never) => ((options = opts), 'w'), reset: () => undefined, execute: () => undefined } })
    let api: Api | null = null
    const Probe = () => {
      api = useTurnstile('site-key', (asked) => told.push(asked))
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    const hooked = api as unknown as Api
    onPage(hooked)
    const token = hooked.getToken()
    await Promise.resolve()
    await Promise.resolve()
    expect(told).toEqual([])
    options!['before-interactive-callback']()
    expect(told).toEqual([true])
    options!.callback('token-ticked')
    expect(await token).toBe('token-ticked')
    expect(told).toEqual([true, false])
  })

  it('a script that did not load is asked for again on the next call', async () => {
    const scripts: Array<{ onload?: () => void; onerror?: () => void; remove: () => void }> = []
    const win: { turnstile?: unknown } = {}
    vi.stubGlobal('window', win)
    vi.stubGlobal('document', {
      createElement: () => {
        const script = { remove: () => undefined }
        scripts.push(script)
        return script
      },
      head: { appendChild: () => undefined },
    })
    const api = hook()
    onPage(api)
    const first = api.getToken()
    await Promise.resolve()
    scripts[0]!.onerror?.()
    expect(await first).toBeNull()
    expect(api.whyNoToken()).toBe('no-script')
    // the second call makes a second script element, and this one loads
    const second = api.getToken()
    await Promise.resolve()
    expect(scripts.length).toBe(2)
    let options: Options | null = null
    win.turnstile = { render: (_el: unknown, opts: Options) => ((options = opts), 'w'), reset: () => undefined, execute: () => queueMicrotask(() => options?.callback('token-after')) }
    scripts[1]!.onload?.()
    expect(await second).toBe('token-after')
  })
})

describe('T-218b the server: the two refusals told apart, and a log line that says which', () => {
  it('the reasons are a fixed list, and only Cloudflare’s 300 and 600 codes are its no', () => {
    expect([...NO_TOKEN_REASONS]).toEqual(['not-set-up', 'no-container', 'no-script', 'timeout', 'challenge-failed', 'error'])
    expect(['300010', '300030', '600010', '600999'].map(cloudflareSaidNo)).toEqual([true, true, true, true])
    expect(['110200', '110600', '110620', '200100', '200500', '400020', '', undefined, '6000100', 'x600010'].map(cloudflareSaidNo)).toEqual(Array(10).fill(false))
    expect(NO_TOKEN_REASONS.filter((why) => worthAnotherTry(why))).toEqual(['no-container', 'no-script', 'timeout', 'error'])
    expect(worthAnotherTry(null)).toBe(false)
    expect(noTokenReasonOf('timeout')).toBe('timeout')
    expect([noTokenReasonOf('Timeout'), noTokenReasonOf('203.0.113.9'), noTokenReasonOf(7), noTokenReasonOf(undefined)]).toEqual([null, null, null, null])
  })

  it('no token, Cloudflare said no, Cloudflare unreachable: each has its own words, and none carries an address', () => {
    expect(refusalLogLine({ ok: true, unchecked: 'no-token' }, 'quote_link', 'no-container')).toBe('[Assistant] the human check refused a call: no token (placed on: quote_link; the page said: no-container)')
    expect(refusalLogLine({ ok: true, unchecked: 'no-token' }, 'widget', undefined)).toBe('[Assistant] the human check refused a call: no token (placed on: widget)')
    expect(refusalLogLine({ ok: false, reason: 'rejected' }, 'quote_link', undefined)).toBe('[Assistant] the human check refused a call: Cloudflare said no (placed on: quote_link)')
    expect(refusalLogLine({ ok: true, unchecked: 'no-answer' }, 'widget', undefined)).toBe('[Assistant] the human check refused a call: Cloudflare unreachable (placed on: widget)')
    expect(refusalLogLine({ ok: true, unchecked: 'not-the-visitor' }, 'widget', undefined)).toContain('Cloudflare gave no clear answer')
    // what a page sends is logged only as a word from the list: never its own text, never an address
    const made = refusalLogLine({ ok: true, unchecked: 'no-token' }, '203.0.113.9 <script>', 'dana@example.com from 203.0.113.9')
    expect(made).toBe('[Assistant] the human check refused a call: no token (placed on: unknown)')
    // the page's word is about a missing token only
    expect(refusalLogLine({ ok: false, reason: 'rejected' }, 'widget', 'timeout')).not.toContain('the page said')
  })

  it('the routes: logged before the refusal, the two codes, a call-back offered when nobody failed', () => {
    expect(refusalCodeOf('failed')).toBe('HUMAN_CHECK')
    expect(refusalCodeOf('not_run')).toBe('HUMAN_CHECK_NOT_RUN')
    const start = read('apps/web/src/app/api/public/assistant/start/route.ts')
    expect(start).toContain('console.warn(refusalLogLine(verification, ctx.placedOn, body.checkNote))')
    // T-229: the check is the start route's hook into beginCall (lib/assistant/begin-call.ts), which turns a refusal into the answer
    expect(start).toContain("return human === 'failed' ? { ok: false as const, status: 403, code: refusalCodeOf(human), message: HUMAN_CHECK_MESSAGE } : { ok: false as const, status: 403, code: refusalCodeOf(human), message: CHECK_NOT_RUN_MESSAGE, more: { callBack: true } }")
    // the line is made of fixed words: the address the request came from is not in it
    const helper = read('apps/web/src/lib/assistant/human-check.ts')
    expect(helper.slice(helper.indexOf('export function refusalLogLine'))).not.toMatch(/\bip\b|remoteIp|email|phone/i)
    // the private voice test logs nothing of a call (T-210's rule, held by its own tests): it is left as it was
    expect(read('apps/web/src/app/api/admin/voice-test/session/route.ts')).not.toContain('refusalLogLine')
    // a call still does not start without a passed check where the check is set up (T-215's rule stands)
    expect(start).toContain('if (mayStartCall(human)) return { ok: true as const, word: human }')
    expect(read('apps/web/src/lib/assistant/begin-call.ts')).toMatch(/const human = await input\.humanCheck\(\)\s*if \(!human\.ok\) return human/)
  })
})

describe('T-218b the other places a token is asked for after the screen has moved on', () => {
  it('the call-back form uses the call component’s own check, whose element is now always there', () => {
    const source = read(CALL)
    expect(source).toContain('<CallBackForm place={place} businessName={businessName} contact={contact} turnstileToken={getToken}')
    expect(source.match(/useTurnstile\(/g)?.length).toBe(1)
  })

  it('a visit and "Ask about my quote" use the request form’s check, whose element is outside the form’s steps and the start screen', () => {
    const widget = read('apps/web/src/components/embed/EstimateWidget.tsx')
    const screen = read('apps/web/src/components/embed/StartScreen.tsx')
    // the start screen has no check of its own: it is handed the request form's
    expect(screen).not.toContain('useTurnstile(')
    expect(widget).toContain('getToken={getTurnstileToken}')
    // the element comes after the end of everything that is swapped (the start screen or the form's steps)
    const element = widget.lastIndexOf('<div ref={turnstileRef}')
    const swapped = widget.indexOf("{flows && view !== 'form' && widgetData && step !== 'loading' && step !== 'error' ? (")
    const swappedEnd = widget.indexOf('{/* Honeypot', swapped)
    expect(swapped).toBeGreaterThan(0)
    expect(swappedEnd).toBeGreaterThan(swapped)
    expect(element).toBeGreaterThan(swappedEnd)
    expect(widget.slice(swapped, swappedEnd)).not.toContain('turnstileRef')
  })

  it('the conversational form takes its token before its spinner replaces the chat; signup and the voice test keep theirs on screen', () => {
    const widget = read('apps/web/src/components/embed/EstimateWidget.tsx')
    const chat = widget.slice(0, widget.indexOf('export function EstimateWidget') > 0 ? widget.indexOf('export function EstimateWidget') : widget.length)
    const token = chat.indexOf('const turnstileToken = await getTurnstileToken()')
    expect(token).toBeGreaterThan(0)
    expect(chat.indexOf('setSubmitting(true)', token)).toBeGreaterThan(token)
    expect(chat.slice(0, token)).not.toContain('setSubmitting(true)')
    for (const path of ['apps/web/src/app/(signup)/signup/page.tsx', 'apps/web/src/components/voice-test/VoiceTest.tsx']) {
      expect(read(path).match(/ref=\{turnstileRef\}/g)?.length, path).toBe(1)
    }
  })
})
