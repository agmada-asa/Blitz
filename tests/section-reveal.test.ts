/**
 * Checks how a lesson section that was already written is split up to arrive:
 * phrases in reading order, with questions and tables whole. No test DOM is
 * installed, so a few plain objects stand in for the drawn section.
 */
import assert from "node:assert/strict"
import test from "node:test"

import { endsPhrase, sectionPieces } from "../lib/client/section-reveal.ts"

/** An element of a drawn section, named like the selector that finds it. */
type Fake = { name: string; children: Fake[]; textContent: string; matches: (selector: string) => boolean }

/** Makes an element from what is in it; a string is its words, each in an element of its own. */
function el(name: string, ...inside: (Fake | string)[]): Fake {
  const children = inside.flatMap((part) =>
    typeof part === "string" ? part.split(" ").map((word) => ({ ...el(".word-in"), textContent: word })) : [part]
  )
  return {
    name,
    children,
    textContent: children.map(({ textContent }) => textContent).join(" "),
    matches: (selector) => selector.split(", ").includes(name),
  }
}

/** Lists what comes in together, by its words or its name. */
function pieces(...body: Fake[]): string[] {
  return sectionPieces(el("div", ...body) as unknown as Element).map(({ elements, card }) =>
    card
      ? `[${elements.map((element) => (element as unknown as Fake).name).join(" ")}]`
      : elements.map((element) => {
          const { name, textContent } = element as unknown as Fake
          return name === ".word-in" ? textContent : `<${name}>`
        }).join(" ")
  )
}

test("a sentence comes in by its phrases, at most six words at a time", () => {
  assert.deepEqual(pieces(el("p", "Each layer does one job, uses the layer below it and knows nothing else.")), [
    "Each layer does one job,", "uses the layer below it and", "knows nothing else.",
  ])
  assert.ok(endsPhrase("it.”", 1))
  assert.ok(!endsPhrase("3.5", 1))
})

test("a phrase carries on through bold text and links, and ends with its paragraph", () => {
  assert.deepEqual(pieces(el("p", "The", el("strong", "transport layer"), el("button")), el("p", "Then the rest")), [
    "The transport layer <button>", "Then the rest",
  ])
})

test("a bullet's dot comes in with its first words", () => {
  assert.deepEqual(
    pieces(el("ul", el("li", el("p", "Layers, then headers"), el("ul", el("li", "A nested one"))))),
    ["<li> Layers,", "then headers", "<li> A nested one"]
  )
})

test("questions, tables and formulas come in whole, in their place", () => {
  assert.deepEqual(
    pieces(el("p", "Try this"), el("[data-ask-block]", el("p", "Which one?")), el(".markdown-table"), el("p", "Good")),
    ["Try this", "[[data-ask-block]]", "[.markdown-table]", "Good"]
  )
})
