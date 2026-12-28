/** Verifies what the chat screen sends for a new message, a continued reply and each kind of attachment. */

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { chatTurnBody, type ChatTurn } from "../components/chat/chat-turn-request.ts"

/** Builds a turn with only what a test cares about. */
function turn(fields: Record<string, unknown>): ChatTurn {
  return {
    message: "Why?",
    attachments: [],
    annotations: [],
    access: { autonomy: "approval", additionalInstructions: "" },
    ...fields,
  } as unknown as ChatTurn
}

describe("chat turn request", () => {
  it("sends cards and projects by ID, and files with their text", () => {
    const body = chatTurnBody(
      turn({
        attachments: [
          { id: "1", kind: "card", label: "Card", projectId: "p1", itemId: "i1" },
          { id: "2", kind: "project", label: "Module", projectId: "p2" },
          { id: "3", kind: "file", label: "notes.md", text: "Notes", previewUrl: "blob:x" },
          { id: "4", kind: "file", label: "Still empty" },
        ],
      }),
      "send-1"
    )
    assert.deepEqual(body.card, { projectId: "p1", itemId: "i1" })
    assert.deepEqual(body.projectIds, ["p2"])
    assert.deepEqual(body.attachments, [{ kind: "file", label: "notes.md", text: "Notes" }])
  })

  it("sends what is mentioned by ID, apart from what is attached", () => {
    const body = chatTurnBody(
      turn({
        message: "Compare @Week 1 with this",
        attachments: [
          { id: "1", kind: "file", label: "notes.md", text: "Notes" },
          {
            id: "mention:lesson:u1",
            kind: "file",
            label: "Week 1",
            mention: { type: "lesson", id: "u1", label: "Week 1", projectId: "p1", unitId: "u1" },
          },
        ],
      }),
      "send-3"
    )
    assert.deepEqual(body.mentions, [
      { type: "lesson", id: "u1", label: "Week 1", projectId: "p1" },
    ])
    assert.deepEqual(body.attachments, [{ kind: "file", label: "notes.md", text: "Notes" }])
    assert.deepEqual(body.projectIds, [])
  })

  it("leaves the message out of a continued reply and sends its note instead", () => {
    const body = chatTurnBody(
      turn({ chatId: "c1", continuationOf: "m1", steeringPrompt: "Shorter" }),
      "send-2"
    )
    assert.equal("message" in body, false)
    assert.equal(body.continuationOf, "m1")
    assert.equal(body.steeringPrompt, "Shorter")
  })

  it("sends a voice note only with a spoken message", () => {
    assert.equal("voiceNote" in chatTurnBody(turn({ voiceNote: "Cut off" }), "a"), false)
    assert.equal(
      chatTurnBody(turn({ voiceNote: "Cut off", spoken: true }), "b").voiceNote,
      "Cut off"
    )
  })
})
