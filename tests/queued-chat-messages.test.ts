/** Verifies that a follow-up queued during a reply is sent once, to its own chat, and only behind a finished reply. */

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  canSendWatched,
  combineQueued,
  createMessageQueue,
  type QueuedMessage,
} from "../lib/client/queued-chat-messages.ts"

/** Minimal attachment and annotation shapes. */
type Named = { id: string }

/** Builds a queued follow-up, with only what a test cares about. */
function followUp(
  message: string,
  extra: Partial<QueuedMessage<Named, Named>> = {}
): QueuedMessage<Named, Named> {
  return { id: message, message, attachments: [], annotations: [], ...extra }
}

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
  it("hands a follow-up out once, however many views ask for it", () => {
    const queue = createMessageQueue<{ message: string }>()
    queue.put("chat-a", { message: "and why?" })
    assert.deepEqual(queue.take("chat-a"), { message: "and why?" })
    assert.equal(queue.take("chat-a"), undefined)
  })

  it("keeps each chat's follow-up to itself", () => {
    const queue = createMessageQueue<{ message: string }>()
    queue.put("chat-a", { message: "for a" })
    assert.equal(queue.get("chat-b"), undefined)
    assert.equal(queue.take("chat-b"), undefined)
    assert.deepEqual(queue.get("chat-a"), { message: "for a" })
  })

  it("moves a new chat's follow-up to the saved chat", () => {
    const queue = createMessageQueue<{ message: string }>()
    queue.put("new:1", { message: "next" })
    queue.move("new:1", "chat-a")
    assert.equal(queue.get("new:1"), undefined)
    assert.deepEqual(queue.get("chat-a"), { message: "next" })
    // Nothing waiting leaves the saved chat's own follow-up alone.
    queue.move("new:2", "chat-a")
    assert.deepEqual(queue.get("chat-a"), { message: "next" })
  })

  it("tells subscribers about changes until they leave", () => {
    const queue = createMessageQueue<{ message: string }>()
    let changes = 0
    const leave = queue.subscribe(() => changes++)
    queue.put("chat-a", { message: "one" })
    queue.take("chat-a")
    queue.take("chat-a")
    assert.equal(changes, 2)
    leave()
    queue.put("chat-a", { message: "two" })
    assert.equal(changes, 2)
  })

  it("combines follow-ups without repeating attachments", () => {
    const first = followUp("one", { attachments: [{ id: "file-1" }] })
    const combined = combineQueued(
      first,
      followUp("two", {
        attachments: [{ id: "file-1" }, { id: "file-2" }],
        annotations: [{ id: "note-1" }],
        watched: true,
      })
    )
    assert.equal(combined.id, "one")
    assert.equal(combined.message, "one\n\ntwo")
    assert.deepEqual(combined.attachments, [{ id: "file-1" }, { id: "file-2" }])
    assert.deepEqual(combined.annotations, [{ id: "note-1" }])
    assert.equal(combined.watched, true)
    assert.equal(combineQueued(undefined, first), first)
    assert.equal(
      combineQueued(followUp("one", { heldAfter: "a1" }), followUp("two")).heldAfter,
      "a1"
    )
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
