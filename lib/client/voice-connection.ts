/** Connects browser microphone packets to the local voice service with explicit lifecycle ownership. */
import type { PlaybackMonitor } from "./speech-playback.ts"
import { openMic, type Mic } from "./voice-mic.ts"

/** Protocol events consumed by dictation and continuous conversation controls. */
export type VoiceEvent = { type: string; text?: string; state?: string; message?: string }

/** Opens capture and reports 16 kHz PCM packets; replaceable so lifecycle rules can be tested without a device. */
export type MicOpener = (heard: (packet: Int16Array) => void, level: (rms: number) => void) => Promise<Mic>

/** Shown when the page is hidden before capture starts, so the learner knows why voice stopped. */
export const HIDDEN_START_MESSAGE = "Voice stopped because Blitz was in the background. Start it again when you're back."

/** Most audio the socket may have queued, about four seconds, before the connection counts as too slow. */
const MAX_QUEUED_BYTES = 128_000
/**
 * Most 32 ms packets kept while the models load: one minute. Loading takes well under a second once they've
 * been used, and several seconds on a busy Mac.
 */
const MAX_WAITING_PACKETS = 1875
/** Longest a dictation already stopped waits for the models: another minute. */
const MAX_STOP_WAIT_MS = 60_000
/** Shown when the models still aren't ready after those waits. */
const SLOW_START_MESSAGE = "Speech is taking too long to start. Try again in a moment."

/** Owns a socket and microphone, releasing both on errors, cancellation, or a hidden page. */
export class VoiceConnection {
  private socket?: WebSocket
  private mic?: Mic
  private closed = false
  private hidden = false
  private muted = false
  /** The service's models are loaded, so it can take microphone audio. */
  private ready = false
  /** The learner stopped dictating; asked of the service as soon as it's ready. */
  private stopping = false
  /** Microphone packets the service hasn't been sent yet, oldest first. */
  private waiting: Int16Array[] = []
  /** Pieces of replies announced to the service so far. */
  private pieces = 0
  private readyTimer?: ReturnType<typeof setTimeout>
  /** Ends a dictation stopped before the models were ready, if they never are. */
  private stopTimer?: ReturnType<typeof setTimeout>
  private receive: (event: VoiceEvent) => void
  private open: MicOpener
  /** Latest microphone loudness (RMS, 0..1), read each frame by the voice bolt; 0 while muted. */
  level = 0
  /** Ends the session as soon as the page is hidden, including while models warm or permission is pending. */
  private visibility = () => { if (document.hidden) { this.hidden = true; this.close() } }

  /**
   * @param receive Reports speech events and dropped connections to the owning control.
   * @param open Opens the microphone; defaults to echo-cancelled browser capture.
   */
  constructor(receive: (event: VoiceEvent) => void, open: MicOpener = openMic) {
    this.receive = receive
    this.open = open
  }

  /**
   * Starts a session, and resolves once the microphone is open. Dictation opens it at once and keeps what it
   * hears until the models are ready, so the learner can talk straight away; a service that then fails is
   * reported as an `error` event. A conversation warms the models first, since it answers as it listens.
   *
   * A cancelled start never retains late permission grants, and a page hidden before capture starts ends the
   * session.
   * @throws When the microphone or a conversation's service cannot start, or with {@link HIDDEN_START_MESSAGE}
   *   when the page was hidden.
   */
  async start(mode: "voice" | "dictate", prompt = ""): Promise<void> {
    if (!window.isSecureContext) throw new Error("Open the app over HTTPS to use the microphone on your phone.")
    // Watch visibility before any slow step: warming can take minutes and the learner may switch tabs.
    document.addEventListener("visibilitychange", this.visibility)
    this.visibility()
    this.ensureVisible()
    if (this.closed) return
    if (mode === "dictate") {
      void this.connect(mode, prompt).then(
        () => this.serviceReady(),
        error => this.fail(error instanceof Error ? error.message : "Voice could not connect. Try again.")
      )
    } else {
      await this.connect(mode, prompt)
      this.ensureVisible()
      this.serviceReady()
    }
    if (this.closed) return
    const mic = await this.open(packet => this.heard(packet), rms => { this.level = this.muted ? 0 : rms })
    // A permission prompt can outlast a tab switch; release a late grant instead of recording in the background.
    if (this.closed || document.hidden) { mic.stop(); this.close(); this.ensureVisible(); return }
    this.mic = mic
  }

  /** Opens the socket and waits for the models. Returns early, without a socket, when the session has ended. */
  private async connect(mode: "voice" | "dictate", prompt: string): Promise<void> {
    const response = await fetch("/api/audio/voice")
    if (!response.ok) throw new Error("Voice could not connect. Try again.")
    const { url } = await response.json()
    this.ensureVisible()
    if (this.closed) return
    try {
      await new Promise<void>((resolve, reject) => {
        const socket = new WebSocket(url)
        this.socket = socket
        let ready = false
        /** Ends the wait, and says why before the session closes. */
        const failed = (message: string) => { reject(new Error(message)); this.fail(message) }
        this.readyTimer = setTimeout(
          () => failed("Speech took too long to start. Check the local speech setup and retry."),
          20 * 60_000
        )
        // Whole characters only: half an emoji left at the cut would make the prompt unencodable.
        // (A regex rather than toWellFormed(), which Safari before 16.4 lacks.)
        socket.onopen = () => socket.send(JSON.stringify({ type: "start", mode, prompt: prompt.slice(-2000).replace(/^[\uDC00-\uDFFF]/, "") }))
        socket.onerror = () => failed("Voice could not connect. Start the local voice service and retry.")
        socket.onclose = event => failed(event.reason || "Lost the connection to your Mac. Reconnect or continue by typing.")
        socket.onmessage = event => {
          const message = JSON.parse(event.data) as VoiceEvent
          if (message.type === "ready") { ready = true; clearTimeout(this.readyTimer); resolve() }
          else if (message.type === "error" && !ready) failed(message.message || "Voice could not connect. Try again.")
          else this.receive(message)
        }
      })
    } catch (error) {
      this.ensureVisible()
      throw error
    }
  }

  /** Sends a microphone packet, or keeps it until the service is ready and has had the ones before it. */
  private heard(packet: Int16Array): void {
    // Packets already queued by the audio thread are dropped once muted or hidden.
    if (this.muted || this.closed || document.hidden) return
    if (this.ready && !this.waiting.length) {
      if (this.socket?.readyState !== WebSocket.OPEN || this.socket.bufferedAmount > MAX_QUEUED_BYTES)
        this.fail("Voice connection is too slow. Reconnect.")
      else this.socket.send(packet.buffer as ArrayBuffer)
      return
    }
    this.waiting.push(packet)
    if (this.ready) this.passOn()
    if (this.waiting.length > MAX_WAITING_PACKETS) this.fail(SLOW_START_MESSAGE)
  }

  /** Hands over what was heard while the models loaded, and the stop if the learner has already asked for it. */
  private serviceReady(): void {
    if (this.closed) return
    this.ready = true
    clearTimeout(this.stopTimer)
    const samples = this.waiting.reduce((total, packet) => total + packet.length, 0)
    // The service tells speech in this apart from live audio, which it hears as it happens.
    if (samples) this.send({ type: "held", samples })
    if (this.stopping) this.finish()
    else this.passOn()
  }

  /**
   * Sends waiting packets in order. Unless [all] is asked for, it leaves room in the socket's queue, so the
   * live audio that follows isn't taken for a connection that can't keep up.
   */
  private passOn(all = false): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return
    let sent = 0
    while (sent < this.waiting.length && (all || this.socket.bufferedAmount <= MAX_QUEUED_BYTES / 2))
      this.socket.send(this.waiting[sent++].buffer as ArrayBuffer)
    this.waiting = this.waiting.slice(sent)
  }

  /** Reports a failure to the owning control and ends the session, unless it has already ended. */
  private fail(message: string): void {
    if (this.closed) return
    this.receive({ type: "error", message })
    this.close()
  }

  /**
   * Stops capture for tap-to-stop dictation and requests its final transcript. Before the models are ready,
   * the request waits for them, behind the words already said.
   */
  finish(): void {
    this.mic?.stop(); this.mic = undefined
    this.stopping = true
    if (!this.ready) {
      // With the microphone closed nothing else ends a stalled load, and the learner can only wait.
      this.stopTimer = setTimeout(() => this.fail(SLOW_START_MESSAGE), MAX_STOP_WAIT_MS)
      return
    }
    this.passOn(true)
    this.send({ type: "stop" })
  }
  /** Stops sending microphone packets while muted; the service discards any turn still being transcribed. */
  mute(value: boolean): void { this.mic?.mute(value); this.muted = value; this.send({ type: "reset", muted: value }) }
  /**
   * Tells the service what the speaker is playing, so it can tell the reply coming back through the microphone
   * from the learner. Pieces are numbered through the whole connection.
   */
  readonly playback: PlaybackMonitor = {
    piece: (text, voiceId) => { this.send({ type: "piece", id: ++this.pieces, text, voiceId }); return this.pieces },
    playing: id => this.send({ type: "playing", id }),
    stopped: () => this.send({ type: "quiet", through: this.pieces }),
  }
  /** Sends bounded reply text for the user's local diagnostics log. */
  send(value: object): void { if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(value)) }
  /** Closes all resources, including a start still waiting for model readiness. */
  close(): void {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.readyTimer); clearTimeout(this.stopTimer)
    this.waiting = []
    this.mic?.stop(); this.mic = undefined; this.socket?.close()
    document.removeEventListener("visibilitychange", this.visibility)
    this.receive({ type: "closed" })
  }

  /** Throws the background message when a hidden page ended this start, so callers can explain it. */
  private ensureVisible(): void {
    if (this.hidden) throw new Error(HIDDEN_START_MESSAGE)
  }
}
