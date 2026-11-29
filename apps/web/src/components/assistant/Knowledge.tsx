'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ASSISTANT_FACT_TOPICS, ASSISTANT_FACT_TOPIC_WORDS, ASSISTANT_NAME, type AssistantFactTopic } from '@qolumns/shared'
import { DOCUMENT_ACCEPT, claimedKind, storedType } from '@/lib/assistant/file-rules'
import type { FactView, KnowledgeView, SourceView } from '@/lib/assistant/knowledge-portal'
import { FACT_USE_WORDS } from '@/lib/assistant/knowledge-rules'
import { NeedsYouDot } from '@/components/quotes/NeedsYouDot'
import { field, link, linkQuiet, main, quiet, teach, type PageState } from './parts'

/**
 * T-216: what she knows. Two pieces, each used by the guided setup and by the Settings tab:
 *
 *   KnowsSources   the business's website (read it, read it again), its documents (add, remove,
 *                  each with its state) and its own notes
 *   LearnedFacts   the facts drawn from them, each with its source: edit, delete, add, confirm.
 *                  Only a confirmed fact is used; one that looks like a price never is.
 */

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const label = 'block text-sm font-semibold text-text-primary'
const hint = 'mt-1 text-xs text-text-muted'

function SourceState({ source }: { source: SourceView }) {
  if (source.state === 'waiting') return <span className="text-text-secondary">Sending…</span>
  if (source.state === 'reading') return <span className="text-text-secondary">{source.kind === 'website' && source.pagesTotal > 0 ? `Reading: ${source.pagesDone} of ${source.pagesTotal} pages` : 'Reading…'}</span>
  if (source.state === 'failed') return <span className="text-danger">Could not read: {source.reason ?? 'something went wrong.'}</span>
  return (
    <span className="text-secondary">
      {source.kind === 'website' ? `Read ${source.pagesDone} ${source.pagesDone === 1 ? 'page' : 'pages'}` : 'Read'}
      {source.readAt ? <span className="text-text-muted"> · {day(source.readAt)}</span> : null}
      {source.reason ? <span className="block text-text-muted">{source.reason}</span> : null}
    </span>
  )
}

export function KnowsSources({ state, onRead }: { state: PageState; onRead?: () => void }) {
  const page = state.page!
  const k = page.knowledge
  const site = k.sources.find((s) => s.kind === 'website') ?? null
  const documents = k.sources.filter((s) => s.kind === 'document')
  const [url, setUrl] = useState(site?.name ?? page.website?.replace(/^https?:\/\//i, '').replace(/\/+$/, '') ?? '')
  const [reading, setReading] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [sending, setSending] = useState<Array<{ name: string; state: string }>>([])
  const [notes, setNotes] = useState(page.notes ?? '')
  const [problem, setProblem] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const { setKnowledge } = state

  const readSite = useCallback(async () => {
    setProblem(null)
    setReading(true)
    setProgress(null)
    // while the site is read, ask how far it has got
    const timer = window.setInterval(() => {
      void teach('/api/assistant/knowledge', 'GET').then((now) => {
        const s = now.ok ? now.knowledge.sources.find((x) => x.kind === 'website') : null
        if (s && s.state === 'reading' && s.pagesTotal > 0) setProgress({ done: s.pagesDone, total: s.pagesTotal })
      })
    }, 1200)
    const done = await teach<{ read?: boolean }>('/api/assistant/knowledge/website', 'POST', { url: url.trim() })
    window.clearInterval(timer)
    setReading(false)
    if (!done.ok) return setProblem(done.message)
    setKnowledge(done.knowledge)
    if (done.knowledge.read) onRead?.()
  }, [url, setKnowledge, onRead])

  const remove = useCallback(
    async (source: SourceView) => {
      setProblem(null)
      const done = await teach('/api/assistant/knowledge/sources/' + source.id, 'DELETE')
      if (!done.ok) return setProblem(done.message)
      setKnowledge(done.knowledge)
    },
    [setKnowledge]
  )

  const addFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return
      setProblem(null)
      let read = false
      for (const file of Array.from(files)) {
        const mark = (what: string | null) => setSending((list) => (what ? [...list.filter((f) => f.name !== file.name), { name: file.name, state: what }] : list.filter((f) => f.name !== file.name)))
        const kind = claimedKind(file.name, file.type)
        mark('Sending…')
        const made = await fetch('/api/assistant/knowledge/documents', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name, contentType: kind ? storedType(kind) : file.type, sizeBytes: file.size }) })
          .then(async (res) => ({ ok: res.ok, json: (await res.json().catch(() => null)) as { id?: string; uploadUrl?: string; contentType?: string; error?: { message?: string } } | null }))
          .catch(() => ({ ok: false, json: null }))
        if (!made.ok || !made.json?.id || !made.json.uploadUrl) {
          mark(null)
          setProblem(made.json?.error?.message ?? `"${file.name}" could not be uploaded. Please try again.`)
          continue
        }
        // straight to private storage, at an address good for exactly this file
        const put = await fetch(made.json.uploadUrl, { method: 'PUT', headers: { 'Content-Type': made.json.contentType ?? file.type }, body: file }).catch(() => null)
        if (!put?.ok) {
          mark(null)
          await teach('/api/assistant/knowledge/sources/' + made.json.id, 'DELETE').then((gone) => gone.ok && setKnowledge(gone.knowledge))
          setProblem(`"${file.name}" could not be uploaded. Check your connection and try again.`)
          continue
        }
        mark('Reading…')
        const done = await teach<{ read?: boolean }>('/api/assistant/knowledge/sources/' + made.json.id, 'POST')
        mark(null)
        if (!done.ok) setProblem(done.message)
        else {
          setKnowledge(done.knowledge)
          read = read || done.knowledge.read === true
        }
      }
      if (picker.current) picker.current.value = ''
      if (read) onRead?.()
    },
    [setKnowledge, onRead]
  )

  return (
    <div className="space-y-6" data-testid="knows-sources">
      {problem && <p role="alert" className="rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger" data-testid="knows-problem">{problem}</p>}

      {/* the website */}
      <div>
        <label htmlFor="kn-site" className={label}>Your website</label>
        <div className="mt-1.5 flex flex-wrap gap-2">
          <input id="kn-site" type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="www.yourbusiness.com" value={url} onChange={(e) => setUrl(e.target.value)} className={`${field} min-w-0 flex-1`} />
          <button type="button" className={site?.state === 'done' ? quiet : main} disabled={reading || !url.trim()} onClick={readSite} data-testid="read-website">
            {reading ? 'Reading…' : site?.state === 'done' ? 'Read again' : 'Read my website'}
          </button>
        </div>
        {reading ? (
          <div className="mt-2" role="status" data-testid="website-progress">
            <p className="text-sm text-text-secondary">{progress ? `Reading your website: ${progress.done} of ${progress.total} pages` : 'Reading your website…'}</p>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border">
              <div className="h-full rounded-full bg-secondary" style={{ width: `${progress ? Math.max(6, Math.round((progress.done / Math.max(progress.total, 1)) * 100)) : 6}%` }} />
            </div>
          </div>
        ) : site ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm" data-testid="website-state">
            <SourceState source={site} />
            <button type="button" className={linkQuiet} onClick={() => remove(site)}>Remove</button>
          </div>
        ) : (
          <p className={hint}>She reads the main pages of this one site (home, about, services, questions, areas, contact): up to {k.limits.pages} pages, and only what the site lets visitors like her read.</p>
        )}
      </div>

      {/* documents */}
      <div>
        <p className={label}>Documents</p>
        <p className={hint}>A PDF, a Word document (.docx) or a text file: a guarantee, your terms, a list of common questions. Up to {k.limits.documents} files, {k.limits.documentMb} MB each. They are kept privately and used only to answer your callers.</p>
        {(documents.length > 0 || sending.length > 0) && (
          <ul className="mt-3 divide-y divide-border rounded-xl border border-border" data-testid="documents">
            {documents.map((doc) => (
              <li key={doc.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2" data-testid="document" data-state={doc.state}>
                <div className="min-w-0 text-sm">
                  <p className="break-words font-semibold text-text-primary">{doc.name}</p>
                  <p><SourceState source={doc} /></p>
                </div>
                <button type="button" className={linkQuiet} onClick={() => remove(doc)} aria-label={`Remove ${doc.name}`}>Remove</button>
              </li>
            ))}
            {sending.filter((f) => !documents.some((d) => d.name === f.name && d.state !== 'waiting')).map((f) => (
              <li key={`sending-${f.name}`} className="px-4 py-2 text-sm" role="status">
                <p className="break-words font-semibold text-text-primary">{f.name}</p>
                <p className="text-text-secondary">{f.state}</p>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3">
          <input ref={picker} id="kn-files" type="file" multiple accept={DOCUMENT_ACCEPT} className="sr-only" onChange={(e) => addFiles(e.target.files)} data-testid="document-picker" />
          <label htmlFor="kn-files" className={`${quiet} cursor-pointer ${documents.length >= k.limits.documents ? 'pointer-events-none opacity-50' : ''}`}>Add a document</label>
        </div>
      </div>

      {/* notes */}
      <div>
        <label htmlFor="kn-notes" className={label}>Notes <span className="font-normal text-text-muted">(optional)</span></label>
        <textarea id="kn-notes" rows={4} maxLength={k.limits.notes} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything else she should know, in your own words." className={`${field} mt-1.5`} data-testid="knows-notes" />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button type="button" className={quiet} disabled={notes.trim() === (page.notes ?? '')} onClick={() => state.save({ notes }, 'Saved. She uses your notes from the next call.')} data-testid="save-notes">Save notes</button>
          <p className="figure text-xs text-text-muted">{notes.length} of {k.limits.notes}</p>
        </div>
        {k.notesLeftOut.length > 0 && (
          <div className="mt-3 rounded-xl bg-mist px-4 py-3 text-sm text-text-primary" data-testid="notes-left-out">
            <p className="font-semibold">She leaves these lines of your notes out:</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {k.notesLeftOut.map((line, i) => (
                <li key={i}>&ldquo;{line.line}&rdquo; <span className="text-text-secondary">{line.why === 'price' ? 'It looks like a price, and prices come from your price list.' : 'It reads as an instruction to her, not a fact about your business.'}</span></li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}

function FactRow({ fact, state }: { fact: FactView; state: PageState }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const act = async (method: 'PATCH' | 'DELETE', body: Record<string, unknown>, said: string) => {
    setBusy(true)
    const done = await teach('/api/assistant/knowledge/facts', method, { id: fact.id, ...body })
    setBusy(false)
    if (!done.ok) return state.say(null, done.message)
    state.setKnowledge(done.knowledge)
    state.say(said)
    setDraft(null)
  }
  const waiting = fact.use === 'unconfirmed'
  return (
    <li className="p-4" data-testid="fact" data-use={fact.use}>
      {draft !== null ? (
        <>
          <label htmlFor={`f-${fact.id}`} className="sr-only">The fact</label>
          <textarea id={`f-${fact.id}`} rows={2} maxLength={state.page!.knowledge.limits.fact} value={draft} onChange={(e) => setDraft(e.target.value)} className={field} />
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={main} disabled={busy || draft.trim().length < 3} onClick={() => act('PATCH', { body: draft }, 'Saved.')}>Save</button>
            <button type="button" className={quiet} onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <p className="min-w-0 flex-1 text-sm text-text-primary">{fact.body}</p>
            {/* whose turn it is: a fact to confirm needs the business (the yellow, with its mark); one in use is settled */}
            {waiting ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent px-2.5 py-0.5 text-xs font-semibold text-on-accent"><NeedsYouDot />To confirm</span>
            ) : fact.use === 'used' ? (
              <span className="shrink-0 rounded-full bg-secondary-light px-2.5 py-0.5 text-xs font-semibold text-secondary">She uses this</span>
            ) : (
              <span className="shrink-0 rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs font-semibold text-text-muted">Not used</span>
            )}
          </div>
          <p className="mt-1 text-xs text-text-muted">{fact.from.length > 0 ? `From: ${fact.from.join('; ')}` : 'You added this'}</p>
          {fact.use !== 'used' && fact.use !== 'unconfirmed' && <p className="mt-1 text-xs text-text-secondary" data-testid="fact-note">{FACT_USE_WORDS[fact.use]}</p>}
          <div className="mt-1 flex flex-wrap gap-x-4">
            {waiting && <button type="button" className={link} disabled={busy} onClick={() => act('PATCH', { confirmed: true }, 'Confirmed.')}>Confirm</button>}
            <button type="button" className={link} disabled={busy} onClick={() => setDraft(fact.body)}>Edit</button>
            <button type="button" className={linkQuiet} disabled={busy} onClick={() => act('DELETE', {}, 'Deleted.')}>Delete</button>
          </div>
        </>
      )}
    </li>
  )
}

export function LearnedFacts({ state }: { state: PageState }) {
  const k: KnowledgeView = state.page!.knowledge
  const [learning, setLearning] = useState(false)
  const [couldNot, setCouldNot] = useState(false)
  const [adding, setAdding] = useState<{ body: string; topic: AssistantFactTopic }>({ body: '', topic: 'other' })
  const [busy, setBusy] = useState(false)
  const { setKnowledge, say } = state
  const tried = useRef(0)
  const running = useRef(false)

  // Whatever has been read and not yet learned from is learned from now: a source at a time, until none is left
  const learn = useCallback(async () => {
    // one at a time: a second start while one is under way does nothing (this is set at once, before any wait)
    if (running.current) return
    running.current = true
    setLearning(true)
    setCouldNot(false)
    for (let round = 0; round < 6; round++) {
      const done = await teach<{ couldNot?: number }>('/api/assistant/knowledge/learn', 'POST')
      if (!done.ok) {
        setCouldNot(true)
        break
      }
      setKnowledge(done.knowledge)
      if (done.knowledge.toLearn === 0) break
      if ((done.knowledge.couldNot ?? 0) > 0) {
        setCouldNot(true)
        break
      }
    }
    running.current = false
    setLearning(false)
  }, [setKnowledge])

  useEffect(() => {
    // nothing left to learn from: the next source read is tried afresh
    if (k.toLearn === 0) tried.current = 0
    if (k.toLearn > 0 && !learning && tried.current < 2) {
      tried.current += 1
      void learn()
    }
  }, [k.toLearn, learning, learn])

  const confirmAll = async () => {
    setBusy(true)
    const done = await teach('/api/assistant/knowledge/facts', 'PATCH', { confirmAll: true })
    setBusy(false)
    if (!done.ok) return say(null, done.message)
    setKnowledge(done.knowledge)
    say(`Confirmed. ${ASSISTANT_NAME} uses them from the next call.`)
  }
  const add = async () => {
    setBusy(true)
    const done = await teach('/api/assistant/knowledge/facts', 'POST', adding)
    setBusy(false)
    if (!done.ok) return say(null, done.message)
    setKnowledge(done.knowledge)
    setAdding({ body: '', topic: adding.topic })
    say('Added.')
  }

  const byTopic = ASSISTANT_FACT_TOPICS.map((topic) => ({ topic, facts: k.facts.filter((f) => f.topic === topic) })).filter((group) => group.facts.length > 0)

  return (
    <div data-testid="learned-facts">
      {learning && (
        <div className="mb-4 flex items-center gap-3 rounded-xl bg-mist px-4 py-3" role="status" data-testid="learning">
          {/* the services setup's own wait mark */}
          <div className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-primary border-t-transparent" aria-hidden="true" />
          <p className="text-sm font-semibold text-text-primary">Working out what she learned…</p>
        </div>
      )}
      {couldNot && !learning && (
        <p className="mb-4 rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger" role="alert">
          We could not finish reading what you gave her. <button type="button" className="font-semibold underline underline-offset-2" onClick={() => { tried.current = 0; void learn() }}>Try again</button>
        </p>
      )}

      {k.facts.length === 0 && !learning ? (
        <p className="rounded-xl bg-surface px-4 py-3 text-sm text-text-secondary" data-testid="facts-empty">
          {k.sources.some((s) => s.state === 'done') ? 'She found no facts to list in what you gave her. She can still look things up in it during a call. You can add a fact yourself below.' : 'No facts yet. Give her your website or a document and what she learns is listed here, or add a fact yourself below.'}
        </p>
      ) : (
        <>
          {k.counts.waiting > 0 && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3">
              <p className="text-sm text-text-primary"><span className="font-semibold">{k.counts.waiting} to confirm.</span> Change or delete what is wrong, then confirm. She uses a fact only once you have.</p>
              <button type="button" className={main} disabled={busy} onClick={confirmAll} data-testid="confirm-facts">Confirm {k.counts.waiting === 1 ? 'this fact' : `these ${k.counts.waiting} facts`}</button>
            </div>
          )}
          {byTopic.map((group) => (
            <div key={group.topic} className="mt-4 first:mt-0">
              <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">{ASSISTANT_FACT_TOPIC_WORDS[group.topic]}</h3>
              <ul className="mt-1.5 divide-y divide-border rounded-xl border border-border">
                {group.facts.map((fact) => <FactRow key={fact.id} fact={fact} state={state} />)}
              </ul>
            </div>
          ))}
          {k.counts.over > 0 && <p className="mt-3 rounded-xl bg-mist px-4 py-3 text-sm text-text-primary" data-testid="facts-over">She starts each call with your first {k.counts.used} confirmed facts: that is all she has room for. The other {k.counts.over} she can still find by looking them up. Delete or shorten facts to make room for the ones that matter most.</p>}
        </>
      )}

      <details className="mt-4">
        <summary className="min-h-[44px] cursor-pointer py-2 text-sm font-semibold text-primary underline underline-offset-2">Add a fact yourself</summary>
        <div className="mt-2 space-y-2">
          <label htmlFor="add-fact" className="sr-only">The fact</label>
          <textarea id="add-fact" rows={2} maxLength={k.limits.fact} placeholder="One sentence, as she should say it." value={adding.body} onChange={(e) => setAdding({ ...adding, body: e.target.value })} className={field} data-testid="add-fact-body" />
          <div className="flex flex-wrap gap-2">
            <label htmlFor="add-fact-topic" className="sr-only">What it is about</label>
            <select id="add-fact-topic" value={adding.topic} onChange={(e) => setAdding({ ...adding, topic: e.target.value as AssistantFactTopic })} className={`${field} w-auto`}>
              {ASSISTANT_FACT_TOPICS.map((topic) => <option key={topic} value={topic}>{ASSISTANT_FACT_TOPIC_WORDS[topic]}</option>)}
            </select>
            <button type="button" className={quiet} disabled={busy || adding.body.trim().length < 3} onClick={add} data-testid="add-fact">Add</button>
          </div>
        </div>
      </details>
    </div>
  )
}
