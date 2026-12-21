/**
 * Holds follow-ups typed while a reply is still being written, until they can be sent.
 *
 * The queue lives outside the chat component because a side pane can be closed
 * and reopened during one reply: the instance streaming the reply and the one
 * on screen are then different, and both must see the same follow-up. It is
 * keyed by chat, so a follow-up can never go to another one, and `take` hands
 * it out once, so it is never sent twice. It is not saved across a reload.
 */

/** The parts of a follow-up needed to combine it with one already waiting. */
export type QueuedMessage<Item extends { id: string }, Note extends { id: string }> = {
  id: string
  message: string
  attachments: Item[]
  annotations: Note[]
  /**
   * Queued behind a reply this chat view isn't streaming, so the view has to
   * watch the saved chat to know when to send it. Otherwise whichever view is
   * streaming the reply sends it.
   */
  watched?: boolean
  /**
   * The reply the learner pressed Pause on while this waited. It holds the
   * follow-up even when it finished before the pause reached it, in any view.
   */
  heldAfter?: string
}

/** Follow-ups by key, with React-friendly subscription. */
export type MessageQueue<Message> = {
  /** Registers a listener for any change; returns its removal. */
  subscribe: (listener: () => void) => () => void
  /** Reads the follow-up waiting under a key, without removing it. */
  get: (key: string) => Message | undefined
  /** Stores a follow-up, replacing the one under that key. */
  put: (key: string, message: Message) => void
  /** Removes and returns a follow-up, so only one caller can ever send it. */
  take: (key: string) => Message | undefined
  /** Moves a new chat's follow-up to the saved chat's key. Does nothing when none is waiting. */
  move: (from: string, to: string) => void
}

/** Creates an empty queue. */
export function createMessageQueue<Message>(): MessageQueue<Message> {
  const waiting = new Map<string, Message>()
  const listeners = new Set<() => void>()
  /** Tells every subscriber the queue changed. */
  const changed = (): void => listeners.forEach((listener) => listener())
  /** Removes and returns the follow-up under a key. */
  const take = (key: string): Message | undefined => {
    const message = waiting.get(key)
    if (waiting.delete(key)) changed()
    return message
  }
  /** Stores a follow-up under a key. */
  const put = (key: string, message: Message): void => {
    waiting.set(key, message)
    changed()
  }
  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    get: (key) => waiting.get(key),
    put,
    take,
    move: (from, to) => {
      const message = take(from)
      if (message) put(to, message)
    },
  }
}

/**
 * Adds a follow-up to one already waiting, so several notes typed during one
 * reply go out as a single message.
 *
 * @param waiting - The follow-up already queued, if any; its ID is kept.
 * @param next - The follow-up just typed.
 * @returns The combined follow-up, without repeated attachments or annotations.
 */
export function combineQueued<
  Item extends { id: string },
  Note extends { id: string },
>(
  waiting: QueuedMessage<Item, Note> | undefined,
  next: QueuedMessage<Item, Note>
): QueuedMessage<Item, Note> {
  if (!waiting) return next
  /** Keeps the new items whose ID isn't already waiting. */
  const added = <T extends { id: string }>(current: T[], items: T[]): T[] =>
    items.filter((item) => !current.some((other) => other.id === item.id))
  return {
    id: waiting.id,
    message: waiting.message
      ? `${waiting.message}\n\n${next.message}`
      : next.message,
    attachments: [
      ...waiting.attachments,
      ...added(waiting.attachments, next.attachments),
    ],
    annotations: [
      ...waiting.annotations,
      ...added(waiting.annotations, next.annotations),
    ],
    ...(waiting.watched || next.watched ? { watched: true } : {}),
    ...(next.heldAfter || waiting.heldAfter
      ? { heldAfter: next.heldAfter ?? waiting.heldAfter }
      : {}),
  }
}

/**
 * Decides whether a watched follow-up can go now, from the saved chat alone.
 * Like the streaming view, it sends only behind a reply that finished: after
 * one that failed, was paused or was interrupted, the follow-up stays queued.
 *
 * @param queued - The follow-up waiting for this chat.
 * @param chat - The saved chat, or null or undefined when missing or loading.
 */
export function canSendWatched(
  queued: Pick<QueuedMessage<never, never>, "watched" | "heldAfter"> | undefined,
  chat:
    | {
        status: string
        messages: readonly { id: string; role: string; status: string }[]
      }
    | null
    | undefined
): boolean {
  const latest = chat?.messages.at(-1)
  return Boolean(
    queued?.watched &&
      chat?.status !== "running" &&
      latest?.role === "assistant" &&
      latest.status === "completed" &&
      latest.id !== queued.heldAfter
  )
}
