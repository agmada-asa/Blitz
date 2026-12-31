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

import { labContext } from "../lib/ask-blitz.ts"
import { sourcePassages } from "../lib/citations.ts"
import { characterBoundary, cutText, cutTextToEnd } from "../lib/cut-text.ts"
import { quizAnswerText } from "../lib/drill.ts"
import { labFixMessage, parseLabManifest } from "../lib/labs/app.ts"
import { normalizePassage } from "../lib/lesson-passage.ts"
import { normalizeProviderActivity } from "../lib/provider-activity.ts"
import { planDeclinedMessage, planRequest } from "../lib/server/agent-request.ts"
import { createChatProgress } from "../lib/server/chat-progress.ts"
import { parseChatTitleOutput } from "../lib/server/chat-title.ts"
import { mentionExcerpt } from "../lib/server/chat-turn/mentions.ts"
import { handoffPrompt } from "../lib/server/provider-handoff.ts"
import { workspaceChatFailureDetail } from "../lib/server/workspace-chat-failure.ts"
import { chatSearches, overflowContinuationMessage } from "../lib/server/workspace-chat-prompt.ts"
import {
  combineWorkspaceChatContinuation,
  mergeWorkspaceChatReplay,
  parseWorkspaceChatRequest,
} from "../lib/server/workspace-chat.ts"
import { assembleRetrievedContext } from "../lib/source-retrieval.ts"
import { budgetSources, parseTeachOutline, suggestUnitTitle, teachUnitTitle } from "../lib/teach.ts"
import { unseenImagesNotice } from "../lib/turn-notices.ts"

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

test("the end of a text keeps whole characters and never exceeds its limit", () => {
  assert.equal(cutTextToEnd("a😀b", 0), "")
  assert.equal(cutTextToEnd("a😀b", 1), "b")
  assert.equal(cutTextToEnd("a😀b", 2), "b")
  assert.equal(cutTextToEnd("a😀b", 3), "😀b")
  assert.equal(cutTextToEnd("a😀b", 99), "a😀b")
})

test("a lab's title, summary and output stay whole", () => {
  for (const text of runs(3_000)) {
    const lab = parseLabManifest(JSON.stringify({ title: text, summary: text }))!
    assert.ok(lab.title.isWellFormed() && lab.summary.isWellFormed())
    assert.ok(labFixMessage("Lab", "lab", text).isWellFormed())
    assert.ok(labFixMessage("Lab", "lab", `${text}a`).isWellFormed())
  }
  // An older version could save half a character in the file.
  assert.equal(parseLabManifest('{"title":"Heaps \\ud83d"}')?.title, "Heaps \uFFFD")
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
    assert.ok(sourcePassages(`# ${text}\n\nNotes`).every(({ label }) => label.isWellFormed()))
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

test("quotes, answers, plans, titles and notices stay whole", () => {
  for (const text of runs(30_000)) {
    const quiz = { type: "cloze" as const, options: [], correctOptionIds: [] }
    const plan = planRequest(`# ${text}\n\n${text}`)
    for (const cut of [
      quizAnswerText(quiz, [text]),
      normalizePassage(text),
      labContext({ title: text, summary: text, screen: text }),
      plan.title,
      plan.details ?? "",
      planDeclinedMessage(text),
      parseChatTitleOutput(text, "Chat"),
      unseenImagesNotice([text]).message,
      handoffPrompt("Go on", "Codex", text),
      handoffPrompt("Go on", "Codex", `${text}a`),
    ])
      assert.ok(cut.isWellFormed(), cut.slice(0, 40))
  }
  assert.match(handoffPrompt("Go on", "Codex", "Short"), /<stopped_reply>\nShort\n/)
})

test("a lesson's outline, unit title and sources stay whole", () => {
  for (const text of runs(13_000)) {
    const outline = parseTeachOutline(
      `\`\`\`outline\n${JSON.stringify({ title: text, sections: [{ id: "s1", title: text, concepts: [text] }] })}\n\`\`\``
    )!
    const [section] = outline.sections
    const [first, second] = budgetSources([{ text }, { text: `${text}a` }], 2_002)
    for (const cut of [
      outline.title,
      section.title,
      section.concepts![0],
      suggestUnitTitle([`${text}.md`], 1),
      teachUnitTitle("Week 3", text),
      first.text,
      second.text,
    ])
      assert.ok(cut && cut.isWellFormed(), cut.slice(0, 40))
    assert.ok(first.truncated && second.truncated)
  }
})

test("a reply saved as it streams stays whole at its limit", async () => {
  for (const text of runs(130_000)) {
    const saved: string[] = []
    const progress = createChatProgress(async (reply, thought) => saved.push(reply, thought ?? ""))
    progress.append(text)
    progress.appendThought(text)
    await progress.finish()
    assert.ok(saved.length > 0)
    assert.ok(saved.every((value) => value.isWellFormed()))
  }
})

test("half a character sent by the browser is replaced, not passed on", () => {
  const half = "Look \uD83D"
  const request = parseWorkspaceChatRequest({
    clientMessageId: "message-1",
    message: half,
    projectIds: [],
    attachments: [{ kind: "file", label: half, text: half }],
    spoken: true,
    voiceNote: half,
    annotations: [{ id: "n1", messageId: "m1", selectedText: half, note: half }],
  })
  const [file] = request.attachments
  const [annotation] = request.annotations!
  for (const text of [request.message, request.voiceNote, file.label, file.text, annotation.selectedText, annotation.note])
    assert.equal(text, "Look \uFFFD")
})
