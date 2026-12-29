/**
 * Tests which annotation a reply's `annotation:` link opens when a chat has
 * several sets of notes, each numbered from 1, including replies written
 * before links carried ids, and the history replayed for a rebuilt session.
 */

import assert from "node:assert/strict"
import test from "node:test"

import {
  annotationLinkTarget,
  findLinkedAnnotation,
  linkableAnnotations,
  replayedAnnotationsText,
} from "../lib/annotation-links.ts"

/** A note numbered within its own message. */
function note(id: string, number: number | undefined, text: string) {
  return { id, number, messageId: `reply-of-${id}`, selectedText: text, note: `about ${text}`, createdAt: 1 }
}

/** A chat with two sets of notes, each with its own Annotation 1, and a reply after each. */
const chat = [
  { role: "user" as const },
  { role: "assistant" as const },
  { role: "user" as const, annotations: [note("a1", 1, "first set one"), note("a2", 2, "first set two")] },
  { role: "assistant" as const },
  { role: "user" as const, annotations: [note("b1", 1, "second set one")] },
  { role: "assistant" as const },
  { role: "user" as const, annotations: [note("c1", 1, "not answered yet")] },
]

test("a link by number opens the note in the set the reply answered", () => {
  assert.equal(findLinkedAnnotation("1", linkableAnnotations(chat, 3))?.id, "a1")
  assert.equal(findLinkedAnnotation("1", linkableAnnotations(chat, 5))?.id, "b1")
})

test("a number missing from the set it answered falls back to the newest earlier set", () => {
  assert.equal(findLinkedAnnotation("2", linkableAnnotations(chat, 5))?.id, "a2")
})

test("a link by id opens that note from any earlier set", () => {
  const links = linkableAnnotations(chat, 5)
  assert.equal(findLinkedAnnotation("a1", links)?.id, "a1")
  assert.equal(findLinkedAnnotation("b1", links)?.id, "b1")
})

test("notes sent after a reply, and missing ones, open nothing", () => {
  assert.equal(findLinkedAnnotation("c1", linkableAnnotations(chat, 5)), undefined)
  assert.equal(findLinkedAnnotation("1", linkableAnnotations(chat, 1)), undefined)
  assert.equal(findLinkedAnnotation("9", linkableAnnotations(chat, 5)), undefined)
  assert.equal(findLinkedAnnotation("1", undefined), undefined)
})

test("a note saved without a number takes its place in its own message", () => {
  const old = [
    { role: "user" as const, annotations: [note("x1", undefined, "a"), note("x2", undefined, "b")] },
    { role: "assistant" as const },
    { role: "user" as const, annotations: [note("y1", undefined, "c")] },
    { role: "assistant" as const },
  ]
  const links = linkableAnnotations(old, 3)
  assert.deepEqual(
    links.map(({ id, number }) => [id, number]),
    [["y1", 1], ["x1", 1], ["x2", 2]]
  )
  assert.equal(findLinkedAnnotation("2", links)?.id, "x2")
})

test("an id that can't sit in a Markdown link is linked by its number", () => {
  assert.equal(annotationLinkTarget({ id: "3f2a-uuid_1", number: 1 }, 0), "3f2a-uuid_1")
  assert.equal(annotationLinkTarget({ id: "has space", number: 4 }, 0), "4")
  assert.equal(annotationLinkTarget({ id: "a)b" }, 2), "3")
})

test("replayed history keeps each note's link", () => {
  assert.equal(
    replayedAnnotationsText([note("a1", 1, "words"), note("a2", undefined, "more")]),
    '[Annotation 1](annotation:a1) on your words "words": about words\n\n' +
      '[Annotation 2](annotation:a2) on your words "more": about more'
  )
  assert.equal(replayedAnnotationsText([]), "")
})
