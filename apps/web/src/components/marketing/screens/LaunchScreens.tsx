'use client'

import { useEffect, useState } from 'react'
import { getRegion, type CalendarWindow, type QuoteTimesResponse } from '@qolumns/shared'
import { useVisitorRegion } from '@/components/marketing/useVisitorRegion'
import { TimePicker } from '@/components/calendar/TimePicker'
import { Choices } from '@/components/embed/StartScreen'
import { START_LINE, type StartChoice } from '@/lib/start-screen'

/**
 * T-217: the two pictures of the launched sections, each the PRODUCT'S OWN component at its true
 * size (Docs/design/system.md, Imagery): the start screen's choices as a business's visitor sees
 * them, and the time picker a customer picks an arrival time from. They say the real screens' own
 * words because they are the real screens. Neither does anything when pressed here: a picture is
 * described by the sentence its section gives a screen reader, and is hidden from it.
 */

/** A picture is not pressed: the browser is told so on the element itself (set this way so it is written the same in every React) */
const still = (el: HTMLDivElement | null) => el?.setAttribute('inert', '')

const frame = 'mx-auto w-full max-w-md overflow-hidden rounded-3xl border border-border bg-white shadow-warm-lg'

export function StartScreenPicture({ businessName, choices, className = '' }: { businessName: string; choices: StartChoice[]; className?: string }) {
  return (
    <div className={`${frame} ${className}`} aria-hidden="true" data-testid="launch-picture-start" ref={still}>
      <div className="p-4 sm:p-6">
        <div className="mb-5 text-center">
          <p className="font-display text-xl font-extrabold leading-tight text-text-primary">{businessName}</p>
          <p className="mt-1.5 text-base text-text-secondary">{START_LINE}</p>
        </div>
        <Choices start={{ choices }} onChoose={() => undefined} />
      </div>
    </div>
  )
}

/** Three free arrival times on the next working days, made when the page is open (a date written into the page would go stale) */
function sampleTimes(now: Date, locale: string): QuoteTimesResponse {
  const day = (offset: number) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset))
    return d
  }
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  const window = (d: Date, hour: number): CalendarWindow => {
    const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour))
    const end = new Date(start.getTime() + 2 * 3_600_000)
    return { start: start.toISOString(), end: end.toISOString(), busyUntil: end.toISOString() }
  }
  // the next two days that are not a weekend
  const days: Date[] = []
  for (let offset = 1; days.length < 2; offset++) if (![0, 6].includes(day(offset).getUTCDay())) days.push(day(offset))
  return {
    timeZone: 'UTC',
    zone: 'your local time',
    locale,
    about: 'about 2 hours',
    days: [
      { date: iso(days[0]!), windows: [window(days[0]!, 8), window(days[0]!, 10)] },
      { date: iso(days[1]!), windows: [window(days[1]!, 8)] },
    ],
    from: iso(days[0]!),
    to: iso(day(28)),
  }
}

export function PickTimePicture({ className = '' }: { className?: string }) {
  const [times, setTimes] = useState<QuoteTimesResponse | null>(null)
  const [picked, setPicked] = useState<CalendarWindow | null>(null)
  // T-220: the days are written the visitor's own market's way ("Tuesday 1 December" or "Tuesday, December 1")
  const locale = getRegion(useVisitorRegion()).locale
  useEffect(() => {
    const sample = sampleTimes(new Date(), locale)
    setTimes(sample)
    setPicked(sample.days[0]!.windows[0]!)
  }, [locale])
  return (
    <div className={`${frame} min-h-[22rem] p-4 sm:p-6 ${className}`} aria-hidden="true" data-testid="launch-picture-times" ref={still}>
      {times && <TimePicker times={times} value={picked} onChange={() => undefined} />}
    </div>
  )
}
