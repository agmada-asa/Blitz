/**
 * Verifies messages sent with no text: what may be, what the provider is told,
 * and what stands for one when a conversation is rebuilt.
 */

import assert from "node:assert/strict"
import test from "node:test"

import { sendsWithoutText } from "../components/chat/chat-turn-request.ts"
import { ATTACHMENTS_ONLY_TEXT, requestText } from "../lib/chat-request-text.ts"
import { buildWorkspaceChatPrompt, standaloneRequest } from "../lib/server/workspace-chat-prompt.ts"
import { parseWorkspaceChatRequest } from "../lib/server/workspace-chat.ts"

/** A request with no text, holding what a test attaches. */
const request = (fields: Record<string, unknown>) =>
  parseWorkspaceChatRequest({ message: " ", clientMessageId: "m", projectIds: [], attachments: [], ...fields })

const file = { kind: "file", label: "notes.md", text: "A /26 has 64 addresses." }

test("files, links and cards go without text, but a project doesn't", () => {
  for (const kind of ["file", "link", "card"] as const) assert.equal(sendsWithoutText([{ kind }]), true, kind)
  assert.equal(sendsWithoutText([{ kind: "project" }]), false)
  assert.equal(sendsWithoutText([{ kind: "project" }, { kind: "file" }]), true)
  assert.equal(sendsWithoutText([]), false)
})

test("the server takes the same messages the browser sends", () => {
  assert.equal(request({ attachments: [file] }).message, "")
  assert.equal(request({ attachments: [file], message: undefined }).message, "")
  assert.equal(request({ card: { projectId: "p", itemId: "i" } }).message, "")
  assert.throws(() => request({}), /Message is required/)
  assert.throws(() => request({ projectIds: ["p"] }), /Message is required/)
})

test("the provider is asked to respond to what is attached", () => {
  const prompt = buildWorkspaceChatPrompt(request({ attachments: [file] }), [])
  assert.match(prompt, /A \/26 has 64 addresses\./)
  assert.match(prompt, /USER MESSAGE BEGIN\nI sent this without any text\. Look at what I just attached/)
})

test("a turn finished after a compaction still says what was asked", () => {
  assert.equal(standaloneRequest(request({ message: "Why?" })), "Why?")
  assert.match(standaloneRequest(request({ attachments: [file] })), /^I sent this without any text\./)
  const annotations = [{ id: "a", messageId: "m1", selectedText: "a prefix", note: "how long?" }]
  assert.equal(standaloneRequest(request({ annotations })), 'On your words "a prefix": how long?')
})

test("a rebuilt conversation has words for a message sent without any", () => {
  assert.equal(requestText({ role: "user", content: "Why?" }), "Why?")
  assert.equal(requestText({ role: "user", content: "" }), ATTACHMENTS_ONLY_TEXT)
  assert.equal(
    requestText({ role: "user", content: "", annotations: [{ selectedText: "a prefix", note: "how long?" }] }),
    'On your words "a prefix": how long?'
  )
  // A reply with nothing in it says nothing.
  assert.equal(requestText({ role: "assistant", content: "" }), "")
})
