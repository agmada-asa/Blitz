/** Checks how a chat's interactive pages are followed through its replies, and what they may report. */
import assert from "node:assert/strict"
import { test } from "node:test"
import type { VizBlock, VizUpdateBlock } from "../lib/interactive-blocks.ts"
import {
  branchedVizVersions,
  findVizPage,
  readVizNote,
  readVizOffers,
  readVizState,
  recalledAttachments,
  vizAttachmentError,
  vizAttachmentPage,
  vizPageName,
  VIZ_KEY_MAX_CHARS,
  VIZ_STATE_MAX_CHARS,
  vizPageAttachment,
  vizPages,
  vizPageState,
  vizStudy,
  type VizMessage,
} from "../lib/viz-pages.ts"

/** Builds a finished reply. */
const reply = (id: string, content: string, status = "completed"): VizMessage => ({
  id,
  role: "assistant",
  content,
  status,
})
/** Writes a `viz` fence. */
const viz = (info: string, body: string): string => `Text.\n\n\`\`\`viz ${info}\n${body}\n\`\`\`\n`
/** Builds a saved state for a page. */
const saved = (version: number, state: Record<string, unknown>) => ({ key: "paths", version, state, updatedAt: 1 })

const made = reply("m1", viz("#paths Shortest paths", "<p>one</p>"))
const changed = reply("m2", viz("#paths", '{"current":"C"}'))
const rewritten = reply("m3", viz("#paths", "<p>two</p>"))

test("a page lives in the latest reply that wrote or changed it", () => {
  const pages = vizPages([made, { ...changed, role: "user" }, changed])
  const page = pages.get("paths")!
  assert.equal(page.messageId, "m2")
  assert.equal(page.title, "Shortest paths")
  assert.equal(page.html, "<p>one</p>")
  assert.equal(page.version, 2)
  const first: VizBlock = { kind: "viz", id: "paths", title: "Shortest paths", html: "<p>one</p>" }
  const change: VizUpdateBlock = { kind: "viz-update", id: "paths", changes: { current: "C" } }
  assert.equal(findVizPage(pages, "m1", first)?.current, false)
  assert.equal(findVizPage(pages, "m2", change)?.current, true)
  assert.equal(findVizPage(vizPages([made]), "m1", first)?.current, true)
  // A page given no title is still called something.
  assert.equal(vizPages([reply("m1", viz("#shortest-paths", "<p>one</p>"))]).get("shortest-paths")?.title, "Shortest paths")
})

test("a change to a page the chat doesn't have is left out", () => {
  const pages = vizPages([changed])
  assert.equal(pages.size, 0)
  assert.equal(findVizPage(pages, "m2", { kind: "viz-update", id: "paths", changes: {} }), undefined)
})

test("a page still being written, or cut off, doesn't replace the one before it", () => {
  const partial = "Text.\n\n```viz #paths\n<p>tw"
  const cutOff: VizBlock = { kind: "viz", id: "paths", html: "<p>tw" }
  // A reply stopped with a note counts as completed, wherever it had got to.
  for (const status of ["running", "failed", "completed"]) {
    const pages = vizPages([made, reply("m3", partial, status)])
    const page = pages.get("paths")!
    assert.equal(page.html, "<p>one</p>")
    assert.deepEqual(vizPageState(page, saved(1, { done: 2 })), { done: 2 })
    // Its place says it wasn't finished, not that the page is in a later reply.
    assert.equal(findVizPage(pages, "m3", cutOff), undefined)
  }
  // With no page before it, a finished reply that only forgot its last fence still shows its page.
  assert.equal(vizPages([reply("m3", partial)]).get("paths")?.html, "<p>tw")
  // There is no whole page to keep, so a later one that forgot its fence too is still the better one.
  const unfenced = reply("m4", "```viz #paths\n<p>two</p>")
  assert.equal(vizPages([reply("m3", partial), unfenced]).get("paths")?.html, "<p>two</p>")
  assert.equal(vizPages([reply("m3", partial), changed, unfenced]).get("paths")?.html, "<p>two</p>")
  // The next whole one replaces it.
  assert.equal(vizPages([made, reply("m2", partial), rewritten]).get("paths")?.html, "<p>two</p>")
})

test("unnamed pages are kept apart, even with the same HTML", () => {
  const pages = vizPages([reply("m1", viz("", "<p>x</p>") + viz("", "<p>x</p>")), reply("m2", viz("", "<p>y</p>"))])
  assert.equal(pages.size, 3)
  for (const key of pages.keys()) assert.ok(key.length <= VIZ_KEY_MAX_CHARS)
})

test("a page opens where the learner left it, with what replies changed since", () => {
  const start = vizPages([made]).get("paths")!
  assert.equal(vizPageState(start, undefined), undefined)
  assert.deepEqual(vizPageState(start, saved(1, { done: 2, current: "B" })), { done: 2, current: "B" })

  const after = vizPages([made, changed]).get("paths")!
  assert.deepEqual(vizPageState(after, undefined), { current: "C" })
  assert.deepEqual(vizPageState(after, saved(1, { done: 2, current: "B" })), { done: 2, current: "C" })
  // Used since the change, so the change isn't made again over what the learner did.
  assert.deepEqual(vizPageState(after, saved(2, { done: 3, current: "D" })), { done: 3, current: "D" })

  // Written again whole, so it starts afresh.
  const fresh = vizPages([made, changed, rewritten]).get("paths")!
  assert.equal(vizPageState(fresh, saved(2, { done: 3 })), undefined)
  assert.deepEqual(vizPageState(fresh, saved(3, { done: 1 })), { done: 1 })
})

test("a branch takes the progress of the pages it has", () => {
  const all = vizPages([made, changed, rewritten])
  const versions = (kept: VizMessage[]) => branchedVizVersions(all, vizPages(kept))
  assert.equal(versions([made, changed, rewritten])("paths", 3), 3)
  // The page was written afresh after the branch's last reply, so that progress isn't this page's.
  assert.equal(versions([made])("paths", 3), undefined)
  // Progress from before that is, even though the chat's own page has moved on.
  assert.equal(versions([made])("paths", 1), 1)
  assert.equal(versions([made])("paths", 2), 1)
  assert.equal(versions([made, changed])("paths", 2), 2)
  assert.equal(versions([])("paths", 1), undefined)
  // Written afresh twice, only the first of which the branch has.
  const twice = vizPages([made, rewritten, rewritten])
  const once = branchedVizVersions(twice, vizPages([made, rewritten]))
  assert.deepEqual([1, 2, 3].map((version) => once("paths", version)), [undefined, 2, undefined])
  // Without the reply that changed it, the page is back a version, and can still be saved.
  assert.equal(branchedVizVersions(vizPages([made, changed]), vizPages([made]))("paths", 2), 1)
})

test("what a page reports is checked and bounded", () => {
  assert.deepEqual(readVizState('{"a":1}'), { a: 1 })
  for (const bad of ["[1]", "null", "3", "{", undefined, 4, JSON.stringify({ a: "x".repeat(VIZ_STATE_MAX_CHARS) })])
    assert.equal(readVizState(bad), undefined)
  assert.equal(readVizNote("  2 of 6\ndone "), "2 of 6 done")
  assert.equal(readVizNote(""), undefined)
  assert.equal(readVizNote("x".repeat(500))?.length, 60)
})

test("Blitz names the places a page offers, and a question's button is what it sends", () => {
  assert.deepEqual(
    readVizOffers([{ ask: "Why not B yet?", label: "Continue" }, { open: "drill", label: "Free money" }, { open: "lesson", unit: "Routing" }, { ask: "Fourth" }]),
    [
      { kind: "ask", label: "Why not B yet?" },
      { kind: "open", place: "drill", label: "Start practice quiz" },
      { kind: "open", place: "lesson", unit: "Routing", label: "Open “Routing”" },
    ]
  )
  assert.deepEqual(readVizOffers([{ open: "https://example.com" }, { open: "constructor" }, { open: "lesson" }, null, "x", { ask: " " }]), [])
  assert.deepEqual(readVizOffers("ask"), [])
  // `blitz.offer(state.wrong && {...}, ...)` passes nothing for the ones that don't apply.
  assert.deepEqual(readVizOffers([null, "", false, { open: "review" }]), [
    { kind: "open", place: "review", label: "Start review" },
  ])
})

test("a page is given names and counts, and nothing else", () => {
  const study = vizStudy(
    "Networks",
    { dueConceptCount: 3, weakConcepts: [{ title: "ARP", unitTitle: "Week 1", attempts: 4, accuracy: 0.25, id: "secret" } as never] },
    [{ title: "Week 1", lesson: "finished", id: "secret" } as never]
  )
  assert.deepEqual(study, {
    module: "Networks",
    weakTopics: [{ topic: "ARP", unit: "Week 1", right: 1, answered: 4 }],
    due: 3,
    units: [{ title: "Week 1", lesson: "finished" }],
  })
})

test("an earlier chat is recalled with each page's latest state, besides its files", () => {
  const page = vizPages([made]).get("paths")!
  const at = (done: number) => vizPageAttachment(page, { state: { done } })
  const file = { id: "f", text: "Lecture notes" }
  const link: { id: string; text?: string } = { id: "l" }
  const recalled = recalledAttachments([at(3), at(2), at(1), file, link], 1)
  assert.deepEqual(recalled, [at(3), file])
  // Two pages with the same title are told apart by their ids.
  assert.equal(vizAttachmentPage(at(1).text), "paths")
  assert.equal(vizAttachmentPage(vizPageAttachment({ ...page, id: undefined }, {}).text), "Shortest paths")
  assert.equal(vizAttachmentPage("Where the learner is"), undefined)
  // What went wrong in a page can be read back, for a message that is edited.
  const failed = vizPageAttachment(page, { state: { done: 1 }, error: "x is undefined" })
  assert.deepEqual(vizAttachmentError(failed.text), { page: vizPageName(page), error: "x is undefined" })
  assert.equal(vizAttachmentError(at(1).text), undefined)
  assert.equal(vizAttachmentError("Error in the page: x"), undefined)
})

test("the tutor is told where the learner is in a page", () => {
  const page = vizPages([made]).get("paths")!
  const attachment = vizPageAttachment(page, { state: { done: 2 }, note: "2 of 6 done", error: "x is not defined" })
  assert.equal(attachment.label, "Shortest paths · 2 of 6 done")
  assert.match(attachment.text, /Page id: #paths/)
  assert.match(attachment.text, /State: \{"done":2\}/)
  assert.match(attachment.text, /Error in the page: x is not defined/)
})
