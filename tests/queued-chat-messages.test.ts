/** Verifies that follow-ups queued during a reply are each sent once, in order, to their own chat, and only behind a finished reply. */

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  canSendWatched,
  canSteer,
  createMessageQueue,
} from "../lib/client/queued-chat-messages.ts"

/** Builds a queued follow-up, with only what these tests care about. */
const followUp = (id: string) => ({ id })

/** Lists the IDs waiting under a key, next first. */
const waiting = (queue: ReturnType<typeof createMessageQueue<{ id: string }>>, key: string) =>
  (queue.get(key)?.messages ?? []).map(({ id }) => id)

/** Builds a saved chat whose latest reply has the given state. */
function chatWith(status: string, replyStatus: string) {
  return {
    status,
    messages: [
      { id: "q1", role: "user", status: "completed" },
      { id: "a1", role: "assistant", status: replyStatus },
    ],
  }
}

describe("Queued follow-ups", () => {
  it("hands each out once, in the order they were queued", () => {
    const queue = createMessageQueue<{ id: string }>()
    for (const id of ["one", "two", "three"]) queue.add("chat-a", followUp(id))
    assert.deepEqual(waiting(queue, "chat-a"), ["one", "two", "three"])
    assert.equal(queue.take("chat-a")?.id, "one")
    assert.equal(queue.take("chat-a")?.id, "two")
    assert.equal(queue.take("chat-a")?.id, "three")
    assert.equal(queue.take("chat-a"), undefined)
    assert.equal(queue.get("chat-a"), undefined)
  })

  it("takes one out of turn, once, and leaves the rest in order", () => {
    const queue = createMessageQueue<{ id: string }>()
    for (const id of ["one", "two", "three"]) queue.add("chat-a", followUp(id))
    assert.equal(queue.take("chat-a", "two")?.id, "two")
    assert.equal(queue.take("chat-a", "two"), undefined)
    assert.deepEqual(waiting(queue, "chat-a"), ["one", "three"])
  })

  it("puts one that couldn't be sent back at the front", () => {
    const queue = createMessageQueue<{ id: string }>()
    queue.add("chat-a", followUp("one"), { watched: true })
    queue.add("chat-a", followUp("two"))
    const next = queue.take("chat-a")!
    queue.putBack("chat-a", next, { watched: false })
    assert.deepEqual(waiting(queue, "chat-a"), ["one", "two"])
    // Nothing sends it again by itself, or what is behind it.
    assert.equal(queue.get("chat-a")?.watched, false)
    queue.clear("chat-a")
    queue.putBack("chat-a", next)
    assert.deepEqual(waiting(queue, "chat-a"), ["one"])
  })

  it("keeps each chat's follow-ups to itself", () => {
    const queue = createMessageQueue<{ id: string }>()
    queue.add("chat-a", followUp("one"))
    assert.equal(queue.take("chat-b"), undefined)
    assert.equal(queue.take("chat-b", "one"), undefined)
    queue.clear("chat-b")
    assert.deepEqual(waiting(queue, "chat-a"), ["one"])
  })

  it("moves a new chat's follow-ups to the saved chat, with what holds them", () => {
    const queue = createMessageQueue<{ id: string }>()
    queue.add("new:1", followUp("one"), { watched: true })
    queue.add("new:1", followUp("two"))
    queue.move("new:1", "chat-a")
    assert.equal(queue.get("new:1"), undefined)
    assert.deepEqual(waiting(queue, "chat-a"), ["one", "two"])
    assert.equal(queue.get("chat-a")?.watched, true)
    // Nothing waiting leaves the saved chat's own follow-ups alone.
    queue.move("new:2", "chat-a")
    assert.deepEqual(waiting(queue, "chat-a"), ["one", "two"])
  })

  it("keeps holding the rest when the first is deleted or another is added", () => {
    const queue = createMessageQueue<{ id: string }>()
    queue.add("chat-a", followUp("one"))
    queue.hold("chat-a", { heldAfter: "a1" })
    queue.add("chat-a", followUp("two"))
    queue.take("chat-a", "one")
    assert.equal(queue.get("chat-a")?.heldAfter, "a1")
    queue.hold("chat-a", { heldAfter: undefined })
    assert.equal(queue.get("chat-a")?.heldAfter, undefined)
    // There is nothing to hold in an empty chat.
    queue.hold("chat-b", { heldAfter: "b1" })
    assert.equal(queue.get("chat-b"), undefined)
  })

  it("tells subscribers about changes until they leave", () => {
    const queue = createMessageQueue<{ id: string }>()
    let changes = 0
    const leave = queue.subscribe(() => changes++)
    queue.add("chat-a", followUp("one"))
    // The same object until something changes, which React needs.
    assert.equal(queue.get("chat-a"), queue.get("chat-a"))
    queue.take("chat-a")
    queue.take("chat-a")
    queue.clear("chat-a")
    assert.equal(changes, 2)
    leave()
    queue.add("chat-a", followUp("two"))
    assert.equal(changes, 2)
  })
})

describe("Sending a message during a reply", () => {
  const note = { message: "shorter please", attachments: [], annotations: [] }

  it("steers the reply with words alone", () => {
    assert.equal(canSteer(note), true)
    assert.equal(canSteer({ ...note, message: "x".repeat(2_000) }), true)
  })

  it("sends anything else as a message of its own", () => {
    assert.equal(canSteer({ ...note, attachments: [{ id: "file-1" }] }), false)
    assert.equal(canSteer({ ...note, annotations: [{ id: "note-1" }] }), false)
    assert.equal(canSteer({ ...note, message: "" }), false)
    assert.equal(canSteer({ ...note, message: "x".repeat(2_001) }), false)
  })
})

describe("Sending a follow-up from a view that isn't streaming the reply", () => {
  const watched = { watched: true }

  it("waits for the reply, then sends", () => {
    assert.equal(canSendWatched(watched, chatWith("running", "running")), false)
    assert.equal(canSendWatched(watched, chatWith("idle", "completed")), true)
  })

  it("leaves a follow-up the streaming view will send", () => {
    assert.equal(canSendWatched({}, chatWith("idle", "completed")), false)
    assert.equal(canSendWatched(undefined, chatWith("idle", "completed")), false)
  })

  it("holds after a reply that failed, was paused or was interrupted", () => {
    assert.equal(canSendWatched(watched, chatWith("failed", "failed")), false)
    // Paused, though the reply finished before the pause reached it.
    const finished = chatWith("idle", "completed")
    assert.equal(canSendWatched({ ...watched, heldAfter: "a1" }, finished), false)
    assert.equal(canSendWatched({ ...watched, heldAfter: "a0" }, finished), true)
  })

  it("holds while the chat is loading, missing or without a reply", () => {
    assert.equal(canSendWatched(watched, undefined), false)
    assert.equal(canSendWatched(watched, null), false)
    assert.equal(canSendWatched(watched, { status: "idle", messages: [] }), false)
    assert.equal(
      canSendWatched(watched, {
        status: "idle",
        messages: [{ id: "q1", role: "user", status: "completed" }],
      }),
      false
    )
  })
})
