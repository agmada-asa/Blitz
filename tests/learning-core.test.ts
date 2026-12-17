/** Tests the portable answer and review scheduling rules. */

import assert from "node:assert/strict"
import test from "node:test"
import {
  applyReviewEvent,
  createReviewState,
  evaluateAnswer,
  type Question,
} from "../lib/learning/core.ts"
import { recallProbability } from "../lib/learning/fsrs.ts"

const NOW = 1_800_000_000_000

test("single-choice and true-false answers normalize to scored results", () => {
  const single: Question = {
    id: "q1",
    conceptId: "c1",
    prompt: "Pick one",
    type: "single-choice",
    options: [
      { id: "a", text: "A" },
      { id: "b", text: "B" },
    ],
    correctOptionId: "b",
  }
  assert.equal(evaluateAnswer(single, { optionId: "b" }).status, "correct")
  assert.equal(evaluateAnswer(single, "a").status, "incorrect")
  const truth: Question = {
    id: "q2",
    conceptId: "c2",
    prompt: "Is it true?",
    type: "true-false",
    correctAnswer: true,
  }
  assert.equal(evaluateAnswer(truth, true).status, "correct")
  assert.equal(evaluateAnswer(truth, "true").reason, "wrong-answer-shape")
})

test("multiple-answer scoring requires an exact set and rejects duplicates", () => {
  const question: Question = {
    id: "q3",
    conceptId: "c3",
    prompt: "Pick both",
    type: "multiple-answer",
    options: [
      { id: "a", text: "A" },
      { id: "b", text: "B" },
      { id: "c", text: "C" },
    ],
    correctOptionIds: ["a", "c"],
  }
  assert.equal(evaluateAnswer(question, ["c", "a"]).status, "correct")
  assert.equal(evaluateAnswer(question, ["a"]).status, "incorrect")
  assert.equal(
    evaluateAnswer(question, ["a", "a", "c"]).reason,
    "duplicate-option"
  )
  assert.equal(evaluateAnswer(question, ["a", "x"]).reason, "unknown-option")
})

test("written questions are explicitly project-activity questions", () => {
  const question: Question = {
    id: "q4",
    conceptId: "c4",
    prompt: "Name it",
    type: "written",
    context: "project-activity",
    acceptedAnswers: ["Ada Lovelace"],
  }
  assert.equal(evaluateAnswer(question, "  ADA   LOVELACE ").status, "correct")
})

test("skip and exposure never change review evidence", () => {
  const initial = createReviewState("c1", NOW)
  assert.deepEqual(
    applyReviewEvent(initial, { type: "skip", occurredAt: NOW + 1 }),
    initial
  )
  assert.deepEqual(
    applyReviewEvent(initial, { type: "exposure", occurredAt: NOW + 2 }),
    initial
  )
})

test("correct and incorrect answers progress the deterministic schedule", () => {
  const initial = createReviewState("c1", NOW)
  const correct = applyReviewEvent(initial, {
    type: "answer",
    outcome: "correct",
    occurredAt: NOW,
  })
  assert.equal(correct.attemptCount, 1)
  assert.equal(correct.consecutiveCorrect, 1)
  // FSRS: a first right answer on a new concept is next due in two days.
  assert.equal(correct.dueAt, NOW + 2 * 24 * 60 * 60 * 1000)
  assert.ok(correct.memory && correct.memory.stability > 0)
  const incorrect = applyReviewEvent(correct, {
    type: "answer",
    outcome: "incorrect",
    occurredAt: NOW + 1,
  })
  assert.equal(incorrect.incorrectCount, 1)
  assert.equal(incorrect.consecutiveCorrect, 0)
  assert.equal(incorrect.dueAt, NOW + 1 + 10 * 60 * 1000)
})

test("a late answer is applied at the latest known time and never rewinds the due date", () => {
  const answered = applyReviewEvent(createReviewState("c1", NOW), {
    type: "answer",
    outcome: "correct",
    occurredAt: NOW,
  })
  const late = applyReviewEvent(answered, {
    type: "answer",
    outcome: "incorrect",
    occurredAt: NOW - 60_000,
  })
  assert.equal(late.lastAttemptAt, NOW)
  assert.equal(late.attemptCount, 2)
  assert.equal(late.dueAt, NOW + 10 * 60 * 1000)
  assert.throws(
    () => applyReviewEvent(answered, { type: "skip", occurredAt: Number.NaN }),
    /finite/
  )
})

test("FSRS grows intervals with each right answer and treats guesses as weaker", () => {
  let state = createReviewState("c1", NOW)
  const gaps: number[] = []
  let at = NOW
  for (let index = 0; index < 4; index++) {
    state = applyReviewEvent(state, { type: "answer", outcome: "correct", occurredAt: at })
    gaps.push(state.dueAt - at)
    at = state.dueAt
  }
  assert.ok(gaps.every((gap, index) => index === 0 || gap > gaps[index - 1]))
  assert.ok(gaps.at(-1)! <= 61 * 24 * 60 * 60 * 1000)

  const sure = applyReviewEvent(createReviewState("c2", NOW), {
    type: "answer",
    outcome: "correct",
    occurredAt: NOW,
  })
  const guessed = applyReviewEvent(createReviewState("c3", NOW), {
    type: "answer",
    outcome: "correct",
    occurredAt: NOW,
    confidence: "guess",
  })
  assert.ok(guessed.dueAt < sure.dueAt)
  assert.ok(guessed.memory!.stability < sure.memory!.stability)
})

test("recall probability falls over time and is zero before any answer", () => {
  const state = applyReviewEvent(createReviewState("c1", NOW), {
    type: "answer",
    outcome: "correct",
    occurredAt: NOW,
  })
  assert.equal(recallProbability(null, NOW), 0)
  const soon = recallProbability(state.memory, NOW + 60_000)
  const later = recallProbability(state.memory, NOW + 20 * 24 * 60 * 60 * 1000)
  assert.ok(soon > 0.95 && soon <= 1)
  assert.ok(later < soon)
})
