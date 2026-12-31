/** Verifies that the learner guide ships with Blitz and that chat agents are pointed at it. */

import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import test from "node:test"

import { BLITZ_GUIDE_PATH, BLITZ_GUIDE_PROMPT, readBlitzGuide } from "../lib/server/blitz-guide.ts"
import { workspaceChatInstructions } from "../lib/server/workspace-chat-prompt.ts"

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

test("workspace chats point the agent at the guide", () => {
  for (const spoken of [false, true])
    assert.ok(workspaceChatInstructions(spoken).includes(BLITZ_GUIDE_PROMPT))
})
