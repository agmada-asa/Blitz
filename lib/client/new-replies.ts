/**
 * Decides which lesson replies are read aloud as they come: those that arrive
 * while the lesson is open and reading is on, each once. What was there before
 * is history, and stays silent.
 */

/** What is needed to know of the latest reply. */
type LatestReply = { id: string; status: string }

/** Keeps track of the replies that are new on this screen. */
export class NewReplies {
  /** Replies that came in while reading was on. */
  readonly #arrived = new Set<string>()
  /** Replies that have been read, or were missed on purpose. */
  readonly #over = new Set<string>()

  /**
   * Notes the latest reply while reading is off. One that is finished by now
   * isn't read when reading is turned on later.
   */
  pass(reply: LatestReply): void {
    if (reply.status !== "running" && !this.#arrived.has(reply.id)) this.#over.add(reply.id)
  }

  /**
   * Says whether the latest reply is to be read.
   *
   * @param asked - The reply that answered the learner's last press here. One
   *   that was written before it was asked for is finished when it arrives, so
   *   it is never seen being written.
   */
  reads(reply: LatestReply, asked: string | undefined): boolean {
    if (reply.status === "running" || reply.id === asked) this.#arrived.add(reply.id)
    return this.#arrived.has(reply.id) && !this.#over.has(reply.id)
  }

  /** Marks a reply as handed over whole, so it is read once. */
  finish(id: string): void {
    this.#over.add(id)
  }
}
