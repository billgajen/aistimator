'use client'

import { useState } from 'react'
import { ASSISTANT_NAME, ASSISTANT_SETUP_STEPS, ASSISTANT_SETUP_STEP_WORDS, type AssistantSetupStep } from '@qolumns/shared'
import { knowsIsEnough, stepAfter, stepBefore, stepNumber } from '@/lib/assistant/setup-rules'
import { KnowsSources, LearnedFacts } from './Knowledge'
import { DoesPart, SoundsPart, TryPart } from './SettingsSections'
import { Said, main, quiet, teach, type PageState } from './parts'

/**
 * T-216: the guided first setup. A business meets her, teaches her, checks what she learned,
 * says what she may do and how she sounds, tries her, and only then switches her on. Its place is
 * saved at every step, so it can leave and come back. The look is the services setup's own: one
 * narrow column, a bar of steps, a large heading, one main button.
 *
 * Phone first: one column at every width, 44 px controls, nothing that scrolls sideways.
 */

const title = 'font-display text-2xl font-extrabold tracking-tight text-text-primary sm:text-3xl'
const lead = 'mt-2 text-text-secondary'

/** The bar of steps, as the services setup draws it, with the step said in words above it */
export function StepBar({ number, of, name }: { number: number; of: number; name: string }) {
  return (
    <div className="mb-8" data-testid="setup-progress">
      <p className="mb-2 text-sm font-semibold text-text-secondary">Step <span className="figure">{number}</span> of <span className="figure">{of}</span> · <span className="text-text-primary">{name}</span></p>
      <div className="flex items-center gap-2" role="progressbar" aria-valuemin={1} aria-valuemax={of} aria-valuenow={number} aria-label={`Step ${number} of ${of}: ${name}`}>
        {Array.from({ length: of }, (_, i) => (
          <div key={i} className={`h-1.5 flex-1 rounded-full transition-colors ${i < number ? 'bg-secondary' : 'bg-border'}`} />
        ))}
      </div>
    </div>
  )
}

/**
 * What she does for a business's customers, shown as the call screen shows it: the caller's own
 * words and the confirmation each one ends in, in the call screen's own titles. A picture: a
 * screen reader is given the one sentence instead.
 */
function MeetPicture({ businessName }: { businessName: string }) {
  const turn = (said: string, cardTitle: string, text: string) => (
    <li className="rounded-xl bg-white p-3 shadow-warm">
      <p className="ml-auto w-fit max-w-[92%] rounded-2xl rounded-br-xs bg-mint px-3 py-1.5 text-sm text-text-primary">{said}</p>
      <div className="mt-2 rounded-lg border border-border px-3 py-2">
        <p className="text-sm font-semibold text-text-primary">{cardTitle}</p>
        <p className="text-xs text-text-secondary">{text}</p>
      </div>
    </li>
  )
  return (
    <div className="mt-6 rounded-2xl bg-surface p-4 sm:p-5" role="img" aria-label={`${ASSISTANT_NAME} answering four of ${businessName}'s customers: one question answered, one estimate sent, one visit booked, one message taken.`} data-testid="meet-picture">
      <ul className="grid gap-3 sm:grid-cols-2" aria-hidden="true">
        {turn('Do you guarantee your work?', 'She answers', 'From your website, your documents and your notes.')}
        {turn('How much would it be?', 'Estimate on its way', 'Worked out from your price list, and emailed.')}
        {turn('Can someone come and look?', 'Visit booked', 'Into your calendar, inside your hours.')}
        {turn('I need to speak to someone.', 'Call back asked for', 'You get the message at once.')}
      </ul>
    </div>
  )
}

export function AssistantSetup({ state, businessName, onSwitchedOn }: { state: PageState; businessName: string; onSwitchedOn: () => void }) {
  const page = state.page!
  const step = page.setup.step
  const [busy, setBusy] = useState(false)
  const k = page.knowledge

  const go = async (to: AssistantSetupStep, more: Record<string, unknown> = {}) => {
    setBusy(true)
    const ok = await state.save({ setupStep: to, ...more }, null)
    setBusy(false)
    if (ok) window.scrollTo({ top: 0 })
  }
  const next = () => go(stepAfter(step))
  const back = () => go(stepBefore(step))

  const enough = knowsIsEnough({ sourcesRead: k.sources.filter((s) => s.state === 'done').length, notes: page.notes, none: page.setup.none })

  /** "What she learned": whatever is still waiting is confirmed as the business moves on */
  const confirmAndContinue = async () => {
    if (k.counts.waiting > 0) {
      setBusy(true)
      const done = await teach('/api/assistant/knowledge/facts', 'PATCH', { confirmAll: true })
      setBusy(false)
      if (!done.ok) return state.say(null, done.message)
      state.setKnowledge(done.knowledge)
    }
    await next()
  }

  const switchOn = async () => {
    setBusy(true)
    const ok = await state.save({ setupDone: true }, null)
    setBusy(false)
    if (ok) onSwitchedOn()
  }

  const nav = (forward: React.ReactNode) => (
    <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
      {stepNumber(step) > 1 ? <button type="button" className={quiet} disabled={busy} onClick={back} data-testid="setup-back">Back</button> : <span />}
      <div className="flex flex-wrap items-center gap-3">{forward}</div>
    </div>
  )
  const forward = (label: string, onClick: () => void, disabled = false) => (
    <button type="button" className={main} disabled={busy || disabled} onClick={onClick} data-testid="setup-continue">{label}</button>
  )

  return (
    <div className="mx-auto max-w-2xl" data-testid="assistant-setup" data-step={step}>
      <StepBar number={stepNumber(step)} of={ASSISTANT_SETUP_STEPS.length} name={ASSISTANT_SETUP_STEP_WORDS[step]} />
      <div className="mb-6 empty:hidden"><Said note={state.note} error={state.error} /></div>

      {step === 'meet' && (
        <section aria-labelledby="su-meet">
          <h2 id="su-meet" className={title}>Meet {ASSISTANT_NAME}</h2>
          <p className={lead}>She is {businessName}&apos;s AI assistant. Your customers talk to her from their estimate, your quote link or your website, at any hour.</p>
          <p className="mt-2 text-text-secondary">She answers their questions, gives prices from your price list, books visits into your calendar and takes messages for you. Customers do not see her until you switch her on, at the end of this setup.</p>
          <MeetPicture businessName={businessName} />
          {nav(forward('Start', next))}
        </section>
      )}

      {step === 'knows' && (
        <section aria-labelledby="su-knows">
          <h2 id="su-knows" className={title}>What she knows</h2>
          <p className={lead}>She already knows your services and your price list. Teach {ASSISTANT_NAME} the rest: your website, your documents, or a few notes. Any one of them is enough.</p>
          <div className={`mt-6 ${page.setup.none ? 'opacity-50' : ''}`}>
            <KnowsSources state={state} />
          </div>
          <label className="mt-6 flex min-h-[44px] cursor-pointer items-center gap-2.5 border-t border-border pt-4 text-sm font-semibold text-text-primary">
            <input type="checkbox" checked={page.setup.none} disabled={busy} onChange={(e) => state.save({ setupNone: e.target.checked }, null)} className="h-[18px] w-[18px] accent-[var(--color-primary)]" data-testid="knows-none" />
            I have none of these
          </label>
          {page.setup.none && <p className="mt-1 text-sm text-text-secondary">That is fine. She works from your services and your price list, and you can teach her more at any time.</p>}
          {!enough && <p className="mt-3 text-sm text-text-secondary" data-testid="knows-needed">Read your website, add a document or save some notes to carry on, or tick &ldquo;I have none of these&rdquo;.</p>}
          {nav(forward('Continue', next, !enough))}
        </section>
      )}

      {step === 'learned' && (
        <section aria-labelledby="su-learned">
          <h2 id="su-learned" className={title}>What she learned</h2>
          <p className={lead}>These are the facts she found, each with where it came from. Change or delete anything that is wrong, and add what is missing. She uses a fact only once you have confirmed it.</p>
          <div className="mt-6">
            <LearnedFacts state={state} />
          </div>
          {nav(forward(k.counts.waiting > 0 ? 'Confirm and continue' : 'Continue', confirmAndContinue))}
        </section>
      )}

      {step === 'does' && (
        <section aria-labelledby="su-does">
          <h2 id="su-does" className={title}>What she does</h2>
          <p className={lead}>Choose what she may do on a call. Each change is saved as you make it, and you can change any of it later.</p>
          <div className="mt-6"><DoesPart state={state} /></div>
          {nav(forward('Continue', next))}
        </section>
      )}

      {step === 'sounds' && (
        <section aria-labelledby="su-sounds">
          <h2 id="su-sounds" className={title}>How she sounds</h2>
          <p className={lead}>Pick her voice and her pace, and write her opening line if you want one.</p>
          <div className="mt-6"><SoundsPart state={state} /></div>
          {nav(forward('Continue', next))}
        </section>
      )}

      {step === 'try' && (
        <section aria-labelledby="su-try">
          <h2 id="su-try" className={title}>Try her</h2>
          <p className={lead}>Call her as a customer would. Ask what a job costs, ask something from your documents, ask for a visit. It is the best way to hear what your customers will hear.</p>
          <div className="mt-6"><TryPart state={state} businessName={businessName} /></div>
          {nav(
            <>
              {!page.tried && <button type="button" className={quiet} disabled={busy} onClick={next} data-testid="setup-skip">Skip for now</button>}
              {forward('Continue', next)}
            </>
          )}
        </section>
      )}

      {step === 'on' && (
        <section aria-labelledby="su-on">
          <h2 id="su-on" className={title}>Switch her on</h2>
          <p className={lead}>From now on your customers can talk to her. She stays on until you switch her off, which you can do at any time from her settings.</p>
          <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-text-primary">
            <li>{k.counts.used > 0 ? `She knows ${k.counts.used} ${k.counts.used === 1 ? 'fact' : 'facts'} you confirmed` : 'She works from your services and your price list'}{k.lookUp.chars > 0 ? ', and can look things up in what you gave her.' : '.'}</li>
            <li>You have {Math.max(0, page.minutes.limitMinutes - page.minutes.usedMinutes)} minutes of calls{page.minutes.per === 'month' ? ' this month' : ''}.</li>
            <li>After each call you get her notes by email.</li>
          </ul>
          {nav(<button type="button" className={main} disabled={busy} onClick={switchOn} data-testid="setup-switch-on">Switch her on</button>)}
        </section>
      )}
    </div>
  )
}
