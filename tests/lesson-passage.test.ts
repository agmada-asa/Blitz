/**
 * Covers the text rules behind quoting a lesson into the side chat: which
 * sentence a position falls in, and how captured text is tidied and bounded.
 */

import assert from "node:assert/strict"
import test from "node:test"

import {
  findPhrase,
  findQuote,
  hasCopiedMath,
  MAX_PASSAGE_CHARACTERS,
  normalizePassage,
  sentenceBoundsAt,
} from "../lib/lesson-passage.ts"

/** Reads the sentence around an offset. */
function sentenceAt(text: string, offset: number): string {
  const { start, end } = sentenceBoundsAt(text, offset)
  return text.slice(start, end)
}

const PARAGRAPH =
  "A default constructor takes no arguments. Copying uses T(const T&), e.g. when passing by value. Moving is cheaper."

test("finds the sentence around a position", () => {
  assert.equal(sentenceAt(PARAGRAPH, 0), "A default constructor takes no arguments.")
  assert.equal(
    sentenceAt(PARAGRAPH, PARAGRAPH.indexOf("passing")),
    "Copying uses T(const T&), e.g. when passing by value."
  )
  assert.equal(sentenceAt(PARAGRAPH, PARAGRAPH.indexOf("cheaper")), "Moving is cheaper.")
})

test("keeps a position at or past the end inside the last sentence", () => {
  assert.equal(sentenceAt(PARAGRAPH, PARAGRAPH.length), "Moving is cheaper.")
  assert.equal(sentenceAt(PARAGRAPH, PARAGRAPH.length + 50), "Moving is cheaper.")
  assert.equal(sentenceAt(PARAGRAPH, -3), "A default constructor takes no arguments.")
})

test("leaves whitespace out of a sentence and handles empty text", () => {
  assert.equal(sentenceAt("  Only this.\n", 4), "Only this.")
  assert.deepEqual(sentenceBoundsAt("", 0), { start: 0, end: 0 })
})

test("tidies captured text while keeping its line breaks", () => {
  assert.equal(
    normalizePassage("  Operation |   Purpose \n\n\n T() | Create \n"),
    "Operation | Purpose\nT() | Create"
  )
  assert.equal(normalizePassage(" \n \n"), "")
})

test("finds the passage a question's topic is about", () => {
  const passages = [
    "A message is broken into packets.",
    "Transmission delays are the time to push every bit onto the link.",
    "Propagation delay is the time one bit takes to cross it.",
  ]
  assert.equal(findPhrase(passages, "Transmission delay"), 1)
  assert.equal(findPhrase(passages, "Propagation of a delay"), 2)
  assert.equal(findPhrase(passages, "Congestion windows"), -1)
  assert.equal(findPhrase(passages, " "), -1)
  assert.equal(findPhrase([], "Transmission delay"), -1)
})

/** Reads the part of a text a quote was found at. */
function quotedIn(text: string, quote: string): string | null {
  const found = findQuote(text, quote)
  return found && text.slice(found.start, found.end)
}

test("finds a quote with maths whatever its spacing", () => {
  const text = "The quadratic $ax^2 + bx = 0$ has\ntwo roots.\n$x = 1$\nDone."
  assert.equal(quotedIn(text, "$ax^2+bx = 0$ has two"), "$ax^2 + bx = 0$ has\ntwo")
  assert.equal(quotedIn(text, "roots.\n\n$x = 1$"), "roots.\n$x = 1$")
  assert.equal(quotedIn(text, "the QUADRATIC"), "The quadratic")
  assert.equal(quotedIn(text, "three roots"), null)
  assert.equal(quotedIn(text, " \n"), null)
  assert.equal(quotedIn("", "roots"), null)
})

test("finds a formula the browser copied in italic letters", () => {
  assert.equal(quotedIn("So ax2 + b holds.", "𝑎 𝑥 2 + 𝑏"), "ax2 + b")
  assert.equal(quotedIn("So 𝑎𝑥 holds.", "ax"), "𝑎𝑥")
  assert.ok(hasCopiedMath("over 𝑛 n items"))
  assert.ok(!hasCopiedMath("over $n$ items"))
})

test("passes over a match the quote can't have come from", () => {
  const text = "running over nn items"
  assert.equal(findQuote(text, "𝑛\nn")?.start, 2)
  assert.equal(findQuote(text, "𝑛\nn", { accepts: (start) => start > 9 })?.start, 13)
  assert.equal(findQuote(text, "𝑛\nn", { accepts: () => false }), null)
})

test("places a long quote by its opening only when asked", () => {
  const text = "A sentence long enough to be recognised by its opening, then more."
  const changed = "A sentence long enough to be recognised by its beginning…"
  assert.equal(findQuote(text, changed), null)
  assert.equal(findQuote(text, changed, { byOpening: true })?.start, 0)
  assert.equal(findQuote(text, "A sentence short", { byOpening: true }), null)
})

test("cuts a long passage to what a saved annotation accepts", () => {
  const passage = normalizePassage("word ".repeat(2_000))
  assert.ok(passage.length <= MAX_PASSAGE_CHARACTERS)
  assert.ok(passage.endsWith("…"))
})
