import { ASSISTANT_NAME } from '@qolumns/shared'

/**
 * T-230: "How it works", four steps lit in turn (CSS only: `.phone-flow-step` in globals.css). Under
 * reduced motion all four stand still and lit. The words say what really happens: the business gets
 * the call's notes by email and on the phone app, never a text message.
 */
const STEPS = [
  { title: 'A customer calls your number', icon: 'M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.6a1 1 0 0 1-.25 1z' },
  { title: "You're on a job, asleep or away", icon: 'M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z' },
  { title: `The call goes to ${ASSISTANT_NAME}: she quotes from your prices and books the visit`, icon: 'M12 2a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3zm7 9a7 7 0 0 1-14 0m7 7v4' },
  { title: 'You get the details by email and on your phone', icon: 'M4 5h16v12H7l-3 3zM8 10h8M8 13h5' },
]

export function HowItWorks({ title = 'How it works' }: { title?: string }) {
  return (
    <div data-testid="phone-how">
      {title && <p className="text-sm font-semibold text-text-primary">{title}</p>}
      <ol className="mt-3 grid gap-2 sm:grid-cols-4" aria-label="How it works">
        {STEPS.map((step, i) => (
          <li key={step.title} className="phone-flow-step relative flex items-start gap-3 rounded-xl bg-mist px-3 py-3 sm:flex-col sm:gap-2" style={{ ['--step' as string]: i }}>
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-primary" aria-hidden="true">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d={step.icon} />
              </svg>
            </span>
            <span className="text-sm text-text-primary">
              <span className="figure mr-1 text-xs text-text-muted">{i + 1}</span>
              {step.title}
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}
