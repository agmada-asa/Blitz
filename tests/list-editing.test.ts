/** Checks how a list goes on, ends and nests while it is typed. The cursor is written as `|`. */
import assert from "node:assert/strict"
import test from "node:test"

import { continueList, shiftItem, type TextEdit } from "../lib/list-editing.ts"
import { parseMarkdown } from "../lib/markdown.ts"

/** Runs an edit on text with a `|` in it, and puts the cursor back in the result. */
const run = (marked: string, edit: (text: string, cursor: number) => TextEdit | undefined) => {
  const result = edit(marked.replace("|", ""), marked.indexOf("|"))
  return result && `${result.text.slice(0, result.cursor)}|${result.text.slice(result.cursor)}`
}
const newLine = (marked: string) => run(marked, continueList)
const moveIn = (marked: string) => run(marked, (text, cursor) => shiftItem(text, cursor, "in"))
const moveOut = (marked: string) => run(marked, (text, cursor) => shiftItem(text, cursor, "out"))

test("a new line starts the next item", () => {
  assert.equal(newLine("- one|"), "- one\n- |")
  assert.equal(newLine("+ one|"), "+ one\n+ |")
  assert.equal(newLine("- a\n  * one|"), "- a\n  * one\n  * |")
  assert.equal(newLine("9) nine|"), "9) nine\n10) |")
  assert.equal(newLine("- [x] done|"), "- [x] done\n- [ ] |")
  assert.equal(newLine("- ab|cd\nnext"), "- ab\n- |cd\nnext")
})

test("an empty item ends the list, one level at a time", () => {
  assert.equal(newLine("- one\n- |"), "- one\n\n|")
  assert.equal(newLine("- one\n\n- |"), "- one\n\n|")
  assert.equal(newLine("- [ ] |"), "|")
  assert.equal(newLine("- |\nafter"), "|\nafter")
  assert.equal(newLine("1. one\n   - |"), "1. one\n- |")
  assert.equal(newLine("1. a\n   1. b\n   2. |\n2. c"), "1. a\n   1. b\n2. |\n3. c")
})

test("what follows an ended list isn't part of it once sent", () => {
  const sent = parseMarkdown(newLine("- one\n- |")!.replace("|", "after"))
  assert.deepEqual(sent.map(({ type }) => type), ["list", "space", "paragraph"])
})

test("it is an ordinary new line outside an item's text", () => {
  for (const text of ["|- one", "-| one", "1|. one", "- [ |] one", "words|", "# title|", "-none|", "2024-01-01|", "|", "```\n- one|", "$$\n- one|\n$$", "- - -|"])
    assert.equal(newLine(text), undefined, text)
  assert.equal(newLine("```\n- one\n```\n- two|"), "```\n- one\n```\n- two\n- |")
})

test("the numbers below move along", () => {
  assert.equal(newLine("1. a|\n2. b\n3. c"), "1. a\n2. |\n3. b\n4. c")
  assert.equal(newLine("1. a|\n2. b\n\n7. other"), "1. a\n2. |\n3. b\n\n7. other")
  assert.equal(newLine("1. a|\n2) b"), "1. a\n2. |\n2) b")
  // 10 is wider than 9, so what is inside that item has to move to stay inside it.
  assert.equal(newLine("8. a|\n9. b\n   - in"), "8. a\n9. |\n10. b\n    - in")
})

test("Tab puts an item inside the one above, where Markdown nests it", () => {
  assert.equal(moveIn("- a\n- b|"), "- a\n  - b|")
  assert.equal(moveIn("1. a\n2. b|\n3. c"), "1. a\n   1. b|\n2. c")
  assert.equal(moveIn("1. a\n   1. b\n2. c|"), "1. a\n   1. b\n   2. c|")
  assert.equal(moveIn("- a\n- b|\n  - c\n- d"), "- a\n  - b|\n    - c\n- d")
  const [list] = parseMarkdown(moveIn("10. a\n11. b|")!.replace("|", ""))
  assert.equal(list.type === "list" && list.items.length, 1)
})

test("everything in an item moves with it, over blank lines too", () => {
  assert.equal(moveIn("- a\n- b|\n  ```\n  x\n\n  y\n  ```\n- c"), "- a\n  - b|\n    ```\n    x\n\n    y\n    ```\n- c")
  assert.equal(moveOut("- a\n  - b|\n\n    more"), "- a\n- b|\n\n  more")
  assert.equal(newLine("8. a|\n9. b\n\n   more"), "8. a\n9. |\n10. b\n\n    more")
})

test("an item is nested by where the text above it starts", () => {
  for (const text of ["-   a\n-   b|", "1.  a\n2.  b|", "-\ta\n-\tb|", "-      a\n- b|"]) {
    const [list] = parseMarkdown(moveIn(text)!.replace("|", ""))
    assert.equal(list.type === "list" && list.items.length, 1, text)
  }
  assert.equal(moveIn("-   a\n-   b|"), "-   a\n    -   b|")
})

test("what is inside an item stays inside when its number gets wider or it moves out", () => {
  assert.equal(newLine("9. a|\n   - in"), "9. a\n10. |\n    - in")
  assert.equal(moveOut("- a\n  1. b|\n  2. c\n     - d\n- e"), "- a\n1. b|\n   1. c\n      - d\n- e")
  assert.equal(moveOut("- a\n  1. b|\n     1. x\n  2. c"), "- a\n1. b|\n   1. x\n   2. c")
  assert.equal(moveOut("- a\n  - b|\n  - c"), "- a\n- b|\n  - c")
})

test("Shift and Tab take it out again", () => {
  assert.equal(moveOut("- a\n  - b|"), "- a\n- b|")
  assert.equal(moveOut("1. a\n   1. b|\n   2. c\n2. d"), "1. a\n2. b|\n   1. c\n3. d")
  assert.equal(moveOut("- a\n\t- b|"), "- a\n- b|")
})

test("Tab moves on where there is nothing to nest", () => {
  for (const text of ["- a|", "- a\n  - b|", "words|", "words\n- a|", "```\n- a\n- b|"]) assert.equal(moveIn(text), undefined, text)
  for (const text of ["- a|", "words|"]) assert.equal(moveOut(text), undefined, text)
})
