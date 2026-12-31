/**
 * Holds follow-ups typed while a reply is still being written, until they can be sent.
 *
 * The queue lives outside the chat component because a side pane can be closed
 * and reopened during one reply: the instance streaming the reply and the one
 * on screen are then different, and both must see the same follow-ups. It is
 * keyed by chat, so a follow-up can never go to another one, and `take` hands
 * each out once, so it is never sent twice. It is not saved across a reload.
 */

/** One follow-up, with everything that goes with its text. */
export type QueuedMessage<Item, Note> = {
  id: string
  message: string
  attachments: Item[]
  annotations: Note[]
}

/** What decides when a chat's follow-ups may go by themselves. It covers all of them, as only the first can go. */
export type QueueHold = {
  /**
   * Queued behind a reply this chat view isn't streaming, so the view has to
   * watch the saved chat to know when to send the next one. Otherwise whichever
   * view is streaming the reply sends it.
   */
  watched?: boolean
  /**
   * The reply the learner pressed Pause on while these waited. It holds them
   * even when it finished before the pause reached it, in any view.
   */
  heldAfter?: string
}

/** The follow-ups waiting in one chat, in the order they go. There is always at least one. */
export type ChatQueue<Message> = QueueHold & { messages: readonly Message[] }

/** Follow-ups by key, with React-friendly subscription. */
export type MessageQueue<Message> = {
  /** Registers a listener for any change; returns its removal. */
  subscribe: (listener: () => void) => () => void
  /** Reads what is waiting under a key. The same object until it changes, and undefined when nothing is. */
  get: (key: string) => ChatQueue<Message> | undefined
  /** Adds a follow-up after those waiting. What already holds them stays, unless `hold` says otherwise. */
  add: (key: string, message: Message, hold?: QueueHold) => void
  /** Puts a follow-up that couldn't be sent back before those waiting. */
  putBack: (key: string, message: Message, hold?: QueueHold) => void
  /** Changes what holds the follow-ups under a key. Does nothing when none is waiting. */
  hold: (key: string, hold: QueueHold) => void
  /** Removes and returns one follow-up, or the next without an ID, so only one caller can ever send it. */
  take: (key: string, id?: string) => Message | undefined
  /** Removes everything waiting under a key. */
  clear: (key: string) => void
  /** Moves a new chat's follow-ups to the saved chat's key. Does nothing when none is waiting. */
  move: (from: string, to: string) => void
}

/** Creates an empty queue. */
export function createMessageQueue<Message extends { id: string }>(): MessageQueue<Message> {
  const waiting = new Map<string, ChatQueue<Message>>()
  const listeners = new Set<() => void>()
  /** Stores what waits under a key, or forgets the key once nothing does, and tells every subscriber. */
  const store = (key: string, queue: ChatQueue<Message> | undefined): void => {
    if (queue?.messages.length) waiting.set(key, queue)
    else if (!waiting.delete(key)) return
    listeners.forEach((listener) => listener())
  }
  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    get: (key) => waiting.get(key),
    add: (key, message, hold = {}) => {
      const queue = waiting.get(key)
      store(key, {
        messages: [...(queue?.messages ?? []), message],
        watched: queue?.watched || hold.watched,
        heldAfter: hold.heldAfter ?? queue?.heldAfter,
      })
    },
    putBack: (key, message, hold = {}) => {
      const queue = waiting.get(key)
      store(key, { ...queue, ...hold, messages: [message, ...(queue?.messages ?? [])] })
    },
    hold: (key, hold) => {
      const queue = waiting.get(key)
      if (queue) store(key, { ...queue, ...hold })
    },
    take: (key, id) => {
      const queue = waiting.get(key)
      const message = id ? queue?.messages.find((item) => item.id === id) : queue?.messages[0]
      if (queue && message)
        store(key, { ...queue, messages: queue.messages.filter((item) => item !== message) })
      return message
    },
    clear: (key) => store(key, undefined),
    move: (from, to) => {
      const queue = waiting.get(from)
      if (!queue) return
      store(from, undefined)
      store(to, queue)
    },
  }
}

/** Longest note the server takes into a reply that is under way. */
const MAX_STEERING_LENGTH = 2_000

/**
 * Whether a message can steer the reply it interrupts, which then carries on
 * with it. One that brings something new to read can't, so it is sent as a
 * message of its own once that reply has stopped, and so is a very long one.
 */
export function canSteer({
  message,
  attachments,
  annotations,
}: Omit<QueuedMessage<unknown, unknown>, "id">): boolean {
  return (
    message.length > 0 &&
    message.length <= MAX_STEERING_LENGTH &&
    !attachments.length &&
    !annotations.length
  )
}

/**
 * Decides whether the next watched follow-up can go now, from the saved chat alone.
 * Like the streaming view, it sends only behind a reply that finished: after
 * one that failed, was paused or was interrupted, the follow-ups stay queued.
 *
 * @param queued - What is waiting in this chat.
 * @param chat - The saved chat, or null or undefined when missing or loading.
 */
export function canSendWatched(
  queued: QueueHold | undefined,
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
