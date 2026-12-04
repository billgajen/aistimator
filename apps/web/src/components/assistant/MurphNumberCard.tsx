'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ASSISTANT_MENU_LABEL, ASSISTANT_NAME, phoneDisplay } from '@qolumns/shared'

/**
 * T-229 (B3): the business's Murph number on Get it live, to copy and give out as its business
 * number (on its website, its van, its cards). Shown only to a business that has one.
 */
export function MurphNumberCard({ number }: { number: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <section className="rounded-xl bg-white p-6 shadow-warm-md" aria-labelledby="murph-number-title" data-testid="live-murph-number">
      <h2 id="murph-number-title" className="font-display text-lg font-bold text-text-primary">Your {ASSISTANT_NAME} number</h2>
      <p className="mt-1 text-sm text-text-secondary">Customers who call it reach you or {ASSISTANT_NAME}, the way you chose in {ASSISTANT_MENU_LABEL} › Phone. Use it as your business number if you have none.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <span className="figure text-2xl font-bold text-text-primary">{phoneDisplay(number)}</span>
        <button
          type="button"
          className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-field bg-white px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface"
          onClick={() => {
            void navigator.clipboard?.writeText(phoneDisplay(number)).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 2000)
            })
          }}
          data-testid="live-murph-copy"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
        <Link href="/app/assistant?tab=phone" className="text-sm font-semibold text-primary underline underline-offset-2">Phone settings</Link>
      </div>
    </section>
  )
}
