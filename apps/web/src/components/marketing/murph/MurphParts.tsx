import { ASSISTANT_NAME, formatMoney } from '@qolumns/shared'
import { promiseOf } from '@/lib/assistant/handover'
import { defaultWorkingHours } from '@/lib/assistant/working-hours'
import { MURPH_JOBS, murphSampleGreeting } from '@/lib/marketing/murph-copy'
import { AppPhone } from '@/components/marketing/screens/AppScreens'

/**
 * T-219: the still parts of the site's pages about the assistant. Nothing here is typed twice:
 * the sample notes are made by the product's own handover rules (the line a business reads, what
 * she did, what the customer was told), from the site's own example job at its template's prices.
 */

/** The site's example, as these pictures need it */
export interface MurphExample {
  businessName: string
  customerName: string
  serviceName: string
  question: string
  answer: string
  total: number
}

const MARKS: Record<(typeof MURPH_JOBS)[number]['id'], React.ReactNode> = {
  prices: <path d="M4 12.5 12.5 4H20v7.5L11.5 20 4 12.5Zm11.5-5.25a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z" />,
  answers: <path d="M5 5h14v10h-7l-4 4v-4H5V5Zm4 4h6m-6 3h4" />,
  books: <path d="M5 6h14v13H5V6Zm0 4h14M9 4v4m6-4v4m-5.5 6 1.75 1.75L14.5 12" />,
  passes: <path d="M4 12h12m-4-4 4 4-4 4m8-9v10" />,
}

/** The four things she does. `deep`: her own page, with a few lines on each. */
export function MurphCards({ deep = false }: { deep?: boolean }) {
  return (
    <ul className={`grid gap-4 sm:grid-cols-2 ${deep ? '' : 'lg:grid-cols-4'}`} data-testid="murph-cards">
      {MURPH_JOBS.map((job) => (
        <li key={job.id} className="rounded-3xl border border-border bg-white p-6 shadow-warm" data-testid="murph-card" data-job={job.id}>
          <svg viewBox="0 0 24 24" className="h-8 w-8 text-primary" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {MARKS[job.id]}
          </svg>
          <h3 className="mt-4 font-display text-xl font-bold text-text-primary">{job.title}</h3>
          <p className="mt-1.5 text-text-secondary">{job.text}</p>
          {deep && <p className="mt-3 text-sm leading-relaxed text-text-secondary">{job.more}</p>}
        </li>
      ))}
    </ul>
  )
}

/** A Tuesday morning in working hours: the written sample call's promise is the one a caller would be given then */
const SAMPLE_NOW = new Date('2026-12-01T15:00:00Z')
const SAMPLE_ZONE = 'America/New_York'
const SAMPLE_ABOUT = 'when the work can start'

// (T-220: the sample of what a business is sent is in SampleNotes.tsx: it follows the visitor's market, so it is the page's own)

/** A call as it is written down: shown when the live demo cannot start (a busy day, a limit, no microphone) */
export function SampleCall({ example, heading, line }: { example: MurphExample; heading: string; line: string }) {
  const price = formatMoney(example.total, 'USD', 'en-US')
  const said: Array<['her' | 'caller', string]> = [
    ['her', murphSampleGreeting(example.businessName)],
    ['caller', `Hi. I'd like a price for ${example.serviceName.toLowerCase()}.`],
    ['her', `Of course. ${example.question}`],
    ['caller', example.answer],
    ['her', `Thank you. As an estimate, that comes to ${price}, which we'll confirm. Shall I email it to you?`],
    ['caller', `Yes please. And can someone call me about ${SAMPLE_ABOUT}?`],
    ['her', `It's on its way. ${promiseOf({ kind: 'call_back', urgency: 'today', business: example.businessName, hours: defaultWorkingHours(SAMPLE_ZONE), now: SAMPLE_NOW })}`],
  ]
  return (
    <div className="rounded-3xl border border-border bg-white p-5 shadow-warm sm:p-6" data-testid="murph-sample-call">
      <h3 className="font-display text-lg font-bold text-text-primary">{heading}</h3>
      <p className="mt-1 text-sm text-text-secondary">{line}</p>
      <dl className="mt-4 space-y-2.5 text-sm">
        {said.map(([who, text], i) => (
          <div key={i} className="grid grid-cols-[4.5rem,1fr] gap-3">
            <dt className="text-text-muted">{who === 'her' ? ASSISTANT_NAME : 'Caller'}</dt>
            <dd className="text-text-primary">{text}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** A call on a phone, for "Add it anywhere": her name, the business, and the two buttons. A picture: nothing in it can be pressed. */
export function CallScreenPicture({ businessName }: { businessName: string }) {
  return (
    <AppPhone className="h-full">
      <div className="flex h-full flex-col px-4 pb-5 pt-4">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-mint font-display text-lg font-bold text-primary">{ASSISTANT_NAME.charAt(0)}</span>
          <span className="min-w-0">
            <span className="block font-display text-base font-bold text-text-primary">{ASSISTANT_NAME}</span>
            <span className="block truncate text-xs text-text-secondary">{businessName}</span>
          </span>
        </div>
        <div className="mt-6 flex items-center gap-2">
          <span className="flex h-7 items-center gap-1">
            <span className="block h-3 w-1.5 rounded-full bg-primary" />
            <span className="block h-7 w-1.5 rounded-full bg-primary" />
            <span className="block h-4 w-1.5 rounded-full bg-primary" />
          </span>
          <span className="text-xs font-semibold text-text-primary">{ASSISTANT_NAME} is speaking</span>
        </div>
        <div className="mt-5 rounded-xl border border-border bg-white p-3">
          <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-text-muted">Free times for a visit</span>
          <span className="mt-2 block rounded-lg border border-field px-3 py-2 text-xs font-semibold text-text-primary">Tuesday, 9 to 11 am</span>
          <span className="mt-1.5 block rounded-lg border border-field px-3 py-2 text-xs font-semibold text-text-primary">Wednesday, 1 to 3 pm</span>
        </div>
        <div className="mt-auto grid grid-cols-2 gap-2">
          <span className="rounded-xl border border-field bg-white py-2.5 text-center text-xs font-semibold text-text-primary">Mute</span>
          <span className="rounded-xl bg-danger py-2.5 text-center text-xs font-semibold text-white">End call</span>
        </div>
      </div>
    </AppPhone>
  )
}
