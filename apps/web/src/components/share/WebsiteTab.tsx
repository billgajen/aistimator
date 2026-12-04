'use client'

import { useState } from 'react'
import { EMBED_NAMES, PRODUCT_NAME } from '@qolumns/shared'
import { developerNotes, embedSnippet, examplePage, type WebsiteLook } from '@/lib/embed-snippet'
import { BUILDERS, builderSteps, webPersonMessage, type BuilderId } from '@/lib/website-builders'
import { useCopy } from './useCopy'
import { PasteLoop } from './PasteLoop'

const LOOKS: Array<{ id: WebsiteLook; title: string; line: string }> = [
  { id: 'floating', title: 'Floating button', line: 'A button in the corner of every page. It opens the form.' },
  { id: 'inline', title: 'Form on a page', line: 'The form sits inside a page, for example "Contact".' },
  { id: 'link', title: 'Simple button or link', line: 'No code. Your builder\'s own button opens your quote page.' },
]

/** A small picture of each look */
function LookPicture({ look }: { look: WebsiteLook }) {
  return (
    <div className="relative h-20 w-full overflow-hidden rounded-lg border border-border bg-white" aria-hidden="true">
      <div className="flex h-3 items-center gap-1 border-b border-border bg-background px-1.5">
        <span className="h-1 w-1 rounded-full bg-field" />
        <span className="h-1 w-1 rounded-full bg-field" />
        <span className="h-1 w-1 rounded-full bg-field" />
      </div>
      <div className="space-y-1 p-2">
        <div className="h-1.5 w-1/2 rounded-sm bg-border" />
        <div className="h-1.5 w-3/4 rounded-sm bg-border" />
        {look === 'inline' && (
          <div className="mt-1 space-y-1 rounded-sm border border-border p-1">
            <div className="h-1.5 w-full rounded-sm bg-mint" />
            <div className="h-1.5 w-2/3 rounded-sm bg-mint" />
          </div>
        )}
        {look === 'link' && <div className="mt-1.5 h-3 w-16 rounded-full bg-primary" />}
      </div>
      {look === 'floating' && <div className="absolute bottom-1.5 right-1.5 h-3 w-14 rounded-full bg-primary" />}
    </div>
  )
}

/** T-227: "Add to your website": pick a look, pick a builder, copy one piece of code. */
export function WebsiteTab(props: { appOrigin: string; tenantKey: string; businessName: string; link: string }) {
  const [look, setLook] = useState<WebsiteLook>('floating')
  const [builder, setBuilder] = useState<BuilderId>('wordpress')
  const { copy, copiedId } = useCopy()
  const code = embedSnippet({ appOrigin: props.appOrigin, tenantKey: props.tenantKey, placement: look, link: props.link })
  const message = webPersonMessage({ businessName: props.businessName, look, code, link: props.link })
  const steps = builderSteps(builder, look)
  const example = examplePage({ appOrigin: props.appOrigin, tenantKey: props.tenantKey, link: props.link, businessName: props.businessName })
  const dev = developerNotes(props.appOrigin)

  const copyButton = (id: string, text: string, label: string, main = false) => (
    <button
      type="button"
      onClick={() => copy(id, text, { shareEvent: false })}
      className={`inline-flex min-h-[44px] items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold ${main ? 'bg-primary text-on-primary hover:bg-primary-hover' : 'border border-border bg-background text-text-primary hover:bg-surface'}`}
      data-testid={`copy-${id}`}
    >
      {copiedId === id ? 'Copied' : label}
    </button>
  )

  return (
    <div className="space-y-6">
      <PasteLoop look={look} />

      <section className="rounded-xl bg-surface p-6 shadow-warm">
        <h2 className="text-lg font-medium text-text-primary">1. Pick how it looks</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="How it looks">
          {LOOKS.map((l) => (
            <button
              key={l.id}
              type="button"
              role="radio"
              aria-checked={look === l.id}
              onClick={() => setLook(l.id)}
              className={`rounded-xl border-2 p-3 text-left transition-colors ${look === l.id ? 'border-primary bg-mint/40' : 'border-border bg-background hover:border-field'}`}
              data-testid={`look-${l.id}`}
            >
              <LookPicture look={l.id} />
              <span className="mt-2 block text-sm font-semibold text-text-primary">{l.title}</span>
              <span className="mt-0.5 block text-xs text-text-muted">{l.line}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="rounded-xl bg-surface p-6 shadow-warm">
        <h2 className="text-lg font-medium text-text-primary">2. Pick your website builder</h2>
        <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Website builder">
          {BUILDERS.map((b) => (
            <button
              key={b.id}
              type="button"
              role="radio"
              aria-checked={builder === b.id}
              onClick={() => setBuilder(b.id)}
              className={`inline-flex min-h-[44px] items-center rounded-xl px-3 py-1.5 text-sm font-medium ${builder === b.id ? 'bg-mint text-primary' : 'bg-background text-text-secondary hover:bg-mist'}`}
              data-testid={`builder-${b.id}`}
            >
              {b.label}
            </button>
          ))}
        </div>

        {builder === 'someone' ? (
          <div className="mt-4">
            <p className="text-sm text-text-secondary">Send this to whoever looks after your website. It has everything they need.</p>
            <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-background p-4 text-sm text-text-primary" data-testid="web-person-message">{message}</pre>
            <div className="mt-3 flex flex-wrap gap-2">
              {copyButton('message', message, 'Copy message', true)}
              <a
                href={`mailto:?subject=${encodeURIComponent('Please add our quote form to the website')}&body=${encodeURIComponent(message.replace(/\n/g, '\r\n'))}`}
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border bg-background px-4 py-2 text-sm font-semibold text-text-primary hover:bg-surface"
                data-testid="web-person-mailto"
              >
                Send by email
              </a>
            </div>
          </div>
        ) : (
          <>
            <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-sm text-text-secondary" data-testid="builder-steps">
              {steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <h3 className="mt-5 text-sm font-semibold text-text-primary">{look === 'link' ? 'Your link' : 'Your code'}</h3>
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded-xl bg-text-primary p-4 text-sm text-background" data-testid="embed-code">{code}</pre>
            <div className="mt-3">{copyButton('embed', code, look === 'link' ? 'Copy link' : 'Copy code', true)}</div>
          </>
        )}
      </section>

      <details className="group rounded-xl bg-surface p-6 shadow-warm">
        <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-base font-medium text-text-primary">
          <Chevron /> See a full example page
        </summary>
        <p className="mt-3 text-sm text-text-muted">A whole small web page with your key, using all three ways at once. Save it as a .html file and open it to try.</p>
        <pre className="mt-3 max-h-96 overflow-auto rounded-xl bg-text-primary p-4 text-xs text-background" data-testid="example-page">{example}</pre>
        <div className="mt-3">{copyButton('example', example, 'Copy example page')}</div>
      </details>

      <details className="group rounded-xl bg-surface p-6 shadow-warm" data-testid="for-developers">
        <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-base font-medium text-text-primary">
          <Chevron /> For developers
        </summary>
        <div className="mt-3 space-y-4 text-sm text-text-secondary">
          <p>
            One script, <code className="text-text-primary">{EMBED_NAMES.appScript}</code>, for every placement. It is safe to load twice and works with async, defer, single-page apps and
            Google Tag Manager. The button sits in a closed shadow root and the form in a frame, so your CSS and ours never meet. A wrong key shows nothing (one console warning).
          </p>
          <table className="w-full text-left text-xs">
            <tbody>
              {dev.options.map(([name, what]) => (
                <tr key={name} className="border-t border-border align-top">
                  <td className="py-2 pr-3 font-mono text-text-primary">{name}</td>
                  <td className="py-2">{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div>
            <p className="font-semibold text-text-primary">Content-Security-Policy</p>
            <p className="mt-1">Allow our host in these three:</p>
            <code className="mt-1 block break-all rounded-lg bg-background p-2 text-xs text-text-primary">{dev.csp}</code>
          </div>
          <p>
            &quot;Powered by {PRODUCT_NAME}&quot; is drawn inside the form&apos;s frame and cannot be hidden from your page. Pro&apos;s unbranded setting removes it.
          </p>
          <p>
            Older code (<code>widget.js</code>, <code>data-mode=&quot;inline&quot;</code> with <code>data-container</code>) keeps working. The chat-style form:{' '}
            <code>data-display-mode=&quot;conversational&quot;</code>.
          </p>
        </div>
      </details>
    </div>
  )
}

function Chevron() {
  return (
    <svg className="h-4 w-4 text-text-muted transition-transform group-open:rotate-90" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
    </svg>
  )
}
