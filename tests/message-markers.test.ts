/**
 * Checks which chats get marks for jumping between the learner's messages, and
 * that the marked message is the one being read, at both ends of a chat too. Also
 * checks searching those messages and grouping them by day.
 */

import assert from "node:assert/strict"
import test from "node:test"

import {
  markersByDay,
  messageBeingRead,
  messageMarkers,
  searchMarkers,
  tickAt,
} from "../lib/client/message-markers.ts"

/** A chat of this many questions, each with a reply. */
const chat = (questions: number) =>
  Array.from({ length: questions * 2 }, (_, index) => ({
    id: `m${index}`,
    role: index % 2 ? "assistant" : "user",
    content: `message ${index}`,
    createdAt: index,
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
    { id: "a", role: "user", content: "  one\n\n two\tthree ", createdAt: 1 },
    { id: "b", role: "user", content: "long ".repeat(1_000), createdAt: 2 },
    { id: "c", role: "user", content: " \n", createdAt: 3 },
    { id: "d", role: "user", content: "last", createdAt: 4 },
  ])
  assert.equal(first!.label, "one two three")
  assert.equal(second!.label.length, 240)
  assert.equal(third!.label, "Message without text")
})

test("a search finds words in either case, across line breaks and past the end of the label", () => {
  const markers = messageMarkers([
    { id: "a", role: "user", content: "What is a sliding\nwindow?", createdAt: 1 },
    { id: "b", role: "user", content: `${"long ".repeat(100)}Window`, createdAt: 2 },
    { id: "c", role: "user", content: "", createdAt: 3 },
    { id: "d", role: "user", content: "last", createdAt: 4 },
  ])
  const found = (search: string) => searchMarkers(markers, search).map(({ id }) => id)
  assert.deepEqual(found("  WINDOW "), ["a", "b"])
  assert.deepEqual(found("sliding  window"), ["a"])
  assert.deepEqual(found(" "), ["a", "b", "c", "d"])
  // What stands in for a message without text isn't something it says.
  assert.deepEqual(found("without text"), [])
})

test("messages are grouped by the day they were sent, in order", () => {
  /** A time on a day of December 2026, wherever the test runs. */
  const on = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime()
  const times = [on(7, 9), on(7, 23), on(29, 0), on(30, 1)]
  const markers = messageMarkers(
    times.map((createdAt, index) => ({ id: `${index}`, role: "user", content: "?", createdAt }))
  )
  assert.deepEqual(
    markersByDay(markers, on(30, 12), "en-GB").map(({ label, markers: sent }) => [
      label.replace(",", ""),
      sent.map(({ id }) => id),
    ]),
    [
      ["Mon 7 Dec", ["0", "1"]],
      ["Yesterday", ["2"]],
      ["Today", ["3"]],
    ]
  )
  assert.deepEqual(markersByDay([], on(30, 12)), [])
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
