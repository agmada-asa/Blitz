/** Feeds growing Markdown through the existing cancellable, gapless speech player. */
import { pieceEnd, speakablePieces } from "../speech-pieces.ts"
import { spokenMarkdownText } from "../spoken-markdown.ts"
import { playSpeechSections, type PlaybackMonitor } from "./speech-playback.ts"

/**
 * Cuts the next stretch of a reply into the pieces the player asks to have spoken.
 *
 * @param pending Markdown not cut yet.
 * @param complete Whether the reply has finished, so what's left is spoken without a sentence end.
 * @returns How much of `pending` was used and its pieces, none for a stretch with nothing to say,
 * such as a code block; null while a sentence is still being written.
 */
function cutSpeech(pending: string, complete: boolean): { end: number; pieces: string[] } | null {
  const boundary = pieceEnd(pending)
  const end = boundary >= 0 ? boundary : complete ? pending.length : 0
  if (!end) return null
  const words = spokenMarkdownText(pending.slice(0, end))
  // Whole sentences keep Kokoro's intonation intact; only overlong ones are split, at a clause.
  return { end, pieces: words.trim() ? speakablePieces(words) : [] }
}

/**
 * The first piece {@link StreamingSpeech} will ask for when it reads `text` from the start. Read
 * aloud prepares it ahead of the click, and only that exact text is found in the cache.
 *
 * @returns Undefined while there is nothing to say yet.
 */
export function openingPiece(text: string, complete: boolean): string | undefined {
  let consumed = 0
  for (;;) {
    const cut = cutSpeech(text.slice(consumed), complete)
    if (!cut) return undefined
    if (cut.pieces.length) return cut.pieces[0]
    consumed += cut.end
  }
}

/** One growing reply. Unread text may change; rewriting consumed text stops playback. */
export class StreamingSpeech {
  private text = ""
  private consumed = 0
  private tail: Promise<void> | undefined
  private queue: string[] = []
  private wake: (() => void) | undefined
  private complete = false
  failed = false
  private completed = ""
  private current: { text: string; at: number; ms: number; index: number } | undefined
  /** Pieces that have started and finished playing, counted to pair up their events. */
  private starts = 0
  private ends = 0
  /** Playback has ended, by finishing, failing or being stopped. */
  private finished = false
  private controller = new AbortController()
  /** Pieces still to pass over, when resuming a reply part-way through. */
  private skip: number
  /** Pieces skipped or played to the end, so a later reader can resume after them. */
  played = 0

  private voiceId: string
  private state: (state: "loading" | "playing") => void
  private error: (error: unknown) => void
  private onHeard?: (synthesisMs: number) => void
  private monitor?: PlaybackMonitor
  /** Called with each piece's text as it starts playing, for the voice bar's caption. */
  onSpeaking?: (text: string) => void

  /**
   * Selects the saved voice and reports playback state and failures to its owning screen.
   * @param skip Pieces already heard, so a reply that was stopped resumes at the piece it was cut in.
   * @param monitor Told what plays and when, while a microphone is listening.
   */
  constructor(
    voiceId: string,
    state: (state: "loading" | "playing") => void,
    error: (error: unknown) => void,
    onHeard?: (synthesisMs: number) => void,
    skip = 0,
    monitor?: PlaybackMonitor,
  ) {
    this.voiceId = voiceId
    this.state = state
    this.error = error
    this.onHeard = onHeard
    this.skip = skip
    this.monitor = monitor
  }

  /** Queues only complete pieces, flushing the final remainder after generation completes. */
  update(text: string, complete: boolean): void {
    // Streamed metadata may disappear before it is spoken. Only consumed text is immutable.
    if (!text.startsWith(this.text.slice(0, this.consumed))) { this.stop(); return }
    this.text = text
    while (!this.controller.signal.aborted) {
      const cut = cutSpeech(text.slice(this.consumed), complete)
      if (!cut) break
      this.consumed += cut.end
      for (const piece of cut.pieces) {
        if (this.skip > 0) { this.skip--; this.played++ } else this.queue.push(piece)
      }
    }
    this.complete = complete
    this.wake?.()
    this.tail ??= playSpeechSections(this.pieces(), this.voiceId, this.controller.signal, this.state, (text, ms, phase, synthesisMs) => {
      // Pieces play in order, so the nth "playing" and the nth "played" are the same piece. Matching
      // them by position keeps the piece playing now even when its neighbour's events land out of order.
      if (phase === "playing") {
        const index = ++this.starts
        if (index > this.ends) this.current = { text, at: performance.now(), ms, index }
        this.onHeard?.(synthesisMs); this.onSpeaking?.(text)
      } else {
        this.completed += text + " "; this.played++
        const index = ++this.ends
        if (this.current && this.current.index <= index) this.current = undefined
      }
    }, this.monitor)
      .catch((error: unknown) => {
        if (!this.controller.signal.aborted) { this.failed = true; this.error(error); this.stop() }
      })
      .finally(() => { this.finished = true })
  }

  /** Yields pieces as generation advances, keeping the player's bounded synthesis lookahead. */
  private async *pieces(): AsyncGenerator<string> {
    while (!this.controller.signal.aborted) {
      if (this.queue.length) { yield this.queue.shift()!; continue }
      if (this.complete) return
      await new Promise<void>(resolve => { this.wake = resolve })
    }
  }

  /** Resolves when every queued piece has finished playing. */
  done(): Promise<void> { return this.tail ?? Promise.resolve() }
  /** Whether this reply still has speech to generate or play, including a last piece still being synthesised. */
  get active(): boolean { return !this.controller.signal.aborted && !this.finished }

  /** Estimates heard words in the current piece from actual playback time, plus completed pieces. */
  heard(): string {
    return (this.completed + (this.split()?.heard ?? "")).trim()
  }

  /** The piece playing now, split into the words already heard and the rest; null between pieces. */
  split(): { heard: string; unheard: string } | null {
    const current = this.current
    if (!current) return null
    const words = current.text.split(/\s+/)
    const fraction = Math.max(0, Math.min(1, (performance.now() - current.at) / current.ms))
    const at = Math.floor(words.length * fraction)
    return { heard: words.slice(0, at).join(" "), unheard: words.slice(at).join(" ") }
  }

  /** Whether this reader was stopped before the end. */
  get stopped(): boolean { return this.controller.signal.aborted }

  /** Cancels queued inference and playback immediately. */
  stop(): void { this.controller.abort(); this.wake?.() }
}
