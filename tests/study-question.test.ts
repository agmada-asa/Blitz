/**
 * Verifies the one question shape every question screen uses: that questions
 * from drills, Review and session decks convert the same way, and that answers
 * reach the server in the form it scores.
 */

import assert from "node:assert/strict"
import test from "node:test"

import {
  answerValue,
  checkedAnswer,
  questionFromCard,
  questionFromSession,
} from "../lib/study-question.ts"

test("true or false questions get their two options wherever they come from", () => {
  const options = [
    { id: "true", text: "True" },
    { id: "false", text: "False" },
  ]
  const session = questionFromSession(
    { itemId: "q", conceptId: "c", type: "true-false", title: "Heaps", prompt: "Is it?", unitId: "u", unitTitle: "Week 4" },
    "p"
  )
  assert.deepEqual(session.options, options)
  assert.equal(session.unitTitle, "Week 4")
  const card = questionFromCard({
    id: "q",
    projectId: "p",
    conceptId: "c",
    title: "Heaps",
    sourceLabel: "Week 4",
    sourceIds: [],
    type: "true-false",
    question: "Is it?",
  })
  assert.deepEqual(card.options, options)
  // An item no unit teaches has nowhere to link back to.
  assert.equal(card.unitId, undefined)
})

test("answers reach the server in the form it scores", () => {
  assert.equal(answerValue("true-false", ["true"]), true)
  assert.equal(answerValue("true-false", ["false"]), false)
  assert.equal(answerValue("single-choice", ["b"]), "b")
  assert.deepEqual(answerValue("multiple-answer", ["a", "c"]), ["a", "c"])
  assert.deepEqual(answerValue("cloze", ["heap"]), ["heap"])
})

test("a checked answer carries the key in one form", () => {
  const question = questionFromSession(
    { itemId: "q", conceptId: "c", type: "true-false", title: "Heaps", prompt: "Is it?" },
    "p"
  )
  assert.deepEqual(
    checkedAnswer(question, { isCorrect: false, feedback: { correctAnswer: false, body: "Because." } }),
    {
      correct: false,
      explanation: "Because.",
      answerKey: {
        type: "true-false",
        options: question.options,
        prompts: undefined,
        correctOptionIds: ["false"],
        acceptedAnswers: undefined,
      },
    }
  )
  assert.deepEqual(checkedAnswer(question, { isCorrect: true }).answerKey.correctOptionIds, [])
})
