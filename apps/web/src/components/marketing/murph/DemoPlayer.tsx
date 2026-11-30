'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ASSISTANT_NAME, getRegion, type RegionCode } from '@qolumns/shared'
import { Card } from '@/components/assistant/CallCards'
import { useVisitorRegion } from '@/components/marketing/useVisitorRegion'
import { demoAt, demoCallFor, demoCardShown, type DemoCall, type DemoCard } from '@/lib/marketing/murph-demo'

/**
 * T-220: "Hear Murph take a call". A player for the site's ONE pre-made sample call: a sound
 * file, and the words and cards that go with each moment of it (lib/marketing/murph-demo). Nothing
 * is made when the page opens: no call, no model. The file itself is asked for only on Play.
 *
 *   - Play, Pause and Replay are buttons; the keyboard reaches all of them, and Space or Enter works
 *     on each as on any button.
 *   - The words appear line by line in time with the sound (captions, on by default), and the
 *     estimate, the free times, the booking and what is passed on come up as cards at their moments.
 *   - It works with the sound off: "Sound off" mutes it and the words and cards still go by. If the
 *     file cannot be played at all (a blocked or missing file), the same clock runs without it.
 *   - Reduced motion: nothing slides or fades in, and the words do not scroll by themselves in a
 *     way that animates. The whole call is also there to read, in a list under the player.
 *
 * The cards are the product's own (components/assistant/CallCards), as pictures: nothing to tap.
 */
export interface DemoPlayerWords {
  play: string
  pause: string
  replay: string
  captionsOn: string
  captionsOff: string
  soundOn: string
  soundOff: string
  /** The line under the controls before it has been played */
  before: string
  whole: string
  caller: string
  ended: string
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export function DemoPlayer({ calls, words, className = '' }: { calls: Partial<Record<RegionCode, DemoCall>>; words: DemoPlayerWords; className?: string }) {
  const region = useVisitorRegion()
  const call = demoCallFor(region, calls)
  const audio = useRef<HTMLAudioElement | null>(null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [started, setStarted] = useState(false)
  const [captions, setCaptions] = useState(true)
  const [sound, setSound] = useState(true)
  /** The file could not be played: the clock runs by itself, with no sound */
  const [silent, setSilent] = useState(false)
  const ownClock = useRef<{ from: number; at: number } | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const duration = call?.duration ?? 0

  // a visitor whose market has another recording: start again on that one
  useEffect(() => {
    audio.current?.pause()
    audio.current?.removeAttribute('src')
    setTime(0)
    setPlaying(false)
    setStarted(false)
    setSilent(false)
    ownClock.current = null
  }, [call?.audio])

  // the clock: the sound's own position while it plays, or this page's own when there is no sound to follow
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const tick = () => {
      const el = audio.current
      const t = silent || !el ? (ownClock.current ? ownClock.current.at + (performance.now() - ownClock.current.from) / 1000 : 0) : el.currentTime
      if (t >= duration) {
        setTime(duration)
        setPlaying(false)
        el?.pause()
        return
      }
      setTime(t)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, silent, duration])

  const runSilently = useCallback((from: number) => {
    setSilent(true)
    ownClock.current = { from: performance.now(), at: from }
    setPlaying(true)
  }, [])

  const play = useCallback(
    (from?: number) => {
      const el = audio.current
      const at = from ?? (time >= duration ? 0 : time)
      setStarted(true)
      if (from !== undefined || time >= duration) setTime(at)
      if (silent || !el) return runSilently(at)
      // the file is asked for here, on the press, and not before
      if (call && el.getAttribute('src') !== call.audio) el.src = call.audio
      el.muted = !sound
      try {
        el.currentTime = at
      } catch {
        // not loaded yet: it starts from the beginning, which is where a first Play is
      }
      el.play().then(
        () => setPlaying(true),
        // the browser would not play it (a blocked file, no sound device): the call still goes by, without sound
        () => runSilently(at)
      )
    },
    [time, duration, silent, sound, runSilently, call]
  )

  const pause = useCallback(() => {
    audio.current?.pause()
    if (ownClock.current) ownClock.current = { from: performance.now(), at: time }
    setPlaying(false)
  }, [time])

  // the newest line is kept in view inside the words' own box (never the page)
  // (until Play is pressed nothing of the call is shown: not its first line, and no card)
  const at = call ? demoAt(call, time) : null
  const moment = at && !started ? { ...at, lines: [], cards: [], speaking: null } : at
  const lineCount = moment?.lines.length ?? 0
  useEffect(() => {
    const box = list.current
    if (!box) return
    box.scrollTop = box.scrollHeight
  }, [lineCount, captions])

  if (!call || !moment) return null
  const ended = started && !playing && time >= duration
  // one card at a time: the newest (the stage has room for one beside the words); a free-times card shows three times at most
  const shownCards: DemoCard[] = moment.cards.slice(-1).map(demoCardShown)

  return (
    <div className={`flex h-full flex-col rounded-3xl border border-border bg-white p-5 shadow-warm-lg sm:p-6 ${className}`} data-testid="murph-player" data-region={call.region} data-state={ended ? 'ended' : playing ? 'playing' : started ? 'paused' : 'ready'}>
      {/* the file is fetched only when Play is pressed */}
      <audio ref={audio} preload="none" onEnded={() => { setPlaying(false); setTime(duration) }} onError={() => { if (playing) runSilently(time) }} data-testid="murph-player-audio" />

      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-mint font-display text-lg font-bold text-primary" aria-hidden="true">{ASSISTANT_NAME.charAt(0)}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-base font-bold text-text-primary">{ASSISTANT_NAME}</span>
          <span className="block truncate text-xs text-text-secondary">{call.business}</span>
        </span>
        <span className="figure text-sm text-text-secondary" data-testid="murph-player-time" aria-label={`${clock(time)} of ${clock(duration)}`}>
          {clock(time)} / {clock(duration)}
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="The sample call">
        {playing ? (
          <button type="button" onClick={pause} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-hover" data-testid="murph-player-pause">
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="currentColor" aria-hidden="true"><path d="M3 2h4v12H3zM9 2h4v12H9z" /></svg>
            {words.pause}
          </button>
        ) : (
          <button type="button" onClick={() => play()} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-hover" data-testid="murph-player-play">
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="currentColor" aria-hidden="true"><path d="M4 2.5v11l9-5.5z" /></svg>
            {ended ? words.replay : words.play}
          </button>
        )}
        {started && !ended ? (
          <button type="button" onClick={() => play(0)} className="inline-flex min-h-[44px] items-center rounded-xl border border-field bg-white px-4 text-sm font-semibold text-text-primary hover:bg-surface" data-testid="murph-player-replay">
            {words.replay}
          </button>
        ) : null}
        <button type="button" aria-pressed={captions} onClick={() => setCaptions((on) => !on)} className="inline-flex min-h-[44px] items-center rounded-xl border border-field bg-white px-4 text-sm font-semibold text-text-primary hover:bg-surface" data-testid="murph-player-captions">
          {captions ? words.captionsOn : words.captionsOff}
        </button>
        <button
          type="button"
          aria-pressed={sound}
          onClick={() => {
            if (audio.current) audio.current.muted = sound
            setSound(!sound)
          }}
          className="inline-flex min-h-[44px] items-center rounded-xl border border-field bg-white px-4 text-sm font-semibold text-text-primary hover:bg-surface"
          data-testid="murph-player-sound"
        >
          {sound && !silent ? words.soundOn : words.soundOff}
        </button>
      </div>

      {/* a thin line of how far the call has got: a picture of the time above, not a control */}
      <div className="mt-4 h-1 overflow-hidden rounded-full bg-surface" aria-hidden="true">
        <div className="h-full bg-primary" style={{ width: `${duration > 0 ? Math.min(100, (time / duration) * 100) : 0}%` }} data-testid="murph-player-progress" />
      </div>

      {/* the stage keeps ONE height from the first moment to the last: a card that comes up takes its room from
          the words above it, never from the page (the player, and the row it stands in, never change size).
          T-220b: nothing ever spills out of it. The words keep a few lines and scroll inside their own box; a
          card taller than the room that is left scrolls inside ITS own box, and the stage clips the rest. */}
      <div className="mt-4 flex h-[26rem] min-h-0 flex-col gap-3 overflow-hidden sm:h-[23rem] lg:h-[22rem]" data-testid="murph-player-stage">
        {captions ? (
          <div ref={list} className="min-h-[5.5rem] flex-1 overflow-y-auto rounded-2xl border border-border bg-background p-3 text-sm" data-testid="murph-player-words" tabIndex={0} aria-label="What is said on the sample call">
            {moment.lines.length === 0 ? (
              <p className="text-text-secondary" data-testid="murph-player-before">{words.before}</p>
            ) : (
              <ol className="space-y-2.5">
                {moment.lines.map((line, i) => (
                  <li key={i} className={`grid grid-cols-[4.25rem,1fr] gap-2 motion-safe:animate-fade-in-up ${i === moment.lines.length - 1 && !ended ? 'text-text-primary' : 'text-text-secondary'}`} data-testid="murph-player-line" data-who={line.who}>
                    <span className="font-semibold text-text-muted">{line.who === 'her' ? ASSISTANT_NAME : words.caller}</span>
                    <span>{line.text}</span>
                  </li>
                ))}
                {/* said once, when it is over, where the words are */}
                {ended ? <li className="border-t border-border pt-2 text-xs text-text-muted" data-testid="murph-player-ended">{words.ended}</li> : null}
              </ol>
            )}
          </div>
        ) : null}

        {shownCards.length > 0 ? (
          <div className="min-h-0 space-y-2.5 overflow-y-auto" data-testid="murph-player-cards">
            {shownCards.map((card, i) => (card.type === 'handover' ? <Handover key={`h-${i}`} action={card.action} promise={card.promise} /> : <Card key={`${card.type}-${moment.cards.length - shownCards.length + i}`} card={card} locale={getRegion(call.region).locale} picking={null} onPick={() => undefined} still />))}
          </div>
        ) : null}
      </div>


      {/* the whole call, to read: for a visitor who would rather not play it, and with no script at all */}
      <details className="mt-4 text-sm" data-testid="murph-player-whole">
        <summary className="inline-flex min-h-[44px] cursor-pointer items-center font-semibold text-primary underline underline-offset-4">{words.whole}</summary>
        <dl className="mt-2 space-y-2">
          {call.lines.map((line, i) => (
            <div key={i} className="grid grid-cols-[4.25rem,1fr] gap-2">
              <dt className="text-text-muted">{line.who === 'her' ? ASSISTANT_NAME : words.caller}</dt>
              <dd className="text-text-primary">{line.text}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  )
}

/** What the business is sent when she passes something on: the thing to do, and what the caller was told */
function Handover({ action, promise }: { action: string; promise: string }) {
  return (
    <div className="rounded-xl border border-border bg-mist p-4 motion-safe:animate-fade-in-up" data-testid="card-handover">
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">Sent to the business</p>
      <p className="mt-1 font-display text-base font-bold leading-snug text-text-primary">{action}</p>
      <p className="mt-2 text-sm text-text-secondary"><span className="font-semibold text-text-primary">She told them:</span> {promise}</p>
    </div>
  )
}
