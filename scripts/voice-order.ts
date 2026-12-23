/**
 * Keeps one microphone connection's audio and playback messages in the order they arrived. The listener
 * places the reply on the microphone's own clock, which counts the audio it's given, so nothing may be
 * skipped or overtake anything else, even while a turn's final words are transcribed or the mic is muted.
 */

/** Something that arrived: microphone audio, or a playback message to act on. */
type Arrival = Buffer | (() => void)

/** Holds arrivals while a turn is being transcribed, then passes them on in order. */
export class ArrivalOrder {
  private waiting: Arrival[] = []
  private hear: (audio: Buffer) => void
  private busy: () => boolean
  private most: number

  /**
   * @param hear Takes microphone audio.
   * @param busy Whether arrivals must wait.
   * @param most Most arrivals held; past this they're passed on even while busy.
   */
  constructor(hear: (audio: Buffer) => void, busy: () => boolean, most: number) {
    this.hear = hear
    this.busy = busy
    this.most = most
  }

  /** Passes on what was held and then [next], or holds them all while busy. */
  add(next: Arrival): void {
    this.waiting.push(next)
    if (this.busy() && this.waiting.length <= this.most) return
    const due = this.waiting
    this.waiting = []
    for (const [index, arrival] of due.entries()) {
      this.pass(arrival)
      // Hearing it can end another turn, which the rest waits for.
      if (this.busy()) { this.waiting = due.slice(index + 1); return }
    }
  }

  /**
   * Lets go of what was held when the learner mutes: their words become silence of the same length, and
   * playback messages still count, so the reply stays lined up with the microphone.
   */
  silence(): void {
    const due = this.waiting
    this.waiting = []
    for (const arrival of due) this.pass(Buffer.isBuffer(arrival) ? Buffer.alloc(arrival.length) : arrival)
  }

  /** Passes one arrival on. */
  private pass(arrival: Arrival): void {
    if (Buffer.isBuffer(arrival)) this.hear(arrival)
    else arrival()
  }
}
