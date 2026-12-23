/**
 * Plays a recording through one `<audio>` element, including a podcast that is
 * still being made.
 *
 * Each copy of an unfinished podcast is a complete file holding everything made
 * by then, and every later copy has the same audio at the same times. So the
 * element plays the copy it has, and on reaching the end moves to the newest one
 * at the same position. That end is always the end of a sentence, so the short
 * gap falls where a speaker would pause. Speech is made several times faster
 * than it plays, so each move goes further ahead and an episode needs only a few.
 *
 * Keeping to one element matters on a phone, which lets a page start an element
 * the listener has already played, even with the screen locked, but not a new one.
 */

/** One playable copy of a recording. */
export type RecordingCopy = {
  url: string
  /** Its length. */
  seconds: number
  /** Whether nothing more will be added: it is finished, or making it stopped. */
  final: boolean
}

/** Two times closer than this are the same place, since browsers round them. */
const SAME_PLACE_SECONDS = 0.05

/** Playback of one recording. Its owner sets the element's first `src` to the first copy. */
export class RecordingPlayback {
  private readonly audio: HTMLAudioElement
  private readonly onHeld: (held: boolean) => void
  /** The copy in the element. */
  private loaded: RecordingCopy
  /** The longest copy there is to move to. */
  private newest: RecordingCopy
  /** Where to carry on from once the copy being moved to has loaded. */
  private target: number | null = null
  /** Whether that copy's own length is known, so its events can be told from the last one's. */
  private measured = false
  /** Whether playback caught up and carries on by itself when there is more. */
  private held = false
  /**
   * Whether the listener wants it playing. The element can't say: it is paused at the end of every
   * copy, and moving a paused one to its end is reported just like playing to it.
   */
  private wanted = false
  /** Whether the listener has chosen a position, which a saved one must not replace. */
  private chosen = false
  /** The last position that was the listener's own, for recovering from a failure. */
  private position = 0

  /**
   * @param copy The copy the element was given.
   * @param onHeld Hears when playback starts waiting for more to be made, and when that ends.
   */
  constructor(audio: HTMLAudioElement, copy: RecordingCopy, onHeld: (held: boolean) => void) {
    this.audio = audio
    this.loaded = copy
    this.newest = copy
    this.onHeld = onHeld
    audio.addEventListener("ended", this.onEnded)
    audio.addEventListener("loadedmetadata", this.onMeasured)
    audio.addEventListener("seeked", this.onSeeked)
    audio.addEventListener("timeupdate", this.onTime)
    audio.addEventListener("play", this.onPlay)
    audio.addEventListener("pause", this.onPause)
  }

  /** Stops listening to the element, which its owner is done with. */
  dispose(): void {
    this.audio.removeEventListener("ended", this.onEnded)
    this.audio.removeEventListener("loadedmetadata", this.onMeasured)
    this.audio.removeEventListener("seeked", this.onSeeked)
    this.audio.removeEventListener("timeupdate", this.onTime)
    this.audio.removeEventListener("play", this.onPlay)
    this.audio.removeEventListener("pause", this.onPause)
  }

  /** Whether the element's time is the listener's, and not that of a copy still loading. */
  get steady(): boolean {
    return this.target === null
  }

  /** Whether the element has all there will ever be, so reaching the end is finishing. */
  get whole(): boolean {
    return this.newest.final && !this.hasMore
  }

  /** Whether the listener has moved it themselves, so it shouldn't go back to a saved position. */
  get moved(): boolean {
    return this.chosen
  }

  /** Whether the element is at the end of its copy. */
  private get atEnd(): boolean {
    return this.audio.currentTime >= this.loaded.seconds - SAME_PLACE_SECONDS
  }

  /** Whether there is a longer copy than the one in the element. */
  private get hasMore(): boolean {
    return this.newest.seconds > this.loaded.seconds + SAME_PLACE_SECONDS
  }

  /** Learns of a newer copy, and carries on into it if playback was waiting for one. */
  update(copy: RecordingCopy): void {
    this.newest = copy
    if (!this.held) return
    if (this.hasMore) this.moveTo(this.loaded.seconds)
    else if (copy.final) {
      this.wanted = false
      this.hold(false)
    }
  }

  /** Plays from the current position, or waits there when nothing beyond it has been made yet. */
  play(): void {
    this.wanted = true
    // After an error the file has to be asked for again, which goes back to the start.
    if (this.audio.error) return this.moveTo(this.target ?? this.position)
    if (this.steady && !this.whole && this.atEnd) return this.carryOn()
    this.start()
  }

  /** Pauses, and stops waiting for more. */
  pause(): void {
    this.wanted = false
    this.hold(false)
    this.audio.pause()
  }

  /** Moves to a position, no further than has been made, without changing whether it is playing. */
  seek(seconds: number): void {
    const to = Math.max(0, Math.min(seconds, this.newest.seconds))
    this.chosen = true
    if (this.audio.error) {
      // Nothing can move until play asks for the file again, which is then where it starts.
      this.position = to
      if (this.target !== null) this.target = to
      return
    }
    if (to > this.loaded.seconds || (this.hasMore && to >= this.loaded.seconds - SAME_PLACE_SECONDS))
      return this.moveTo(to)
    // Skipping forward while waiting at the end leaves it waiting there.
    if (this.held && to >= this.loaded.seconds - SAME_PLACE_SECONDS) return
    if (this.target !== null && !this.measured) this.target = to
    else this.audio.currentTime = to
    if (this.held) {
      this.hold(false)
      this.start()
    }
  }

  /** Goes on from the end of the copy in the element: into a longer one, or by waiting for it. */
  private carryOn(): void {
    if (this.hasMore) this.moveTo(this.loaded.seconds)
    else this.hold(true)
  }

  /**
   * Puts the newest copy in the element, at a position. If the listener wants it
   * playing, that is asked for straight away, while the press or the `ended`
   * event that led here still counts as theirs; no sound comes before the
   * position is set.
   */
  private moveTo(seconds: number): void {
    this.hold(false)
    this.loaded = this.newest
    this.target = seconds
    this.measured = false
    this.audio.src = this.loaded.url
    if (this.wanted) this.start()
  }

  /** Asks the browser to play. One that declines leaves the player paused, with its button there to press. */
  private start(): void {
    void this.audio.play().catch((error: unknown) => {
      // Any other failure is this request being replaced by a newer one, or an error the element reports.
      if (error instanceof DOMException && error.name === "NotAllowedError") this.wanted = false
    })
  }

  /** Records whether playback is waiting for more, telling the owner only of a change. */
  private hold(held: boolean): void {
    if (this.held === held) return
    this.held = held
    this.onHeld(held)
  }

  /** Carries on past the end of a copy that isn't the whole recording, if it was playing. */
  private readonly onEnded = (): void => {
    if (this.whole) this.wanted = false
    else if (this.wanted) this.carryOn()
  }

  /** Notices playing started from outside the page, such as from a phone's lock screen. */
  private readonly onPlay = (): void => {
    this.wanted = true
  }

  /** Notices a pause from outside the page. Reaching the end, or changing copy, isn't one. */
  private readonly onPause = (): void => {
    if (this.steady && !this.audio.ended && !this.atEnd) this.wanted = false
  }

  /** Goes to the position kept from the last copy, now that this one can be moved in. */
  private readonly onMeasured = (): void => {
    if (this.target === null) return
    this.measured = true
    this.audio.currentTime = this.target
  }

  /** Follows the element's own time again once it has reached that position. */
  private readonly onSeeked = (): void => {
    if (this.measured) this.target = null
    this.onTime()
  }

  /** Remembers the position, ignoring the zero a new copy starts from. */
  private readonly onTime = (): void => {
    if (this.steady && !this.audio.error) this.position = this.audio.currentTime
  }
}
