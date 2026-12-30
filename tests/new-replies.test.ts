/**
 * Checks which lesson replies are read aloud: new ones once each, including a
 * section that was already written when the learner pressed Next.
 */
import assert from "node:assert/strict"
import test from "node:test"

import { NewReplies } from "../lib/client/new-replies.ts"

/** A reply, as the lesson has it. */
const reply = (id: string, status = "completed") => ({ id, status })

test("a reply is read as it is written, and once", () => {
  const replies = new NewReplies()
  assert.equal(replies.reads(reply("a", "running"), undefined), true)
  assert.equal(replies.reads(reply("a"), undefined), true)
  replies.finish("a")
  assert.equal(replies.reads(reply("a"), "a"), false)
})

test("a section that arrives already written is read", () => {
  const replies = new NewReplies()
  assert.equal(replies.reads(reply("a"), undefined), false)
  assert.equal(replies.reads(reply("b"), "b"), true)
})

test("opening a lesson doesn't read what is there", () => {
  assert.equal(new NewReplies().reads(reply("a"), undefined), false)
})

test("turning reading on doesn't read a section that arrived while it was off", () => {
  const replies = new NewReplies()
  replies.pass(reply("a"))
  assert.equal(replies.reads(reply("a"), "a"), false)
})

test("a reply half written when reading is turned on is read", () => {
  const replies = new NewReplies()
  replies.pass(reply("a", "running"))
  assert.equal(replies.reads(reply("a", "running"), "a"), true)
})

test("a reply that finished while the learner was on another tab is read on return", () => {
  const replies = new NewReplies()
  assert.equal(replies.reads(reply("a", "running"), undefined), true)
  replies.pass(reply("a"))
  assert.equal(replies.reads(reply("a"), undefined), true)
})
