/**
 * Verifies the one question shape every question screen uses: that questions
 * from drills, Review and session decks convert the same way, that answers
 * reach the server in the form it scores, and that what a question asks is told
 * apart from the set-up, lists, formulas and code around it.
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

test("a question on its own is all that is asked", () => {
  assert.deepEqual(splitQuestion("What is a heap?"), { setup: "", ask: "What is a heap?", after: "" })
  assert.deepEqual(splitQuestion("  Name the layer.\n"), { setup: "", ask: "Name the layer.", after: "" })
  assert.deepEqual(splitQuestion("1. What is a heap?"), { setup: "", ask: "1. What is a heap?", after: "" })
  assert.deepEqual(splitQuestion(""), { setup: "", ask: "", after: "" })
})

test("set-up goes above the question, whatever it is made of", () => {
  assert.deepEqual(splitQuestion("A queue holds:\n\n1, 2, 3\n\nWhat is next?"), {
    setup: "A queue holds:\n\n1, 2, 3",
    ask: "What is next?",
    after: "",
  })
  assert.deepEqual(splitQuestion("Two designs.\n\n- **X:** £50k\n- **Y:** £45k\n\nWhich is **best**?"), {
    setup: "Two designs.\n\n- **X:** £50k\n- **Y:** £45k",
    ask: "Which is **best**?",
    after: "",
  })
  assert.deepEqual(splitQuestion("The cost is\n\n$$T(n) = 2T(n/2) + n$$\n\nWhat is $T(n)$?"), {
    setup: "The cost is\n\n$$T(n) = 2T(n/2) + n$$",
    ask: "What is $T(n)$?",
    after: "",
  })
  assert.deepEqual(splitQuestion("| a | b |\n|---|---|\n| 1 | 2 |\n\nPick the key."), {
    setup: "| a | b |\n|---|---|\n| 1 | 2 |",
    ask: "Pick the key.",
    after: "",
  })
})

test("a question that comes first stays first, with what it is about under it", () => {
  assert.deepEqual(splitQuestion("What does this print?\n```py\nprint(1)\n```"), {
    setup: "",
    ask: "What does this print?",
    after: "```py\nprint(1)\n```",
  })
  assert.deepEqual(splitQuestion("Compare:\n- a\n- b"), { setup: "", ask: "Compare:", after: "- a\n- b" })
  // A note at the end isn't the question.
  assert.deepEqual(splitQuestion("What does this print?\n\n```py\nprint(1)\n```\n\nAssume Python 3."), {
    setup: "",
    ask: "What does this print?",
    after: "```py\nprint(1)\n```\n\nAssume Python 3.",
  })
})

test("a question that a formula or code interrupts starts where it starts", () => {
  assert.deepEqual(splitQuestion("Take care.\n\nWhat is the derivative of\n\n$$f(x) = x^2$$\n\nat $x = 2$?"), {
    setup: "Take care.",
    ask: "What is the derivative of",
    after: "$$f(x) = x^2$$\n\nat $x = 2$?",
  })
  assert.equal(splitQuestion("Is the loop\n\n```py\nwhile x: pass\n```\n\nsafe to run?").ask, "Is the loop")
  // What follows asks for itself, or what comes before it doesn't.
  assert.equal(splitQuestion("When\n\n$$x = 2$$\n\nwhat is $y$?").ask, "what is $y$?")
  assert.equal(splitQuestion("The cost is\n\n$$T(n)$$\n\nwhere $n = 2$?").ask, "where $n = 2$?")
  assert.equal(splitQuestion("What is a heap?\n\n$$x$$\n\nis it full?").ask, "is it full?")
})

test("a question straight under a list isn't part of its last item", () => {
  assert.deepEqual(splitQuestion("- a\n- b\nWhich is next?"), {
    setup: "- a\n- b",
    ask: "Which is next?",
    after: "",
  })
  // One that wraps is still the item.
  assert.deepEqual(splitQuestion("Compare:\n- a\n- b that\n  wraps?"), {
    setup: "",
    ask: "Compare:",
    after: "- a\n- b that\n  wraps?",
  })
})

test("a question with no paragraph has nothing to set in bold", () => {
  assert.deepEqual(splitQuestion("```\nx\n```"), { setup: "```\nx\n```", ask: "", after: "" })
})
