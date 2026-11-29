/**
 * T-220: a card never appears while she is speaking.
 *
 * As she works, cards come up on the call screen (an estimate, the free times, a confirmation). A
 * card is ready the moment its tool answers, and her voice is often still playing then: the sound of
 * a sentence reaches the page faster than it is spoken. On a real call on 29 Nov 2026 the free times
 * came up on the screen while she was still asking a question about the job. So a card that
 * arrives while she is speaking is held, and shown when her voice stops. One that arrives in a
 * silence is shown at once. A held card is never lost: it is let go after `longestMs` whatever
 * happens. Pure but for its one timer.
 */
export const CARD_SETTLE_MS = 250
export const CARD_HELD_AT_MOST_MS = 12_000

export class CardHold<T> {
  private held: T[] = []
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly show: (card: T) => void,
    private readonly longestMs: number = CARD_HELD_AT_MOST_MS
  ) {}

  /** A card is ready. `speaking`: her voice is being heard now. */
  arrive(card: T, speaking: boolean): void {
    if (!speaking && this.held.length === 0) return this.show(card)
    this.held.push(card)
    if (!speaking) return this.turnEnded()
    this.timer ??= setTimeout(() => this.turnEnded(), this.longestMs)
  }

  /** Her voice has stopped: everything held is shown, in the order it came */
  turnEnded(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const out = this.held
    this.held = []
    for (const card of out) this.show(card)
  }

  get waiting(): number {
    return this.held.length
  }
}
