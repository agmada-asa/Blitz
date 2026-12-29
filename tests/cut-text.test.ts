/**
 * Checks that text cut to a length keeps whole characters, in the helper and in
 * each part of a chat turn that sends its result to or from Convex, which
 * rejects half a character.
 *
 * Every case runs at two offsets one code unit apart, so one of them always
 * lands the cut inside an emoji.
 */
import assert from "node:assert/strict"
import test from "node:test"

import { sourcePassages } from "../lib/citations.ts"
import { characterBoundary, cutText } from "../lib/cut-text.ts"
import { normalizeProviderActivity } from "../lib/provider-activity.ts"
import { mentionExcerpt } from "../lib/server/chat-turn/mentions.ts"
import { workspaceChatFailureDetail } from "../lib/server/workspace-chat-failure.ts"
import {
  chatSearches,
  combineWorkspaceChatContinuation,
  mergeWorkspaceChatReplay,
  overflowContinuationMessage,
  parseWorkspaceChatRequest,
} from "../lib/server/workspace-chat.ts"
import { assembleRetrievedContext } from "../lib/source-retrieval.ts"

/** Returns a long run of emoji starting at an even and an odd offset. */
const runs = (length: number) => ["", "x"].map((start) => start + "😀".repeat(length))

test("a cut keeps whole characters and never exceeds its limit", () => {
  assert.equal(cutText("a😀b", 0), "")
  assert.equal(cutText("a😀b", 1), "a")
  assert.equal(cutText("a😀b", 2), "a")
  assert.equal(cutText("a😀b", 3), "a😀")
  assert.equal(cutText("a😀b", 4), "a😀b")
  assert.equal(cutText("a😀b", 99), "a😀b")
  assert.equal(cutText("😀", 1), "")
  assert.equal(characterBoundary("a😀b", 2), 1)
  // Text that arrived already broken is left as it was.
  assert.equal(cutText("a\uD83Db", 2), "a\uD83D")
})

test("retrieved passages cut to the context budget stay whole and are counted as cut", () => {
  for (const text of runs(400)) {
    const passage = (chunkId: string) => ({ text, citation: { chunkId, sourceFilename: "notes.md" } })
    const { results, characterCount } = assembleRetrievedContext([passage("a"), passage("b")], 1_200)
    assert.equal(results.length, 2)
    assert.ok(results.every((result) => result.text.isWellFormed()))
    assert.ok(characterCount <= 1_200)
    assert.equal(
      characterCount,
      results.reduce((sum, result) => sum + result.text.length + "notes.md".length + 2, 0)
    )
  }
})

test("citation passages without spaces split between characters and lose nothing", () => {
  for (const text of runs(3_000)) {
    const passages = sourcePassages(text)
    assert.ok(passages.length > 1)
    assert.ok(passages.every((passage) => passage.text.isWellFormed()))
    assert.equal(passages.map((passage) => passage.text).join(""), text)
  }
})

test("what a message searches for stays whole", () => {
  for (const text of runs(400))
    assert.ok(chatSearches(text, undefined).every((search) => search.isWellFormed()))
})

test("a tool step's title and detail stay whole", () => {
  for (const text of runs(400)) {
    const step = normalizeProviderActivity({
      type: "activity",
      notification: {
        method: "tool/started",
        params: {
          type: "tool.started",
          itemId: "c1",
          tool: { kind: "command", name: "shell", input: { command: text } },
        },
      },
    })
    assert.ok(step?.detail?.isWellFormed())
    assert.ok(step?.title.isWellFormed())
  }
})

test("mentions, continued replies and failure details stay whole", () => {
  for (const text of runs(130_000)) {
    assert.ok(mentionExcerpt(text, 1_000, "").isWellFormed())
    assert.ok(combineWorkspaceChatContinuation(text, text).isWellFormed())
    assert.ok(overflowContinuationMessage("Go on", `${text}a`).isWellFormed())
    assert.ok(overflowContinuationMessage("Go on", text).isWellFormed())
    assert.ok(workspaceChatFailureDetail(new Error(text))?.isWellFormed())
  }
  assert.match(overflowContinuationMessage("Go on", "Short"), /BEGIN\nShort\n/)
})

test("an earlier file with no room for one whole character is left out", () => {
  const request = parseWorkspaceChatRequest({
    clientMessageId: "message-1",
    message: "Compare these",
    projectIds: [],
    attachments: [
      { kind: "file", label: "a.md", text: "a".repeat(48_000) },
      { kind: "file", label: "b.md", text: "b".repeat(47_999) },
    ],
  })
  const { request: merged } = mergeWorkspaceChatReplay(request, {
    messages: [],
    projectIds: [],
    attachments: [{ kind: "file", label: "c.md", text: "😀" }],
  })
  assert.deepEqual(merged.attachments.map(({ label }) => label), ["a.md", "b.md"])
})
