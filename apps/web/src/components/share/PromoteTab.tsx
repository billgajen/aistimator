'use client'

import Link from 'next/link'
import { useState } from 'react'
import { buildShareTexts, whatsAppSendMessage, whatsAppShareUrl } from '@/lib/share-texts'
import { useCopy } from './useCopy'
import { QrCode } from './QrCode'

/**
 * T-227: "Promote": the places a small business's customers already look, each with one tap to copy.
 * A tick shows what has been done on this visit (nothing is stored).
 */
export function PromoteTab(props: { businessName: string; link: string; region?: string | null; slug: string; whatsappMark: string }) {
  const { copy, copiedId } = useCopy()
  const [done, setDone] = useState<Record<string, boolean>>({})
  const tick = (id: string) => setDone((d) => ({ ...d, [id]: true }))
  const texts = buildShareTexts(props).filter((t) => t.id !== 'text_reply')
  const waText = whatsAppSendMessage(props)

  const row = (id: string, title: string, hint: string, body: React.ReactNode, action: React.ReactNode) => (
    <li key={id} className="rounded-xl border border-border bg-background p-4" data-testid={`promote-${id}`}>
      <div className="flex items-start gap-3">
        <span
          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${done[id] ? 'border-primary bg-primary text-on-primary' : 'border-field'}`}
          aria-label={done[id] ? 'Done' : 'Not done yet'}
          role="img"
        >
          {done[id] && (
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-text-primary">{title}</h3>
              <p className="mt-0.5 text-xs text-text-muted">{hint}</p>
            </div>
            <div className="shrink-0">{action}</div>
          </div>
          {body}
        </div>
      </div>
    </li>
  )

  const copyBtn = (id: string, text: string) => (
    <button
      type="button"
      onClick={async () => {
        if (await copy(id, text)) tick(id)
      }}
      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border bg-surface px-3 py-1.5 text-sm font-semibold text-text-primary hover:bg-background"
    >
      {copiedId === id ? 'Copied' : 'Copy'}
    </button>
  )

  return (
    <section className="rounded-xl bg-surface p-6 shadow-warm">
      <h2 className="text-lg font-medium text-text-primary">Put your link where customers find you</h2>
      <p className="mt-1 text-sm text-text-muted">Each takes a minute. Copy, paste, done.</p>
      <ul className="mt-4 space-y-3">
        {texts.map((t) =>
          row(t.id, t.label, t.hint, <p className="mt-2 whitespace-pre-line break-words text-sm text-text-secondary" data-testid={`share-text-${t.id}`}>{t.text}</p>, copyBtn(t.id, t.text))
        )}
        {row(
          'print',
          'Invoices, flyers and your van',
          'Print the QR code. Customers point their phone camera at it and land on your quote page.',
          <div className="mt-3" onClickCapture={() => tick('print')}>
            <QrCode value={props.link} fileName={`${props.slug}-quote-qr.png`} />
          </div>,
          null
        )}
        {row(
          'whatsapp',
          'WhatsApp',
          'Send your link in any chat. The message is ready; you pick who gets it.',
          <>
            <p className="mt-2 break-words text-sm text-text-secondary" data-testid="whatsapp-message">{waText}</p>
            <p className="mt-2 text-xs text-text-muted" data-testid="whatsapp-quoting-mark">
              Quotes inside WhatsApp: <span className="font-semibold text-text-secondary">{props.whatsappMark}</span>.{' '}
              <Link href="/app/whatsapp" className="font-semibold text-primary underline underline-offset-2">
                More
              </Link>
            </p>
          </>,
          <a
            href={whatsAppShareUrl(waText)}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="send-on-whatsapp"
            onClick={() => {
              tick('whatsapp')
              fetch('/api/tenant/share-event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event: 'shared' }) }).catch(() => undefined)
            }}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary hover:bg-primary-hover"
          >
            Send on WhatsApp
          </a>
        )}
      </ul>
    </section>
  )
}
