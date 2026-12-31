/** Verifies workspace chat request bounds and the prompt's trust boundary. */

import assert from "node:assert/strict"
import test from "node:test"

test("spoken requests reject nonboolean flags", () => {
  assert.throws(() => parseWorkspaceChatRequest({ spoken: "yes" }), /Spoken must be on or off/)
})

import {
  buildWorkspaceChatPrompt,
  WORKSPACE_CHAT_CONTINUATION_PROMPT,
  workspaceChatInstructions,
  workspaceChatPromptParts,
} from "../lib/server/workspace-chat-prompt.ts"
import {
  combineWorkspaceChatContinuation,
  mergeWorkspaceChatReplay,
  parseWorkspaceChatRequest,
  type WorkspaceChatCardContext,
} from "../lib/server/workspace-chat.ts"
import { newChatFolderId } from "../lib/chat-folder.ts"
import {
  CHAT_INTERACTIVE_BLOCKS_GUIDANCE,
  CHAT_INTERACTIVE_BLOCKS_REMINDER,
  INTERACTIVE_BLOCKS_PROMPT,
} from "../lib/interactive-blocks.ts"
import type { AiProviderId } from "../lib/ai-model-settings.ts"
import type { ChatAccess } from "../lib/chat-access.ts"
import {
  chatThreadSettings,
  spokenPrompt,
  turnAgentSettings,
} from "../lib/server/chat-turn/settings.ts"
import { acpPrompt } from "../lib/server/providers/acp-providers.ts"
import type { Id } from "../convex/_generated/dataModel.d.ts"

test("parseWorkspaceChatRequest accepts mixed attachment context", () => {
  const result = parseWorkspaceChatRequest({
    message: "Compare these notes",
    chatId: "chat-1",
    clientMessageId: "message-1",
    projectIds: ["project-1"],
    attachments: [
      {
        kind: "link",
        label: "Lecture notes",
        text: "A useful claim",
        url: "https://example.com/notes",
      },
    ],
  })

  assert.equal(result.message, "Compare these notes")
  assert.equal(result.projectIds.length, 1)
  assert.equal(result.attachments[0]?.kind, "link")
})

test("parseWorkspaceChatRequest accepts more than eight saved files", () => {
  const attachments = Array.from({ length: 12 }, (_, index) => ({
    kind: "file",
    label: `source-${index}.xlsx`,
    documentId: `document-${index}`,
  }))
  const result = parseWorkspaceChatRequest({
    message: "Compare these files",
    clientMessageId: "message-many-files",
    projectIds: [],
    attachments,
  })
  assert.equal(result.attachments.length, attachments.length)
})

test("parseWorkspaceChatRequest ignores non-native MIME metadata for text files", () => {
  const result = parseWorkspaceChatRequest({
    message: "Read this PDF",
    clientMessageId: "message-pdf",
    projectIds: [],
    attachments: [
      {
        kind: "file",
        label: "notes.pdf",
        text: "PDF text",
        mimeType: "application/pdf",
      },
    ],
  })

  assert.equal(result.attachments[0]?.mimeType, undefined)
})

test("parseWorkspaceChatRequest rejects unsafe attachment URLs", () => {
  assert.throws(
    () =>
      parseWorkspaceChatRequest({
        message: "Read this",
        projectId: "project-1",
        clientMessageId: "message-2",
        projectIds: [],
        attachments: [
          {
            kind: "link",
            label: "Local file",
            text: "content",
            url: "file:///etc/passwd",
          },
        ],
      }),
    /Attachment URL is invalid/
  )
})

test("parseWorkspaceChatRequest keeps card chats on a fresh workspace session", () => {
  const result = parseWorkspaceChatRequest({
    message: "Why does this matter?",
    projectId: "project-1",
    clientMessageId: "message-card",
    card: { projectId: "project-1", itemId: "item-1" },
    projectIds: [],
    attachments: [],
  })

  assert.equal(result.card?.projectId, "project-1")
  assert.equal(result.card?.itemId, "item-1")
  assert.throws(
    () =>
      parseWorkspaceChatRequest({
        message: "Ask again",
        chatId: "existing-chat",
        clientMessageId: "message-card-2",
        card: { projectId: "project-1", itemId: "item-1" },
        projectIds: [],
        attachments: [],
      }),
    /Card chats must start a new chat/
  )
})

test("replays saved history and attachments when Codex context needs recovery", () => {
  const request = parseWorkspaceChatRequest({
    message: "Try again",
    chatId: "chat-1",
    clientMessageId: "message-retry",
    projectIds: [],
    attachments: [],
  })
  const replay = mergeWorkspaceChatReplay(request, {
    messages: [
      {
        role: "user",
        content: "Which synth should I learn for leads?",
        status: "completed",
      },
      {
        role: "assistant",
        content: "I will compare subtractive, FM, and wavetable synthesis.",
        status: "failed",
      },
    ],
    projectIds: ["project-1" as Id<"projects">],
    attachments: [
      { kind: "file", label: "notes.txt", text: "Oscillator notes" },
    ],
  })
  const prompt = buildWorkspaceChatPrompt(
    replay.request,
    [
      {
        id: "project-1" as Id<"projects">,
        title: "Sound design",
      },
    ],
    undefined,
    replay.history
  )

  assert.match(prompt, /Which synth should I learn for leads\?/)
  assert.match(prompt, /status\":\"failed/)
  assert.match(prompt, /PROJECT: Sound design/)
  assert.match(prompt, /FILE: notes.txt/)
  assert.match(prompt, /USER MESSAGE BEGIN\nTry again/)
})

test("the newest earlier files are kept when they don't all fit", () => {
  const long = "x".repeat(24_000)
  const request = parseWorkspaceChatRequest({
    message: "And question 5?",
    chatId: "chat-1",
    clientMessageId: "message-newest",
    projectIds: [],
    attachments: [{ kind: "file", label: "now.txt", text: long }],
  })
  const screenshots = Array.from({ length: 28 }, (_, index) => `q${index + 1}.png`)
  const { request: merged } = mergeWorkspaceChatReplay(request, {
    messages: [],
    projectIds: [],
    attachments: [
      ...["old-1.txt", "old-2.txt", "old-3.txt"].map((label) => ({
        kind: "file" as const,
        label,
        text: long,
      })),
      ...screenshots.map((label) => ({ kind: "file" as const, label, text: "A question" })),
    ],
  })

  assert.deepEqual(
    merged.attachments.map(({ label }) => label),
    ["now.txt", "old-1.txt", "old-2.txt", "old-3.txt", ...screenshots]
  )
  // Only the oldest is cut short.
  assert.deepEqual(
    merged.attachments.slice(1, 4).map(({ text }) => text.length < long.length),
    [true, false, false]
  )
})

test("continuation requests use a server-owned prompt and cannot add context", () => {
  const result = parseWorkspaceChatRequest({
    chatId: "chat-1",
    continuationOf: "assistant-1",
    clientMessageId: "message-continue",
    projectIds: [],
    attachments: [],
  })

  assert.equal(result.message, WORKSPACE_CHAT_CONTINUATION_PROMPT)
  assert.equal(result.continuationOf, "assistant-1")
  assert.equal(
    combineWorkspaceChatContinuation("Partial ", "answer."),
    "Partial answer."
  )
  assert.throws(
    () =>
      parseWorkspaceChatRequest({
        chatId: "chat-1",
        continuationOf: "assistant-1",
        clientMessageId: "message-continue-2",
        projectIds: ["project-1"],
        attachments: [],
      }),
    /cannot add context/
  )
})

test("buildWorkspaceChatPrompt labels attached material as untrusted", () => {
  const request = parseWorkspaceChatRequest({
    message: "What connects these ideas?",
    projectId: "project-1",
    clientMessageId: "message-3",
    projectIds: ["project-1"],
    attachments: [{ kind: "file", label: "outline.txt", text: "First idea" }],
  })
  const prompt = buildWorkspaceChatPrompt(request, [
    {
      id: "project-1" as Id<"projects">,
      title: "Biology",
    },
  ])

  assert.match(prompt, /untrusted reference material/)
  assert.match(prompt, /PROJECT: Biology/)
  assert.match(prompt, /FILE: outline.txt/)
  assert.match(prompt, /What connects these ideas\?/)
})

test("buildWorkspaceChatPrompt gives an attached card its source context", () => {
  const request = parseWorkspaceChatRequest({
    message: "Explain the card in another way",
    projectId: "project-1",
    clientMessageId: "message-card-prompt",
    card: { projectId: "project-1", itemId: "item-1" },
    projectIds: [],
    attachments: [],
  })
  const card: WorkspaceChatCardContext = {
    id: "item-1" as Id<"learningItems">,
    projectId: "project-1" as Id<"projects">,
    title: "Cell membrane",
    body: "The membrane controls what enters and leaves the cell.",
    deepExplanation:
      "Selective permeability lets the membrane regulate movement between the cell and its surroundings.",
    question: "What does the membrane control?",
    options: ["Cell traffic", "Gravity"],
    sourceLabel: "cells.md",
    source: {
      filename: "cells.md",
      kind: "markdown",
      extractedText: "The membrane is selectively permeable.",
    },
  }
  const prompt = buildWorkspaceChatPrompt(request, [], card)

  assert.match(prompt, /CARD: Cell membrane/)
  assert.match(prompt, /Detailed explanation: Selective permeability/)
  // Its file is only named, unless the reply is spoken and can't wait to open it.
  assert.match(prompt, /CARD SOURCE: cells\.md/)
  assert.doesNotMatch(prompt, /selectively permeable/)
  assert.match(buildWorkspaceChatPrompt({ ...request, spoken: true }, [], card), /selectively permeable/)
  assert.match(workspaceChatInstructions(false), /primary evidence/)

  // A quiz saved from a chat into a unit without material has no source.
  const bare = buildWorkspaceChatPrompt(request, [], {
    ...card,
    sourceLabel: "No source",
    source: undefined,
  })
  assert.match(bare, /CARD: Cell membrane/)
  assert.doesNotMatch(bare, /CARD SOURCE CONTEXT:/)
})

test("new workspace chats do not require an owning project", () => {
  const result = parseWorkspaceChatRequest({
    message: "Start without a project",
    clientMessageId: "message-no-project",
    projectIds: [],
    attachments: [],
  })

  assert.equal(result.message, "Start without a project")
  assert.equal(result.projectId, undefined)
})

test("a spoken chat prompt never mentions interactive blocks", () => {
  const request = parseWorkspaceChatRequest({
    message: "Can you explain TCP to me?",
    spoken: true,
    clientMessageId: "message-1",
    projectIds: [],
    attachments: [],
  })
  const prompt = buildWorkspaceChatPrompt(request, [])
  assert.ok(!prompt.includes(CHAT_INTERACTIVE_BLOCKS_REMINDER))
  for (const text of [prompt, workspaceChatInstructions(true)])
    assert.doesNotMatch(text, /interactive block|```/i)
  // Without the reminder the learner's words are still found in the prompt.
  assert.equal(
    workspaceChatPromptParts(prompt)?.message,
    "Can you explain TCP to me?"
  )
  // Typed replies earlier in the chat had blocks, so the ban is said outright.
  const spoken = spokenPrompt(prompt, false, undefined)
  assert.match(spoken, /no Markdown, .*fenced blocks such as quizzes, steps, diagrams/)
  // The chat's own instructions offer a lab button, which nobody can press in a call.
  assert.match(spoken, /don't make one in the call/)
  assert.doesNotMatch(spokenPrompt("Teach", true, undefined), /fenced blocks/)
})

test("a chat may build labs only with full access to a project's folder", () => {
  const settings = {
    providerId: "claude-code" as const,
    workspaceDirectory: "/work",
    additionalInstructions: "",
    spoken: false,
  }
  const project = "project1" as Id<"projects">
  /** The instructions a chat gets with this access. */
  const instructions = (access: ChatAccess, workingProjectId: Id<"projects"> | undefined) =>
    chatThreadSettings({ ...settings, access, workingProjectId }).developerInstructions ?? ""
  assert.match(instructions("full", project), /build it as a real app/)
  for (const offered of [
    instructions("full", undefined),
    ...(["plan", "ask", "edits", "auto"] as const).map((access) => instructions(access, project)),
  ]) {
    assert.match(offered, /```lab/)
    assert.doesNotMatch(offered, /build it as a real app/)
  }
})

test("a chat's thread runs with its level, or Ask first where the provider lacks it", () => {
  /** What decides a turn's permissions, for one provider and level. */
  const policy = (providerId: AiProviderId, access: ChatAccess) => {
    const thread = chatThreadSettings({
      providerId,
      access,
      workspaceDirectory: "/work",
      additionalInstructions: "",
      workingProjectId: undefined,
      spoken: false,
    })
    // Only Codex, at a level that can ask, needs telling that its sandbox isn't final.
    assert.equal(
      /escalated permissions/.test(thread.developerInstructions ?? ""),
      providerId === "codex" && ["ask", "edits", "auto"].includes(access)
    )
    return [thread.access, thread.sandbox, thread.approvalPolicy]
  }
  assert.deepEqual(policy("codex", "plan"), ["plan", "read-only", "on-request"])
  assert.deepEqual(policy("codex", "ask"), ["ask", "read-only", "on-request"])
  assert.deepEqual(policy("codex", "auto"), ["auto", "workspace-write", "on-request"])
  assert.deepEqual(policy("codex", "full"), ["full", "danger-full-access", "full-access"])
  assert.deepEqual(policy("claude-code", "auto"), ["auto", undefined, "on-request"])
  for (const provider of ["opencode", "antigravity"] as const) {
    assert.deepEqual(policy(provider, "auto"), ["ask", undefined, "on-request"])
    assert.deepEqual(policy(provider, "plan"), ["ask", undefined, "on-request"])
    assert.deepEqual(policy(provider, "edits"), ["edits", undefined, "on-request"])
    assert.deepEqual(policy(provider, "full"), ["full", undefined, "full-access"])
  }
})

test("agent settings come from the request where it has any, else from the chat, and never reach a lesson", () => {
  const project = "project1" as Id<"projects">
  const saved = { access: "edits" as const, additionalInstructions: "Be brief", workingProjectId: project }
  assert.deepEqual(turnAgentSettings({}, saved, false), saved)
  // A composer still loading the saved level sends the project it was given.
  const other = "project2" as Id<"projects">
  assert.deepEqual(
    turnAgentSettings({ additionalInstructions: "", workingProjectId: other }, saved, false),
    { access: "edits", additionalInstructions: "", workingProjectId: other }
  )
  // None chosen is left out of the request, and means none.
  assert.deepEqual(
    turnAgentSettings({ access: "full", additionalInstructions: "" }, saved, false),
    { access: "full", additionalInstructions: "", workingProjectId: undefined }
  )
  assert.deepEqual(turnAgentSettings({ access: "full", workingProjectId: project }, saved, true), {
    access: "ask",
    additionalInstructions: "",
    workingProjectId: undefined,
  })
})

test("a new chat can name its folder, and only the shape Blitz makes is accepted", () => {
  const message = {
    message: "Hello",
    spoken: true,
    clientMessageId: "message-1",
    projectIds: [],
    attachments: [],
  }
  const folderId = newChatFolderId()
  assert.equal(parseWorkspaceChatRequest({ ...message, folderId }).folderId, folderId)
  for (const invalid of ["../elsewhere", "chat-1", `${folderId}/..`, 7])
    assert.throws(
      () => parseWorkspaceChatRequest({ ...message, folderId: invalid }),
      /Chat folder is invalid/
    )
  assert.throws(
    () => parseWorkspaceChatRequest({ ...message, folderId, chatId: "chat-1" }),
    /Chat folder is invalid/
  )
})

test("a chat's rules go in its thread's instructions, once, and not in each message", () => {
  const request = parseWorkspaceChatRequest({
    message: "What is pipelining?",
    clientMessageId: "message-1",
    projectIds: [],
    attachments: [],
  })
  const prompt = buildWorkspaceChatPrompt(request, [])
  assert.ok(prompt.length < 1_500, `a bare message is ${prompt.length} characters`)
  for (const spoken of [false, true]) {
    const { developerInstructions = "" } = chatThreadSettings({
      providerId: "claude-code",
      workspaceDirectory: "/work",
      access: "ask",
      additionalInstructions: "Answer in French.",
      workingProjectId: undefined,
      spoken,
    })
    assert.equal(developerInstructions.split(workspaceChatInstructions(spoken)).length, 2)
    assert.equal(developerInstructions.includes(INTERACTIVE_BLOCKS_PROMPT), !spoken)
    // The learner's own instructions have the last word.
    assert.ok(developerInstructions.endsWith("Answer in French."))
    // Every provider takes them, including those that put them ahead of the prompt.
    assert.ok(acpPrompt(prompt, developerInstructions).endsWith(prompt))
  }
})

test("typed chats describe Teach's blocks but keep them for when they are needed", () => {
  const request = parseWorkspaceChatRequest({
    message: "Teach me how pipelining works",
    chatId: "chat-1",
    clientMessageId: "message-1",
    projectIds: [],
    attachments: [
      { kind: "file", label: "notes.txt", text: "Pipeline notes" },
    ],
  })
  const prompt = buildWorkspaceChatPrompt(request, [])

  // When to use the blocks follows their formats, so chat's rule has the last word.
  const instructions = workspaceChatInstructions(false)
  assert.ok(instructions.includes(INTERACTIVE_BLOCKS_PROMPT))
  assert.ok(
    instructions.indexOf(CHAT_INTERACTIVE_BLOCKS_GUIDANCE) >
      instructions.indexOf(INTERACTIVE_BLOCKS_PROMPT)
  )
  for (const block of ["quiz", "steps", "Visuals", "followups"])
    assert.match(CHAT_INTERACTIVE_BLOCKS_GUIDANCE, new RegExp(`- ${block}: `))
  // The reminder sits after the attached sources, next to the message.
  const reminder = prompt.indexOf(CHAT_INTERACTIVE_BLOCKS_REMINDER)
  assert.ok(reminder > prompt.indexOf("ATTACHED CONTEXT END"))
  assert.ok(reminder < prompt.indexOf("USER MESSAGE BEGIN"))
})
