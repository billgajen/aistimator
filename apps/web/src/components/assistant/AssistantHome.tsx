'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ASSISTANT_MENU_LABEL, ASSISTANT_NAME, ESTIMATE_CALLS_WORDS } from '@qolumns/shared'
import { defaultTab, type AssistantTab } from '@/lib/assistant/call-status'
import { hasKnowledge } from '@/lib/assistant/knowledge-rules'
import { AssistantCalls } from './AssistantCalls'
import { AssistantSetup, StepBar } from './AssistantSetup'
import { KnowsSources, LearnedFacts } from './Knowledge'
import { PhoneSettings } from './PhoneSettings'
import { GreetingPart, PacePart, PricesPart, QuestionsPart, StatusPart, SwitchesPart, TryPart, UrgentPart, VoicePart } from './SettingsSections'
import { Said, card, h2, main, quiet, teach, useAssistantPage, type PageState } from './parts'

/**
 * T-216: the AI Assistant page.
 *
 *   - Until a business has set her up: the guided first setup, and nothing else.
 *   - After it: two tabs, Calls | Settings. Calls is the one shown once the business has had a
 *     call (its own test calls count); Settings before that.
 *   - A business that had her on before the setup existed skips it, and is shown one line,
 *     "Teach Murph about your business" (T-230: her name, not "her"), that leads to the two steps where she is taught.
 *
 * Every change saves at once and says so. No entrance animations (the dashboard's rule), and the
 * only yellow is the mark of something that needs the business.
 */

/** Where an address asks the page to open: a tab by name, a call, or a part of Settings by its anchor */
function asked(): { tab: string | null; call: string | null } {
  const query = new URLSearchParams(window.location.search)
  const hash = window.location.hash
  return { tab: query.get('tab') ?? (hash === '#questions' || hash === '#knows' ? 'settings' : null), call: query.get('call') }
}

/** After the setup's last step: she is on, and where customers will see her */
function SwitchedOn({ businessName, estimateCalls, onGo }: { businessName: string; estimateCalls: boolean; onGo: () => void }) {
  return (
    <div className="mx-auto max-w-2xl" data-testid="setup-done">
      <h2 className="font-display text-2xl font-extrabold tracking-tight text-text-primary sm:text-3xl">{ASSISTANT_NAME} is on</h2>
      <p className="mt-2 text-text-secondary">{businessName}&apos;s customers can talk to her now. This is where they will see her:</p>
      <ul className="mt-5 divide-y divide-border rounded-2xl bg-white shadow-warm-md">
        {/* T-226: on estimates only when the business switched estimate calls on (off unless it did) */}
        {estimateCalls && (
          <li className="p-4 sm:p-5">
            <p className="text-sm font-semibold text-text-primary">On every estimate you send</p>
            <p className="text-sm text-text-secondary">&ldquo;Talk to {ASSISTANT_NAME}&rdquo; sits under the price. She knows that customer&apos;s estimate and can explain it line by line.</p>
          </li>
        )}
        <li className="p-4 sm:p-5">
          <p className="text-sm font-semibold text-text-primary">On your quote link</p>
          <p className="text-sm text-text-secondary">It now opens with a choice: get an instant estimate, or &ldquo;Talk to {ASSISTANT_NAME}&rdquo;.</p>
        </li>
        <li className="p-4 sm:p-5">
          <p className="text-sm font-semibold text-text-primary">On the form on your own website</p>
          <p className="text-sm text-text-secondary">The same choice, wherever you have added your form.</p>
        </li>
      </ul>
      {!estimateCalls && (
        <p className="mt-4 text-sm text-text-secondary" data-testid="setup-done-estimate-calls">
          Not on your estimates: to add &ldquo;Talk to {ASSISTANT_NAME}&rdquo; there, switch on &ldquo;{ESTIMATE_CALLS_WORDS.title}&rdquo; in &ldquo;Settings&rdquo;.
        </p>
      )}
      <p className="mt-4 text-sm text-text-secondary">After each call her notes arrive by email, and the call is listed under &ldquo;Calls&rdquo;. She stays on until you switch her off in &ldquo;Settings&rdquo;.</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" className={main} onClick={onGo} data-testid="setup-done-go">Go to her page</button>
        <Link href="/app/get-it-live" className={quiet}>See my quote link</Link>
      </div>
    </div>
  )
}

/** "Teach Murph about your business": the setup's two teaching steps, for a business that was never taken through it */
function Teach({ state, onDone }: { state: PageState; onDone: () => void }) {
  const [step, setStep] = useState<'knows' | 'learned'>('knows')
  const [busy, setBusy] = useState(false)
  const k = state.page!.knowledge
  const finish = async () => {
    if (k.counts.waiting > 0) {
      setBusy(true)
      const done = await teach('/api/assistant/knowledge/facts', 'PATCH', { confirmAll: true })
      setBusy(false)
      if (!done.ok) return state.say(null, done.message)
      state.setKnowledge(done.knowledge)
      state.say(`Confirmed. ${ASSISTANT_NAME} uses them from the next call.`)
    }
    onDone()
  }
  const title = 'font-display text-2xl font-extrabold tracking-tight text-text-primary sm:text-3xl'
  return (
    <div className="mx-auto max-w-2xl" data-testid="assistant-teach" data-step={step}>
      <StepBar number={step === 'knows' ? 1 : 2} of={2} name={step === 'knows' ? 'What she knows' : 'What she learned'} />
      <div className="mb-6 empty:hidden"><Said note={state.note} error={state.error} /></div>
      {step === 'knows' ? (
        <section aria-labelledby="te-knows">
          <h2 id="te-knows" className={title}>What she knows</h2>
          <p className="mt-2 text-text-secondary">She already knows your services and your price list. Teach {ASSISTANT_NAME} the rest: your website, your documents, or a few notes.</p>
          <div className="mt-6"><KnowsSources state={state} /></div>
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            <button type="button" className={quiet} onClick={onDone}>Not now</button>
            <button type="button" className={main} onClick={() => { setStep('learned'); window.scrollTo({ top: 0 }) }} data-testid="setup-continue">Continue</button>
          </div>
        </section>
      ) : (
        <section aria-labelledby="te-learned">
          <h2 id="te-learned" className={title}>What she learned</h2>
          <p className="mt-2 text-text-secondary">These are the facts she found, each with where it came from. Change or delete anything that is wrong. She uses a fact only once you have confirmed it.</p>
          <div className="mt-6"><LearnedFacts state={state} /></div>
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            <button type="button" className={quiet} onClick={() => setStep('knows')} data-testid="setup-back">Back</button>
            <button type="button" className={main} disabled={busy} onClick={finish} data-testid="setup-continue">{k.counts.waiting > 0 ? 'Confirm and finish' : 'Finish'}</button>
          </div>
        </section>
      )}
    </div>
  )
}

export function AssistantHome({ businessName }: { businessName: string }) {
  const state = useAssistantPage()
  const { page } = state
  const [tab, setTab] = useState<AssistantTab | null>(null)
  const [justOn, setJustOn] = useState(false)
  const [teaching, setTeaching] = useState(false)

  // The tab the page opens on: decided once, when the page is first loaded
  useEffect(() => {
    if (page && tab === null) setTab(defaultTab(page.calls.length, asked()))
  }, [page, tab])
  // a part of Settings named in the address is brought into view once it is drawn
  useEffect(() => {
    if (tab !== 'settings' || !window.location.hash) return
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [tab])

  const choose = useCallback((next: AssistantTab) => {
    setTab(next)
    const url = new URL(window.location.href)
    url.searchParams.set('tab', next)
    url.searchParams.delete('call')
    url.hash = ''
    window.history.replaceState(null, '', url)
  }, [])

  if (state.failed) return <p role="alert" className="rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger">This page could not be loaded. Reload to try again.</p>
  if (!page) return <p className="text-sm text-text-secondary" role="status">Loading {ASSISTANT_NAME}…</p>

  if (!page.setup.done) return <AssistantSetup state={state} businessName={businessName} onSwitchedOn={() => setJustOn(true)} />
  if (justOn) return <SwitchedOn businessName={businessName} estimateCalls={page.switches.estimateCalls === true} onGo={() => { setJustOn(false); state.say(null) }} />
  if (teaching) return <Teach state={state} onDone={() => { setTeaching(false); choose('settings') }} />

  const k = page.knowledge
  const untaught = !hasKnowledge({ sources: k.sources.length, facts: k.facts.length, notes: page.notes })
  const tabButton = (key: AssistantTab, label: string, count?: number) => (
    <button
      type="button"
      role="tab"
      id={`tab-${key}`}
      aria-selected={tab === key}
      aria-controls={`panel-${key}`}
      onClick={() => choose(key)}
      className={`inline-flex min-h-[44px] items-center gap-2 border-b-2 px-1 text-sm font-semibold transition-colors ${tab === key ? 'border-primary text-text-primary' : 'border-transparent text-text-secondary hover:text-text-primary'}`}
      data-testid={`assistant-tab-${key}`}
    >
      {label}
      {count ? <span className="figure rounded-full bg-accent px-1.5 text-xs text-on-accent" aria-label={`${count} new`}>{count}</span> : null}
    </button>
  )

  return (
    <div data-testid="assistant-panel">
      {/* the calendar's own tab look */}
      <div role="tablist" aria-label={ASSISTANT_MENU_LABEL} className="-mt-3 mb-6 flex gap-6 border-b border-border">
        {tabButton('calls', 'Calls', page.calls.filter((c) => !c.live && c.status === 'new').length)}
        {tabButton('phone', 'Phone')}
        {tabButton('settings', 'Settings')}
      </div>

      <div className="space-y-6">
        <Said note={state.note} error={state.error} />

        {untaught && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-mint px-5 py-4" data-testid="teach-banner">
            <div className="min-w-0">
              <p className="font-display text-base font-bold text-text-primary">Teach {ASSISTANT_NAME} about your business</p>
              <p className="text-sm text-text-secondary">Give her your website, your documents or a few notes, and check what she learns. Then she can answer more of what your callers ask.</p>
            </div>
            <button type="button" className={main} onClick={() => { state.say(null); setTeaching(true) }} data-testid="teach-start">Teach {ASSISTANT_NAME}</button>
          </div>
        )}

        {tab === 'calls' && (
          <div role="tabpanel" id="panel-calls" aria-labelledby="tab-calls">
            <AssistantCalls state={state} />
          </div>
        )}

        {tab === 'phone' && (
          <div role="tabpanel" id="panel-phone" aria-labelledby="tab-phone" data-testid="assistant-phone">
            <PhoneSettings />
          </div>
        )}

        {tab === 'settings' && (
          <div role="tabpanel" id="panel-settings" aria-labelledby="tab-settings" className="space-y-6" data-testid="assistant-settings">
            <section className={card} aria-labelledby="as-status"><StatusPart state={state} /></section>

            <section className={card} aria-labelledby="as-try">
              <h2 id="as-try" className={h2}>Call your assistant</h2>
              <p className="mt-1 text-sm text-text-secondary">Talk to her as a customer would.</p>
              <div className="mt-4"><TryPart state={state} businessName={businessName} /></div>
            </section>

            {/* T-230: her settings in four groups, most-used first */}
            <section className={card} aria-labelledby="as-answers" data-testid="settings-answers">
              <h2 id="as-answers" className={h2}>How she answers</h2>
              <div className="mt-4 space-y-6">
                <GreetingPart state={state} />
                <PricesPart state={state} />
              </div>
            </section>

            <section className={card} aria-labelledby="as-does" data-testid="settings-does">
              <h2 id="as-does" className={h2}>What she can do</h2>
              <div className="mt-2"><SwitchesPart state={state} /></div>
            </section>

            <section className={card} aria-labelledby="as-handover" data-testid="settings-handover">
              <h2 id="as-handover" className={h2}>When she hands over to you</h2>
              <p className="mt-1 text-sm text-text-secondary">What she cannot finish herself she passes on to you with the call&apos;s notes, and tells the caller you will be in touch. She does not put a caller through to you during a call.</p>
              <div className="mt-4"><UrgentPart state={state} /></div>
            </section>

            <section className={card} aria-labelledby="as-voice" data-testid="settings-voice">
              <h2 id="as-voice" className={h2}>Voice and language</h2>
              <div className="mt-4 space-y-6">
                <VoicePart state={state} />
                <PacePart state={state} />
                <p className="text-sm text-text-secondary">She speaks English, the way people do where you are. She changes language only when a caller keeps speaking another one.</p>
              </div>
            </section>

            {/* What she knows: the website, the documents, the notes, the facts, and what she could not answer */}
            <section className={card} aria-labelledby="knows-title" id="knows" data-testid="what-she-knows">
              <h2 id="knows-title" className={h2}>What she knows</h2>
              <p className="mt-1 text-sm text-text-secondary">Beyond your services and your price list. She uses a fact only once you have confirmed it, and looks the rest up while she is on a call. Your website is read again once a month; anything new waits here for you to confirm.</p>
              {page.knowledgeEmail && k.counts.waiting > 0 && <p role="note" className="mt-4 rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger" data-testid="knowledge-email-problem">{page.knowledgeEmail.words}</p>}
              <div className="mt-5"><KnowsSources state={state} /></div>
              {k.lookUp.leftOut > 0 && <p className="mt-4 rounded-xl bg-mist px-4 py-3 text-sm text-text-primary" data-testid="lookup-over">You have given her more than she can search in one go: {k.lookUp.leftOut} of your pages or documents are left out of her look-ups. Remove what matters least to bring the rest back in.</p>}
              <div className="mt-6 border-t border-border pt-5">
                <h3 className="font-display text-base font-bold text-text-primary">What she learned</h3>
                <p className="mt-1 text-sm text-text-secondary">{k.counts.used > 0 ? `She starts every call knowing ${k.counts.used} ${k.counts.used === 1 ? 'fact' : 'facts'}.` : 'Facts she starts every call knowing.'}</p>
                <div className="mt-4"><LearnedFacts state={state} /></div>
              </div>
              <div className="mt-6 border-t border-border pt-5" id="questions">
                <h3 className="font-display text-base font-bold text-text-primary">Questions for you</h3>
                <p className="mt-1 text-sm text-text-secondary">What callers asked that she could not answer or find. Answer once, and she uses your answer on every later call.</p>
                <QuestionsPart state={state} />
              </div>
            </section>

          </div>
        )}
      </div>
    </div>
  )
}
