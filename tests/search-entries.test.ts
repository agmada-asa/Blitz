/**
 * Verifies what search lists, how the server's matches join it, where each
 * result opens, and the message a search turns into.
 */

import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import test from "node:test"
import { guideSectionIds, guideSections } from "../lib/guide-sections.ts"
import { searchAsk } from "../lib/search-ask.ts"
import {
  chatEntries,
  guideEntries,
  NO_HITS,
  projectEntries,
  resultHref,
  resultKind,
  withHits,
  type ProjectContents,
  type SearchHits,
} from "../lib/search-entries.ts"
import { previewMarkdown, readableText } from "../lib/search-text.ts"
import { readSearch, searchEntries, type SearchEntry } from "../lib/search.ts"
import { SETTINGS_LIST, settingById, settingEntries, settingHref } from "../lib/settings-list.ts"

/** A project with one of everything, as far as search reads it. */
const contents = {
  project: { _id: "p1", title: "Networks", createdAt: 1 },
  course: {
    units: [
      {
        id: "u1",
        title: "Packets",
        createdAt: 2,
        teach: { updatedAt: 50 },
        sources: [{ id: "s1", filename: "Week 1.pdf", createdAt: 3 }],
      },
      { id: "u2", title: "Routing", createdAt: 4, teach: null, sources: [{ id: "s1", filename: "Week 1.pdf", createdAt: 3 }] },
    ],
    unsortedSources: [{ id: "s2", filename: "Slides.pptx", createdAt: 5 }],
    referenceSources: [],
  },
  lessons: [
    {
      unitId: "u1",
      sections: [
        { id: "a", title: "Delay", concepts: ["queueing"], taught: true },
        { id: "b", title: "Loss", concepts: [], taught: false },
      ],
      cards: [{ sectionId: "a", concept: "delay", front: "What is **delay**?", idea: "Time." }],
      cardsAt: 40,
    },
  ],
  papers: [
    { id: "e1", title: "Mock 1", kind: "mock", status: "ready", runStartedAt: 6 },
    { id: "e2", title: "2024 paper", kind: "past", status: "ready", runStartedAt: 6 },
    { id: "e3", title: "Being written", kind: "mock", status: "processing", runStartedAt: 6 },
  ],
  labs: { labs: [{ id: "l1", title: "Window lab", summary: "Drag it", createdAt: 7 }, { id: "l2", createdAt: 7 }] },
  recordings: [
    { id: "r1", kind: "podcast", title: "Out loud", status: "completed", createdAt: 8 },
    { id: "r2", kind: "podcast", title: "Not made yet", status: "generating", createdAt: 8 },
  ],
} as unknown as ProjectContents

/** Finds one listed entry by its key. */
function pick(entries: readonly SearchEntry[], key: string): SearchEntry {
  const entry = entries.find((item) => item.key === key)
  assert.ok(entry, `${key} is listed`)
  return entry
}

test("a project lists what can be opened, once each", () => {
  const entries = projectEntries(contents)
  assert.deepEqual(
    entries.map(({ key }) => key),
    ["lesson:u1", "section:u1:a", "card:u1:0", "lesson:u2", "file:s1", "file:s2", "exam:e1", "exam:e2", "lab:l1", "recording:p1:r1", "project:p1"]
  )
  assert.equal(pick(entries, "card:u1:0").title, "What is delay?")
  assert.equal(pick(entries, "project:p1").at, 50)
  assert.equal(resultKind(pick(entries, "exam:e2")), "Past paper")
  assert.equal(projectEntries({ project: contents.project }).length, 1, "what couldn't be read is left out")
})

test("the server's matches join what is listed, and leave out what has gone", () => {
  const entries = projectEntries(contents)
  const hits = {
    ...NO_HITS,
    files: [
      { sourceId: "s1", projectId: "p1", passage: "a queue grows", found: ["queue"], part: "page", parts: [2, 5] },
      { sourceId: "deleted", projectId: "p1", passage: "a queue", found: ["queue"], part: null, parts: [] },
    ],
    lessons: [
      { projectId: "p1", unitId: "u1", sectionId: "a", messageId: "m", passage: "queue here", found: ["queue"] },
      { projectId: "p1", unitId: "u1", sectionId: "gone", messageId: "m", passage: "queue there", found: ["queue"] },
    ],
    chats: [{ chatId: "c1", title: "Old chat", projectId: null, projectTitle: null, messageId: "m9", passage: "queue", found: ["queue"], at: 1 }],
    questions: [
      { itemId: "q1", projectId: "p1", unitId: "u1", type: "cloze", question: "A {{1}} queue", options: [], prompts: [], at: 1 },
      { itemId: "q2", projectId: "p1", unitId: "deleted", type: "cloze", question: "A queue", options: [], prompts: [], at: 1 },
    ],
    recordings: [{ projectId: "p1", audioId: "r1", seconds: 6.031, passage: "a queue", found: ["queue"] }],
  } as unknown as SearchHits
  const joined = withHits(entries, hits)
  const query = readSearch("queue")
  const found = searchEntries(joined, query, { kind: null, projectId: null }).results.map(({ entry }) => entry.key)
  assert.deepEqual(found.sort(), ["chat:c1", "file:s1", "lesson:u1", "question:q1", "recording:p1:r1", "section:u1:a"])
  assert.equal(resultHref(pick(joined, "file:s1"), query), "/projects/p1/sources/s1?page=2&words=queue")
  assert.equal(resultHref(pick(joined, "section:u1:a"), query), "/projects/p1/learn/u1?section=a&words=queue")
  assert.equal(resultHref(pick(joined, "lesson:u1"), query), "/projects/p1/learn/u1?words=queue")
  assert.equal(resultHref(pick(joined, "chat:c1"), query), "/chat?chatId=c1&message=m9&words=queue&from=search")
  assert.equal(resultHref(pick(joined, "question:q1"), query), "/projects/p1/practice/drill?unit=u1&question=q1")
  assert.equal(
    resultHref(pick(joined, "recording:p1:r1"), query),
    "/projects/p1/listen/r1?at=6.04",
    "never earlier than the line, which would show the one before"
  )
  assert.ok(!pick(entries, "file:s1").found, "the list itself isn't changed")
})

test("something found only by its name opens at its start", () => {
  const entries = [...projectEntries(contents), ...chatEntries([{ id: "c2", title: "Packets & more", updatedAt: 1 }])]
  const query = readSearch("packets")
  assert.equal(resultHref(pick(entries, "lesson:u1"), query), "/projects/p1/learn/u1")
  assert.equal(resultHref(pick(entries, "chat:c2"), query), "/chat?chatId=c2&from=search")
})

test("a question is sent as typed, and words name the best lesson and file", () => {
  const entries = projectEntries(contents).map((entry) =>
    entry.key === "file:s1" ? { ...entry, found: ["packet"], text: "packets" } : entry
  )
  const question = readSearch("why do packets get lost?")
  assert.deepEqual(searchAsk(question, { results: [] }), { text: "why do packets get lost?", mentions: [], send: true })
  const words = readSearch("packets")
  const ask = searchAsk(words, searchEntries(entries, words, { kind: null, projectId: null }))
  assert.equal(ask.send, false)
  assert.equal(ask.text, "Explain packets using @Packets and @Week 1.pdf ")
  assert.deepEqual(ask.mentions.map(({ type, id }) => [type, id]), [["lesson", "u1"], ["file", "s1"]])
  assert.equal(searchAsk(readSearch("zzz"), { results: [] }).text, "Explain zzz ")
})

test("every setting in search is a row on the Settings page", () => {
  const source = readdirSync("components/settings")
    .map((name) => readFileSync(`components/settings/${name}`, "utf8"))
    .join("\n")
  for (const { id, title, headingId } of SETTINGS_LIST) {
    assert.equal(settingById(id)?.title, title, "each has an address of its own")
    assert.ok(headingId ? source.includes(`id="${headingId}"`) : new RegExp(`(?:title=|label: )"${title}"`).test(source), title)
  }
  // The other way round: a new row has to be added to the list to be found.
  const rows = [...source.matchAll(/<SettingRow\s[^>]*?title="([^"]+)"/g)].map(([, title]) => title)
  const inside = ["Most one task can spend", "Most steps per task"]
  assert.ok(rows.length > 5)
  assert.deepEqual(rows.filter((title) => !inside.includes(title) && !SETTINGS_LIST.some((item) => item.title === title)), [])
  assert.equal(settingHref(settingById("theme")!), "/settings?setting=theme")
  assert.equal(settingHref(settingById("narrator")!), "/settings?tab=audio&setting=narrator")
  const none = { speech: false, "desktop-links": false, updates: false, beta: false, "wide-window": false }
  const listed = settingEntries(none).map(({ title }) => title)
  assert.ok(listed.includes("Theme") && !listed.includes("Narrator") && !listed.includes("Updates"))
  // A phone's navigation is always its bar at the bottom.
  assert.ok(!listed.includes("Navigation"))
  assert.ok(settingEntries({ ...none, "wide-window": true }).some(({ title }) => title === "Navigation"))
})

test("the guide splits into sections that can be linked to", () => {
  const sections = guideSections("Intro\n\n## XP & your streak\nEarn it.\n\n## Empty\n\n### `Labs`\n```\n## not a heading\n```\n")
  assert.deepEqual(sections.map(({ id, title }) => [id, title]), [["xp-your-streak", "XP & your streak"], ["labs", "Labs"]])
  assert.deepEqual(guideSectionIds(["What’s new?", "Exams", "Exams"]), ["whats-new", "exams", "exams-2"])
  const real = guideSections(readFileSync("BLITZ.md", "utf8"))
  assert.ok(real.length > 10)
  assert.equal(new Set(real.map(({ id }) => id)).size, real.length, "each section has its own address")
  assert.equal(guideEntries(real).length, real.length)
})

test("Markdown is read as plain words", () => {
  assert.equal(readableText("## Delay\n\nThe **queue** has $d = L/R$ and `code`.\n\n- [a link](http://x)"), "Delay The queue has d = L/R and code. a link")
  assert.equal(readableText('Before\n```quiz\n{"answer":"secret"}\n```\nAfter'), "Before After")
  assert.equal(previewMarkdown('Before\n```quiz\n{}\n```\n```js\nlet a\n```'), "Before\n```js\nlet a\n```")
})
