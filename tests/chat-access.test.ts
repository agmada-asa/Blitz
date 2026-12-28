/** Verifies the access levels: what each provider has, what new chats start with, and what older chats become. */
import assert from "node:assert/strict"
import test from "node:test"

import { AI_PROVIDER_IDS, DEFAULT_AI_MODEL_SETTINGS, type AiModelSettings } from "../lib/ai-model-settings.ts"
import {
  CHAT_ACCESS_LEVELS,
  chatAccessDescription,
  chatAccessSupported,
  chatAutonomy,
  defaultChatAccess,
  effectiveChatAccess,
  isChatAccess,
  savedChatAccess,
} from "../lib/chat-access.ts"

/** Settings with only what a test cares about changed. */
function settings(changes: Partial<AiModelSettings> = {}): AiModelSettings {
  return { ...DEFAULT_AI_MODEL_SETTINGS, ...changes }
}

test("a level a provider lacks becomes Ask first, never something freer", () => {
  for (const provider of AI_PROVIDER_IDS)
    for (const access of CHAT_ACCESS_LEVELS) {
      const effective = effectiveChatAccess(provider, access)
      assert.equal(effective, chatAccessSupported(provider, access) ? access : "ask")
      assert.ok(chatAccessDescription(provider, access))
    }
  for (const provider of ["codex", "claude-code"] as const)
    assert.ok(CHAT_ACCESS_LEVELS.every((access) => chatAccessSupported(provider, access)))
  for (const provider of ["opencode", "antigravity"] as const)
    assert.deepEqual(
      CHAT_ACCESS_LEVELS.filter((access) => chatAccessSupported(provider, access)),
      ["ask", "edits", "full"]
    )
})

test("new chats start on Auto, on the level chosen in Settings, or still asking", () => {
  assert.equal(defaultChatAccess(null), "auto")
  assert.equal(defaultChatAccess(settings()), "auto")
  assert.equal(defaultChatAccess(settings({ chatAccess: "ask" })), "ask")
  // Full access given to one provider isn't given to every new chat.
  assert.equal(
    defaultChatAccess(settings({ replyProvider: "claude-code", providerApprovalPolicies: { "claude-code": "full-access" } })),
    "auto"
  )
  // Codex asked unless told otherwise, so only its stricter choice was a choice.
  assert.equal(defaultChatAccess(settings({ providerApprovalPolicies: { codex: "on-request" } })), "auto")
  assert.equal(defaultChatAccess(settings({ providerApprovalPolicies: { codex: "untrusted" } })), "ask")
  const asks = settings({ replyProvider: "claude-code", providerApprovalPolicies: { "claude-code": "on-request" } })
  assert.equal(defaultChatAccess(asks), "ask")
  assert.equal(defaultChatAccess({ ...asks, chatAccess: "auto" }), "auto")
})

test("a chat from before there were levels can do no more than it could", () => {
  assert.equal(savedChatAccess({}, null), "ask")
  assert.equal(savedChatAccess({}, settings({ chatAccess: "full" })), "ask")
  assert.equal(savedChatAccess({ agentAutonomy: "project" }, null), "ask")
  assert.equal(savedChatAccess({ agentAutonomy: "full" }, null), "full")
  assert.equal(savedChatAccess({ agentPlanFirst: true, workingProjectId: "p" }, null), "plan")
  // One that built a lab and then planned first had to have its plan approved.
  assert.equal(
    savedChatAccess({ agentAutonomy: "full", agentPlanFirst: true, workingProjectId: "p" }, null),
    "plan"
  )
  // Plan first did nothing without a project.
  assert.equal(savedChatAccess({ agentPlanFirst: true }, null), "ask")
  const claudeFull = settings({ providerApprovalPolicies: { "claude-code": "full-access" } })
  assert.equal(savedChatAccess({ providerId: "claude-code" }, claudeFull), "full")
  assert.equal(savedChatAccess({ providerId: "codex" }, claudeFull), "ask")
  // A saved level wins over everything older.
  assert.equal(savedChatAccess({ agentAccess: "ask", agentAutonomy: "full" }, claudeFull), "ask")
})

test("only the levels themselves are accepted from outside", () => {
  assert.ok(CHAT_ACCESS_LEVELS.every(isChatAccess))
  for (const value of ["approval", "Auto", "", undefined, null, 1, ["auto"]]) assert.equal(isChatAccess(value), false)
  assert.deepEqual(CHAT_ACCESS_LEVELS.map(chatAutonomy), ["approval", "approval", "approval", "approval", "full"])
})
