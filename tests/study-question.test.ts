/**
 * Verifies the one question shape every question screen uses: that questions
 * from drills, Review and session decks convert the same way, that answers
 * reach the server in the form it scores, and that long questions keep only
 * their first line as a heading.
 */

import assert from "node:assert/strict"
import test from "node:test"

import {
  answerValue,
  checkedAnswer,
  questionFromCard,
  questionFromSession,
  splitQuestion,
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

test("only a question's first paragraph is its heading", () => {
  assert.deepEqual(splitQuestion("What is a heap?"), { heading: "What is a heap?", rest: "" })
  assert.deepEqual(splitQuestion("What does this print?\n```py\nprint(1)\n```"), {
    heading: "What does this print?",
    rest: "```py\nprint(1)\n```",
  })
  assert.deepEqual(splitQuestion("A queue holds:\n\n1, 2, 3\n\nWhat is next?"), {
    heading: "A queue holds:",
    rest: "1, 2, 3\n\nWhat is next?",
  })
  assert.deepEqual(splitQuestion("```\nx\n```"), { heading: "", rest: "```\nx\n```" })
  assert.deepEqual(splitQuestion("Compare:\n- a\n- b"), { heading: "Compare:", rest: "- a\n- b" })
})
