/** Verifies that the learner guide ships with Blitz and that chat agents are pointed at it. */

import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import test from "node:test"

import { BLITZ_GUIDE_PATH, BLITZ_GUIDE_PROMPT, readBlitzGuide } from "../lib/server/blitz-guide.ts"
import { buildWorkspaceChatPrompt, parseWorkspaceChatRequest } from "../lib/server/workspace-chat.ts"

test("the guide exists where the prompt says it is", async () => {
  assert.ok(existsSync(BLITZ_GUIDE_PATH), `missing ${BLITZ_GUIDE_PATH}`)
  assert.ok(BLITZ_GUIDE_PROMPT.includes(BLITZ_GUIDE_PATH))
  const guide = await readBlitzGuide()
  assert.match(guide ?? "", /^# How Blitz works/)
})

test("the guide names the screens and settings the app shows", async () => {
  const guide = (await readBlitzGuide()) ?? ""
  // Labels the walkthrough and Settings send learners to; keep them in step with the UI.
  for (const label of ["Library", "Chat", "Notifications", "Settings", "New project", "Add material", "Show the walkthrough"]) {
    assert.ok(guide.includes(label), `guide should mention ${label}`)
  }
})

test("workspace chat prompts point the agent at the guide", () => {
  const request = parseWorkspaceChatRequest({
    message: "How do I add a past paper?",
    chatId: "chat-1",
    clientMessageId: "message-1",
    projectIds: [],
    attachments: [],
  })
  const prompt = buildWorkspaceChatPrompt(request, [])
  assert.ok(prompt.includes(BLITZ_GUIDE_PROMPT))
})
