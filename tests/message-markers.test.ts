/**
 * Checks which chats get marks for jumping between the learner's messages, and
 * that the marked message is the one being read, at both ends of a chat too.
 */

import assert from "node:assert/strict"
import test from "node:test"

import { messageBeingRead, messageMarkers, tickAt } from "../lib/client/message-markers.ts"

/** A chat of this many questions, each with a reply. */
const chat = (questions: number) =>
  Array.from({ length: questions * 2 }, (_, index) => ({
    id: `m${index}`,
    role: index % 2 ? "assistant" : "user",
    content: `message ${index}`,
  }))

test("only a chat with four of the learner's messages is marked, and replies never are", () => {
  assert.deepEqual(messageMarkers([]), [])
  assert.deepEqual(messageMarkers(chat(3)), [])
  assert.deepEqual(
    messageMarkers(chat(4)).map(({ id }) => id),
    ["m0", "m2", "m4", "m6"]
  )
})

test("a label is one line, cut short, and never empty", () => {
  const [first, second, third] = messageMarkers([
    { id: "a", role: "user", content: "  one\n\n two\tthree " },
    { id: "b", role: "user", content: "long ".repeat(1_000) },
    { id: "c", role: "user", content: " \n" },
    { id: "d", role: "user", content: "last" },
  ])
  assert.equal(first!.label, "one two three")
  assert.equal(second!.label.length, 240)
  assert.equal(third!.label, "Message without text")
})

test("the message being read is the last to start in the top third or above", () => {
  assert.equal(messageBeingRead([-900, -100, 400, 1_200], 900, false), 1)
  assert.equal(messageBeingRead([-900, -100, 300, 1_200], 900, false), 2)
  // Above the first message, as under an archived chat's notice.
  assert.equal(messageBeingRead([500, 1_200], 900, false), 0)
  // The last ones can be too low to reach the top of a chat that has ended.
  assert.equal(messageBeingRead([-900, 500, 700], 900, true), 2)
  assert.equal(messageBeingRead([], 900, false), -1)
})

test("ticks share the rail evenly, and a pointer just off it gets the nearest", () => {
  assert.equal(tickAt(0, 140, 10), 0)
  assert.equal(tickAt(69, 140, 10), 4)
  assert.equal(tickAt(71, 140, 10), 5)
  assert.equal(tickAt(-3, 140, 10), 0)
  assert.equal(tickAt(140, 140, 10), 9)
  assert.equal(tickAt(5, 0, 10), 0)
})
