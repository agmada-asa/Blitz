/** Checks that a reply is shown a phrase at a time, and never with half of its Markdown showing. */

import assert from "node:assert/strict"
import test from "node:test"

import { landingLength, nextStop, revealStops } from "../lib/reveal-text.ts"

/** Splits a text at its stops, to read what arrives together. */
function phrases(text: string, done = true): string[] {
  let from = 0
  return revealStops(text, done).map((stop) => {
    const part = text.slice(from, stop)
    from = stop
    return part
  })
}

/** Everything shown while the text is still being written. */
function shownSoFar(text: string): string {
  return text.slice(0, revealStops(text, false).at(-1) ?? 0)
}

test("a sentence arrives in phrases, broken at punctuation or after a few words", () => {
  assert.deepEqual(phrases("Yes, a heap keeps its smallest value on top. Next"), [
    "Yes,",
    " a heap keeps its smallest value",
    " on top.",
    " Next",
  ])
})

test("everything is shown once nothing more is coming, whatever it holds", () => {
  for (const text of [
    "",
    " ",
    "One",
    "Trailing space ",
    "Two\n\n",
    "An **unclosed bold",
    "[half a link](http://",
    "```ts\nconst a = 1",
    "```quiz\n{",
    "| a | b |",
    "$$x = ",
    "- ",
    "# ",
    "\\",
    "`",
    "*",
    "Costs $5 and $6.",
    "a\n\n$$\nx\n$$\n\nb",
    "> quoted\n> more",
    "1. One\n2. Two\n   - Three",
    "é 👩‍💻 ok",
  ]) {
    const stops = revealStops(text, true)
    assert.equal(stops.at(-1) ?? 0, text.length, JSON.stringify(text))
    assert.deepEqual(stops, [...new Set(stops)].sort((a, b) => a - b), JSON.stringify(text))
  }
})

test("a word still being written waits, and so does what it is part of", () => {
  assert.equal(shownSoFar("The answer is fou"), "")
  assert.equal(shownSoFar("First, the answer is fou"), "First,")
  assert.equal(shownSoFar("Done. See [the lect"), "Done.")
  assert.equal(shownSoFar("Done. See [the lecture](citation:a"), "Done.")
  assert.equal(shownSoFar("Done. This is **very impor"), "Done.")
  assert.equal(shownSoFar("Done. Run `npm te"), "Done.")
  assert.equal(shownSoFar("Done. Then $x + y"), "Done.")
  assert.equal(shownSoFar("Done. Then \\(x + y"), "Done.")
  assert.equal(shownSoFar("Done.\n\n$$\nx = y\n"), "Done.")
  assert.equal(shownSoFar("Done.\n\n- "), "Done.")
  assert.equal(shownSoFar("Done.\n\n##"), "Done.")
})

test("a link, bold words and a formula each arrive whole", () => {
  assert.deepEqual(phrases("See [week two slides](citation:a1) now."), ["See [week two slides](citation:a1) now."])
  assert.deepEqual(phrases("It is $a, b, c$ here."), ["It is $a, b, c$ here."])
  assert.deepEqual(phrases("**One, two, three** four."), ["**One, two, three** four."])
  assert.deepEqual(phrases("So\n\n$$\na, b\n\n+ c\n$$\n\nend."), ["So", "\n\n$$\na, b\n\n+ c\n$$", "\n\nend."])
})

test("dollars, stars and underscores that open nothing hold nothing back", () => {
  assert.equal(shownSoFar("It costs $5, or $6 with the book, and "), "It costs $5, or $6 with the book,")
  assert.equal(shownSoFar("So 2 * 3 is six, and "), "So 2 * 3 is six,")
  assert.equal(shownSoFar("Call read_file_now first, then "), "Call read_file_now first,")
  // Never closed on its own line, so it never will be.
  assert.equal(shownSoFar("A stray `tick here.\nThen more, and"), "A stray `tick here.\nThen more,")
})

test("something opened and never closed is shown in the end", () => {
  const long = `Start. The **word ${"goes on ".repeat(40)}`
  assert.ok(shownSoFar(long).length > 100)
})

test("a table arrives a row at a time, once it is known to be one", () => {
  assert.equal(shownSoFar("Here:\n\n| a | b |\n"), "Here:")
  assert.equal(shownSoFar("Here:\n\n| a | b |\n| - |"), "Here:")
  assert.deepEqual(phrases("| a | b |\n| - | - |\n| 1 | 2 |\n| 3", false), ["| a | b |\n| - | - |\n", "| 1 | 2 |\n"])
})

test("code arrives a line at a time, whatever is in it", () => {
  assert.deepEqual(phrases("```py\na = **b\n\n| c\n```\nThen.", false), [
    "```py\n",
    "a = **b\n",
    "\n",
    "| c\n",
    "```\n",
  ])
  assert.equal(shownSoFar("Look:\n\n```py"), "Look:")
})

test("a question shows its placeholder at once, and a formula waits to be finished", () => {
  const quiz = 'Try this:\n\n```quiz\n{"question": "What'
  assert.equal(shownSoFar(quiz), quiz)
  assert.equal(shownSoFar("So:\n\n```math\nx = "), "So:")
  assert.equal(shownSoFar("So:\n\n```math\nx = 1\n```\n"), "So:\n\n```math\nx = 1\n```\n")
})

test("walking the stops takes more at a time the further behind it is", () => {
  const stops = [5, 10, 15, 20]
  assert.equal(nextStop(stops, 0), 5)
  assert.equal(nextStop(stops, 7), 10)
  assert.equal(nextStop(stops, 20), 20)
  assert.equal(nextStop(stops, 0, 2), 10)
  assert.equal(nextStop([], 0), 0)
})

test("a reply lands at once only when it was written before it was asked for", () => {
  const section = `${"Each layer does one job. ".repeat(16)}The next is $x`
  assert.equal(landingLength(section, false), section.length)
  assert.equal(section.slice(0, landingLength(section, true)).endsWith("one job."), true, "Half a formula waits")
  assert.equal(landingLength("Each layer does", true), 0)
  assert.equal(landingLength("Short recap.", false), 12)
  assert.equal(landingLength("  \n", false), 0)
})
