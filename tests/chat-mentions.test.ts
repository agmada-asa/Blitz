/** Checks how @ mentions are found in a message, searched for, named and read from a request. */
import assert from "node:assert/strict"
import test from "node:test"

import {
  distinctMention,
  findMentions,
  MAX_MENTION_LABEL,
  MAX_MENTIONS,
  mentionEndingAt,
  mentionHref,
  mentionLabel,
  mentionQueryAt,
  mentionsIn,
  parseMentions,
  splitMentions,
  type ChatMention,
  type MentionOption,
} from "../lib/chat-mentions.ts"

/** Makes a mention of a file. */
const file = (id: string, label: string): ChatMention => ({ type: "file", id, label, projectId: "p1" })

/** Makes something the list can offer. */
const option = (
  type: MentionOption["type"],
  id: string,
  label: string,
  more: Partial<MentionOption> = {}
): MentionOption => ({ type, id, label, where: "Algorithms", projectId: "p1", at: 0, ...more })

/** Splits a message and marks its mentions, which is easier to read than the segments. */
const marked = (text: string, ...labels: string[]) =>
  splitMentions(text, labels.map((label) => file(label, label)))
    .map((segment) => (segment.mention ? `<${segment.text}>` : segment.text))
    .join("|")

test("finds mentions wherever a sentence can hold one", () => {
  assert.equal(marked("Explain @Graphs please", "Graphs"), "Explain |<@Graphs>| please")
  assert.equal(marked("@Graphs", "Graphs"), "<@Graphs>")
  assert.equal(marked("(@Graphs), and @Trees.", "Graphs", "Trees"), "(|<@Graphs>|), and |<@Trees>|.")
  assert.equal(marked("one\n@Graphs\ntwo", "Graphs"), "one\n|<@Graphs>|\ntwo")
  assert.equal(marked("No mention", "Graphs"), "No mention")
  assert.equal(marked("", "Graphs"), "")
})

test("takes the longest name and never part of a longer word", () => {
  assert.equal(marked("@Week 1 notes and @Week 1", "Week 1", "Week 1 notes"), "<@Week 1 notes>| and |<@Week 1>")
  assert.equal(marked("@Week 12", "Week 1"), "@Week 12")
  assert.equal(marked("me@Graphs", "Graphs"), "me@Graphs")
  assert.equal(marked("@Résumé", "R"), "@Résumé")
})

test("lists each thing a message mentions once, and only while it is named", () => {
  const picked = [file("a", "Graphs"), file("b", "Trees")]
  assert.deepEqual(mentionsIn("@Trees then @Graphs and @Trees", picked).map(({ id }) => id), ["b", "a"])
  assert.deepEqual(mentionsIn("Graphs without its sign", picked), [])
})

test("finds the mention being typed at the cursor", () => {
  assert.deepEqual(mentionQueryAt("see @gra", 8, []), { start: 4, query: "gra" })
  assert.deepEqual(mentionQueryAt("see @", 5, []), { start: 4, query: "" })
  assert.deepEqual(mentionQueryAt("see @week 3", 11, []), { start: 4, query: "week 3" })
  assert.deepEqual(mentionQueryAt("see @graph later", 7, []), { start: 4, query: "gr" })
  for (const [text, cursor] of [["a@b.com", 7], ["@ later", 7], ["@one\ntwo", 8], ["none", 4], ["@x", 0]] as const)
    assert.equal(mentionQueryAt(text, cursor, []), undefined, text)
  assert.equal(mentionQueryAt(`@${"long ".repeat(12)}`, 60, []), undefined)
})

test("a finished mention isn't searched for again", () => {
  const picked = [file("a", "Graphs")]
  assert.equal(mentionQueryAt("@Graphs and more", 11, picked), undefined)
  assert.equal(mentionQueryAt("@Graphs", 7, picked), undefined)
  assert.deepEqual(mentionQueryAt("@Graph", 6, picked), { start: 0, query: "Graph" })
  assert.deepEqual(mentionQueryAt("@Graphs @t", 10, picked), { start: 8, query: "t" })
})

test("knows which mention ends at the cursor", () => {
  const picked = [file("a", "Graphs")]
  assert.deepEqual(mentionEndingAt("see @Graphs now", 11, picked), { start: 4, end: 11 })
  assert.equal(mentionEndingAt("see @Graphs now", 12, picked), undefined)
  assert.equal(mentionEndingAt("see @Graphs now", 8, picked), undefined)
})

test("ranks the start of a name over the middle, and a kind over both", () => {
  const options = [
    option("file", "1", "About labels.pdf"),
    option("file", "2", "Labels.pdf"),
    option("file", "3", "syllabus.pdf"),
    option("lab", "4", "Graph explorer"),
    option("lab", "5", "Ten locks"),
  ]
  const ids = (query: string) => findMentions(options, query, { mentioned: [] }).map(({ id }) => id)
  assert.deepEqual(ids("lab").sort(), ["1", "2", "3", "4", "5"])
  assert.deepEqual(new Set(ids("lab").slice(0, 2)), new Set(["4", "5"]))
  assert.deepEqual(ids("lab").slice(2), ["2", "1", "3"])
  assert.deepEqual(ids("lab graph"), ["4"])
  assert.deepEqual(ids("nothing like it"), [])
  assert.equal(ids("algorithms").length, 5)
})

test("puts a chat after what it was about when both match as well", () => {
  const options = [
    option("chat", "c", "Packet journey help", { at: 9 }),
    option("lab", "l", "Packet journey", { at: 1 }),
  ]
  assert.deepEqual(
    findMentions(options, "packet", { mentioned: [] }).map(({ id }) => id),
    ["l", "c"]
  )
})

test("shows a few recent things of each kind before anything is typed", () => {
  const options = [
    ...Array.from({ length: 10 }, (_, index) => option("file", `f${index}`, `File ${index}`, { at: 100 + index })),
    option("lab", "l", "Lab", { at: 1 }),
  ]
  assert.deepEqual(
    findMentions(options, " ", { mentioned: [] }).map(({ id }) => id),
    ["f9", "f8", "f7", "l"]
  )
})

test("puts what the message is about first and leaves out what it already mentions", () => {
  const lesson = option("lesson", "u1", "Week 1", { unitId: "u1" })
  const options = [
    option("file", "far", "Notes.pdf", { projectId: "p2", at: 9 }),
    option("file", "near", "Notes.pdf", { at: 1 }),
    option("file", "same", "Notes.pdf", { unitId: "u1" }),
    lesson,
  ]
  const ids = (surroundings: Parameters<typeof findMentions>[2]) =>
    findMentions(options, "notes", surroundings).map(({ id }) => id)
  assert.deepEqual(ids({ mentioned: [] }), ["far", "near", "same"])
  assert.deepEqual(ids({ projectId: "p1", mentioned: [] }), ["near", "same", "far"])
  assert.deepEqual(ids({ mentioned: [lesson] }), ["same", "near", "far"])
  assert.ok(!findMentions(options, "", { mentioned: [lesson] }).includes(lesson))
})

test("offers something again when it is typed again, after everything else", () => {
  const first = option("lesson", "u1", "Week 1", { unitId: "u1", at: 9 })
  const other = option("lesson", "u10", "Week 10", { unitId: "u10", projectId: "p2" })
  assert.deepEqual(
    findMentions([first, other], "week 1", { mentioned: [first] }).map(({ id }) => id),
    ["u10", "u1"]
  )
})

test("names two things with one title apart", () => {
  const notes = option("file", "2", "Notes.pdf", { where: "Week 2" })
  assert.equal(distinctMention(notes, []).label, "Notes.pdf")
  assert.equal(distinctMention(notes, [file("2", "Notes.pdf")]).label, "Notes.pdf")
  assert.equal(
    distinctMention(notes, [file("2", "Notes.pdf (Week 2)")]).label,
    "Notes.pdf (Week 2)",
    "something named twice keeps the name it has"
  )
  assert.equal(distinctMention(notes, [file("1", "Notes.pdf")]).label, "Notes.pdf (Week 2)")
  assert.equal(
    distinctMention(notes, [file("1", "Notes.pdf"), file("3", "Notes.pdf (Week 2)")]).label,
    "Notes.pdf (Week 2) 2"
  )
})

test("keeps a name to one short line", () => {
  assert.equal(mentionLabel(" Two\n lines "), "Two lines")
  const long = mentionLabel("x".repeat(200))
  assert.equal(long.length, MAX_MENTION_LABEL)
  assert.ok(long.endsWith("…"))
  assert.doesNotThrow(() => encodeURIComponent(mentionLabel("🧪".repeat(200))))
})

test("opens each kind on its own page", () => {
  assert.equal(mentionHref({ type: "lesson", id: "u", projectId: "p" }), "/projects/p/learn/u")
  assert.equal(mentionHref({ type: "recording", id: "a", projectId: "p" }), "/projects/p/listen/a")
  assert.equal(mentionHref({ type: "project", id: "p" }), "/projects/p")
  assert.equal(mentionHref({ type: "chat", id: "c" }), "/chat?chatId=c")
  assert.equal(mentionHref({ type: "file", id: "s" }), undefined)
})

test("reads mentions from a request and refuses malformed ones", () => {
  const good = { type: "file", id: "abc", label: "Notes.pdf", projectId: "p1" }
  assert.deepEqual(parseMentions(undefined), [])
  assert.deepEqual(parseMentions([good, { ...good, extra: true }]), [good])
  for (const bad of [
    null,
    "file",
    { ...good, type: "exam" },
    { ...good, id: "../secret" },
    { ...good, label: " " },
    { ...good, projectId: "a/b" },
    { type: "recording", id: "a", label: "Podcast" },
  ])
    assert.throws(() => parseMentions([bad]), /invalid/)
  assert.throws(() => parseMentions("file"), /invalid/)
  assert.throws(
    () => parseMentions(Array.from({ length: MAX_MENTIONS + 1 }, (_, index) => ({ ...good, id: `f${index}` }))),
    /at most/
  )
})
