/** Checks that an unsent message put back in a new composer still means what was picked for it. */
import assert from "node:assert/strict"
import path from "node:path"
import test from "node:test"
import { build } from "esbuild"

import type * as DraftMentions from "../components/chat/draft-mentions.ts"

const root = path.resolve(import.meta.dirname, "..")
const bundle = await build({
  entryPoints: [path.join(root, "components/chat/draft-mentions.ts")],
  bundle: true,
  write: false,
  format: "esm",
  alias: { "@": root },
})
const { draftMentions, rememberDraft } = (await import(
  `data:text/javascript,${encodeURIComponent(bundle.outputFiles[0].text)}`
)) as typeof DraftMentions

/** A lesson called "Week 1" in one of several projects. */
const week = (id: string): DraftMentions.DraftMention => ({ type: "lesson", id, label: "Week 1", projectId: `p${id}` })

test("each unsent message keeps its own meaning of a name", () => {
  rememberDraft({}, "Explain @Week 1", [week("a")])
  rememberDraft({}, "Quiz me on @Week 1", [week("b")])
  assert.deepEqual(draftMentions("Explain @Week 1"), [week("a")])
  assert.deepEqual(draftMentions("Quiz me on @Week 1"), [week("b")])
  assert.deepEqual(draftMentions("Something else about @Week 1"), [])
})

test("the same words about two lessons mean neither, and one again once the other is sent", () => {
  const first = {}
  const second = {}
  rememberDraft(first, "Help with @Week 1", [week("a")])
  rememberDraft(second, "Help with @Week 1", [week("b")])
  assert.deepEqual(draftMentions("Help with @Week 1"), [])
  // Sending clears the composer.
  rememberDraft(first, "", [])
  assert.deepEqual(draftMentions("Help with @Week 1"), [week("b")])
})

test("a pane opened again takes over its message", () => {
  const reopened = {}
  rememberDraft({}, "Test me on @Week 1", [week("a")])
  rememberDraft(reopened, "Test me on @Week 1", [week("a")])
  rememberDraft(reopened, "", [])
  assert.deepEqual(draftMentions("Test me on @Week 1"), [])
})
