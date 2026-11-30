/** Checks choice option ordering: shuffling, positional options, saved cards, and exam papers. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { parseExamPaper } from "../lib/exam.ts"
import {
  cardOptionsForDisplay,
  hasPositionalOption,
  inWrittenOrder,
  refersToOptionPositions,
  shuffleChoiceOptions,
} from "../lib/option-order.ts"

/** Labels texts "a", "b", … in written order. */
function written(texts: string[]) {
  return texts.map((text, index) => ({ id: String.fromCharCode(97 + index), text }))
}

test("recognizes options that refer to other options", () => {
  for (const text of [
    "All of the above",
    "None of the above.",
    "Both of these",
    "Options A and C",
    "A and B",
    "Both A and B",
    "B, C",
  ])
    assert.equal(hasPositionalOption([text]), true, text)
  for (const text of ["O(n log n)", "A binary search tree", "Merge sort and quicksort", "a + b"])
    assert.equal(hasPositionalOption([text]), false, text)
})

test("keeps written order when an option is positional", () => {
  const options = written(["Stack", "Queue", "Heap", "All of the above"])
  assert.deepEqual(shuffleChoiceOptions(options, "Which are abstract data types?"), options)
})

test("orders the same option set the same way whatever order it arrives in", () => {
  const options = written(["O(1)", "O(log n)", "O(n)", "O(n log n)"])
  const once = shuffleChoiceOptions(options, "Seed")
  assert.deepEqual(shuffleChoiceOptions([...options].reverse(), "Seed"), once)
  assert.deepEqual(inWrittenOrder(once), options)
})

test("recognizes more ways of pointing at other options", () => {
  for (const text of ["All the above", "A, B and C", "Options B or D"])
    assert.equal(hasPositionalOption([text]), true, text)
})

test("recognizes text that names options by letter or position", () => {
  for (const text of [
    "Option B is wrong because it ignores the base case.",
    "The answer is (C).",
    "C is correct: heaps keep the minimum at the root.",
    "The answer is A.",
    "**A** is correct.",
    "Answer: B",
    "Which other option means the same thing as the first option?",
    "None of the options above use recursion.",
  ])
    assert.equal(refersToOptionPositions(text), true, text)
  for (const text of [
    "O(1) is right because the array is indexed directly.",
    "A heap keeps the minimum at the root.",
    "The answer is a stack, because it is last in, first out.",
    "Which data structure is last in, first out?",
    undefined,
  ])
    assert.equal(refersToOptionPositions(text), false, String(text))
})

test("keeps written order when the question names an option by position", () => {
  const options = written(["Stack", "LIFO data structure", "Queue", "Heap"])
  assert.deepEqual(
    shuffleChoiceOptions(options, "Which other option means the same thing as the first option?"),
    options
  )
})

test("keeps written order when the explanation names options by letter", () => {
  const options = written(["Stack", "Queue", "Heap", "Tree"])
  assert.deepEqual(
    shuffleChoiceOptions(options, "Which is LIFO?", "Option A is right: a stack is last in, first out."),
    options
  )
})

test("saved choice cards are shuffled and other cards are left alone", () => {
  const options = written(["right", "wrong 1", "wrong 2", "wrong 3"])
  const question = "Which is right?"
  const body = "The first one is right."
  assert.deepEqual(
    cardOptionsForDisplay({ type: "single-choice", options, question, body }),
    shuffleChoiceOptions(options, question, body)
  )
  assert.deepEqual(cardOptionsForDisplay({ type: "ordering", options, question, body }), options)
  assert.equal(cardOptionsForDisplay({ type: "single-choice", question, body }), undefined)
  // A saved explanation that names a letter keeps the card in written order.
  assert.deepEqual(
    cardOptionsForDisplay({ type: "single-choice", options, question, body: "Option A is right." }),
    options
  )
})

test("past papers keep the paper's order and mocks shuffle with the full prompt", () => {
  const options = ["O(1)", "O(log n)", "O(n)", "O(n log n)"]
  const questions = Array.from({ length: 12 }, (_, index) => ({
    number: String(index + 1),
    type: "single-choice",
    marks: 1,
    prompt: `Question ${index + 1}: what is the cost of operation ${index + 1}?`,
    options,
    answer: 0,
    explanation: "O(1) is right.",
    concept: "Complexity",
  }))
  const reply = JSON.stringify({ title: "Paper", questions })

  const past = parseExamPaper(reply, { kind: "past", unitKeys: [], hasSolutions: false })
  for (const question of past.questions)
    assert.deepEqual(question.options?.map((option) => option.text), options)

  const mock = parseExamPaper(reply, { kind: "mock", unitKeys: [], hasSolutions: false })
  const orders = new Set(
    mock.questions.map((question) => question.options?.map((option) => option.text).join("|"))
  )
  // Questions sharing an option set no longer all show it the same way.
  assert.ok(orders.size > 1)
  for (const question of mock.questions) {
    const correct = question.options?.find((option) => option.id === question.correctOptionIds?.[0])
    assert.equal(correct?.text, "O(1)")
  }
})
