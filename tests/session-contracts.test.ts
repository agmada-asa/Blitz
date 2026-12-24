/** Focused tests for retry identity. */

import assert from "node:assert/strict"
import test from "node:test"

import {
  createAttemptId,
  makeAnswerSubmission,
  type SessionQuestion,
} from "../lib/learning/session-contracts.ts"

const question: SessionQuestion = {
  itemId: "item-1",
  conceptId: "concept-1",
  type: "single-choice",
  title: "A concept",
  prompt: "Which option?",
  options: [{ id: "a", text: "A" }],
}

test("attempt identity and timestamp stay stable for retry payloads", () => {
  const first = makeAnswerSubmission(
    "session-1",
    question,
    "a",
    1_700_000_000_000
  )
  const retry = makeAnswerSubmission(
    "session-1",
    question,
    "a",
    1_700_000_000_000
  )

  assert.equal(first.attemptId, retry.attemptId)
  assert.equal(first.attemptId, createAttemptId("session-1", "item-1", "a"))
  assert.notEqual(
    first.attemptId,
    createAttemptId("session-1", "item-1", "different")
  )
  assert.deepEqual(first, retry)
})
