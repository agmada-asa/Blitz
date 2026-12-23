/** Verifies what the sharing dialogs and a received lesson say for one, some, all and none. */

import assert from "node:assert/strict"
import test from "node:test"
import type { ShareContents } from "../lib/share/contents.ts"
import { receivedLessonIntro, receivedLessonStatus, sharePartRows, shareSummary } from "../lib/share/words.ts"

const unit: ShareContents = {
  kind: "unit",
  title: "Week 1",
  units: [{ id: "u", title: "Week 1", lesson: { sections: 5, written: 4, size: 10 }, practice: { questions: 8, cards: 0, size: 10 } }],
  sources: [],
  exams: [],
  labs: [],
  recordings: [],
}

test("a unit lists only the parts it has", () => {
  assert.deepEqual(
    sharePartRows(unit).map(({ part, detail }) => [part, detail]),
    [
      ["lessons", "4 of 5 sections written. Their Blitz can write the other one"],
      ["practice", "8 questions"],
    ]
  )
})

test("what is left out is always said", () => {
  assert.match(shareSummary(unit), /answers, progress and chats aren't included/)
  assert.match(shareSummary({ ...unit, kind: "lab" }), /runs its code/)
  assert.match(shareSummary({ ...unit, kind: "recording" }), /not the audio/)
})

test("a received lesson says how much of it is written", () => {
  assert.equal(receivedLessonStatus(5, 5), "Lesson ready")
  assert.equal(receivedLessonStatus(4, 5), "Lesson ready, 4 of 5 sections written")
  assert.equal(receivedLessonStatus(0, 5), "Lesson planned")
  assert.equal(
    receivedLessonIntro(4, 5, true),
    "4 of 5 sections are written. The quick check shows if you need the other one."
  )
  assert.equal(
    receivedLessonIntro(2, 5, true),
    "2 of 5 sections are written. The quick check shows if you need the other 3."
  )
  assert.equal(receivedLessonIntro(5, 5, true), "All 5 sections are written. The quick check shows which you need.")
  assert.equal(
    receivedLessonIntro(4, 5, false),
    "4 of 5 sections are written. Blitz writes the rest as you reach them."
  )
})
