/**
 * Replaces a silently dead live connection when the learner comes back to the page.
 *
 * A phone that wakes up or changes network can leave the WebSocket open with
 * nothing arriving on it. The Convex client only gives up after 60 s of
 * silence, and the page is out of date until then. When the page comes back,
 * this asks the server something small. If nothing at all arrives, the socket
 * is reported closed, and the client reconnects the way it does after any lost
 * connection, resending unfinished changes.
 *
 * A browser reports nothing until a whole message has arrived, so a large one
 * on a slow link looks like silence. The wait is longer when one may be on its
 * way.
 *
 * It uses only the client's public `webSocketConstructor` option. A page that
 * stays visible is never checked.
 */

/** Shortest time the server gets to answer before the socket counts as dead. */
export const ANSWER_WAIT_MS = 6_000
/** Longest it ever gets, still well inside the client's own 60 s. */
export const MAX_ANSWER_WAIT_MS = 30_000
/**
 * With nothing outstanding, the wait still grows by 1 ms for each of this many
 * characters in the largest message seen, since an update can resend it.
 * Messages travel compressed to about a third, so this allows for about
 * 100 KB/s.
 */
const CHARS_PER_EXTRA_MS = 300
/** A timer this much later than asked for means the device slept or froze the page. */
const LATE_MS = 2_000

/** Reported as the close reason, and printed by the client when it reconnects. */
export const SILENT_REASON = "SilentAfterReturn"

/** A socket that can be judged and given up on. */
type WatchedSocket = WebSocket & {
  /** Messages received, pings included. */
  heard: number
  /** When the last message was sent, if nothing has arrived since: an answer may be downloading. */
  waitingSince: number | undefined
  /** Reports the socket closed now, without waiting for a close that may never finish. */
  giveUp: () => void
}

/**
 * Makes a WebSocket class for one client, and the check to run when the page
 * comes back.
 *
 * @param Base The browser's WebSocket, or a stand-in in tests.
 * @returns `WebSocket` to pass as `webSocketConstructor`, and `check`.
 */
export function returnAwareSockets(Base: typeof WebSocket) {
  let current: WatchedSocket | undefined
  let largest = 0
  let checking = false

  /** Makes `socket` the one a check judges. */
  const follow = (socket: WatchedSocket) => {
    current = socket
  }

  /** Behaves as `Base` does, remembering whether anything arrives. */
  class ReturnAwareSocket extends Base {
    heard = 0
    waitingSince: number | undefined

    /** Opens the socket and follows what arrives on it. */
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols)
      follow(this)
      this.addEventListener("message", (event) => {
        this.heard += 1
        this.waitingSince = undefined
        const { data } = event as MessageEvent
        if (typeof data === "string") largest = Math.max(largest, data.length)
      })
    }

    /** Sends as usual, noting that an answer is now due. */
    send(data: Parameters<WebSocket["send"]>[0]) {
      this.waitingSince = Date.now()
      super.send(data)
    }

    /**
     * Detaches the client's handlers, closes the socket, and tells the client it
     * closed. A dead link can take a minute to confirm a close, or never do.
     */
    giveUp() {
      const closed = this.onclose
      this.onopen = this.onerror = this.onclose = null
      this.onmessage = null
      this.close()
      closed?.call(this, { code: 1000, reason: SILENT_REASON } as CloseEvent)
    }
  }

  /**
   * Asks for something and gives the socket up if nothing at all arrives.
   * Does nothing while a check is already waiting, or for a socket that isn't
   * open. A socket that has never delivered a message is left alone: it may
   * still be downloading its first answer after a reconnect.
   *
   * @param ask Sends a small request and returns how to drop it afterwards.
   */
  function check(ask: () => () => void) {
    const socket = current
    if (checking || !socket || socket.readyState !== Base.OPEN || !socket.heard)
      return
    checking = true
    const heard = socket.heard
    // Judged before asking, which itself sends. Silence since an unanswered send
    // counts towards the longest wait: hiding the page drops its kept queries
    // (`keep-queries.ts`), and on a dead link nothing ever answers that.
    const unheard =
      socket.waitingSince === undefined
        ? 0
        : MAX_ANSWER_WAIT_MS - (Date.now() - socket.waitingSince)
    const wait = Math.min(
      MAX_ANSWER_WAIT_MS,
      Math.max(unheard, ANSWER_WAIT_MS + Math.round(largest / CHARS_PER_EXTRA_MS))
    )
    const done = ask()
    /** Judges the socket after `wait`, starting over if the timer ran late. */
    const listen = () => {
      const asked = Date.now()
      setTimeout(() => {
        // After a sleep, an answer may be waiting that the page hasn't read yet.
        if (Date.now() - asked > wait + LATE_MS) return listen()
        checking = false
        done()
        if (
          current === socket &&
          socket.heard === heard &&
          socket.readyState === Base.OPEN
        )
          socket.giveUp()
      }, wait)
    }
    listen()
  }

  return { WebSocket: ReturnAwareSocket as unknown as typeof WebSocket, check }
}

/**
 * Runs a check each time the page comes back: it becomes visible, is restored
 * from the back-forward cache, or the device gets its network back.
 *
 * @param check Judges the current socket.
 * @param page The window and document to listen to.
 * @returns How to stop listening.
 */
export function onPageReturn(
  check: () => void,
  page: { window: EventTarget; document: EventTarget & { visibilityState: string } }
): () => void {
  /** Becoming hidden is not a return. */
  const visible = () => {
    if (page.document.visibilityState === "visible") check()
  }
  /** A first load also fires `pageshow`, with a socket that is brand new. */
  const restored = (event: Event) => {
    if ((event as PageTransitionEvent).persisted) check()
  }
  page.document.addEventListener("visibilitychange", visible)
  page.window.addEventListener("pageshow", restored)
  page.window.addEventListener("online", check)
  return () => {
    page.document.removeEventListener("visibilitychange", visible)
    page.window.removeEventListener("pageshow", restored)
    page.window.removeEventListener("online", check)
  }
}
