/** Verifies how a search is read, what matches it, and the order results come in. */

import assert from "node:assert/strict"
import test from "node:test"
import {
  indexWords,
  linkedWordsMatcher,
  markText,
  MAX_SEARCH_LENGTH,
  partsLabel,
  passageAround,
  readSearch,
  searchEntries,
  SEARCH_KIND_NAMES,
  SEARCH_KINDS,
  termTest,
  withoutKindWord,
  type SearchEntry,
  type SearchKind,
  type SearchTarget,
} from "../lib/search.ts"

const NONE = { kind: null, projectId: null }

/** Makes something to find, of the plainest target its kind has. */
function entry(kind: SearchKind, title: string, more: Partial<SearchEntry> = {}): SearchEntry {
  const targets: Partial<Record<SearchKind, SearchTarget>> = {
    lesson: { type: "lesson", unitId: title },
    chat: { type: "chat", chatId: title },
    file: { type: "file", sourceId: title },
    project: { type: "project" },
    setting: { type: "setting", id: title },
    question: { type: "question", itemId: title, unitId: "u", question: { type: "single-choice", question: title, options: [], prompts: [] } },
  }
  return {
    key: `${kind}:${title}`,
    kind,
    title,
    where: "",
    projectId: "p1",
    at: 1,
    target: targets[kind] ?? { type: "guide", id: title },
    ...more,
  }
}

/** Searches, and lists the titles found in order. */
function titles(entries: SearchEntry[], text: string, filters: Parameters<typeof searchEntries>[2] = NONE): string[] {
  return searchEntries(entries, readSearch(text), filters).results.map((result) => result.entry.title)
}

test("filters come in the order they are likely to be used", () => {
  assert.deepEqual(
    SEARCH_KINDS.map((kind) => SEARCH_KIND_NAMES[kind].many),
    ["Lessons", "Chats", "Files", "Cards", "Questions", "Mock exams", "Recordings", "Labs", "Projects", "Settings", "Guide"]
  )
})

test("a search drops filler words and finds other endings of the same word", () => {
  assert.deepEqual(readSearch("the structures of a proof").terms, ["structur", "proof"])
  assert.ok(termTest(readSearch("structures").terms[0]).test("A structured argument"))
  assert.ok(!termTest("art").test("start"), "a match begins where a word does")
  assert.deepEqual(readSearch("what is the").terms.length > 0, true, "filler is searched for when there is nothing else")
})

test("symbols, blank and very long input are read without failing", () => {
  for (const text of ["", "   ", "((((", "%$#@!\\", "📚", "[a-z]+", "*", "C++", "C#", "f#", "a#b+c", "it's", ...String.raw`!"$%&'()*+,-./:;<=>?@[\]^_{|}~#`].map((typed) => `x${typed}y ${typed}`).concat("C#"))
    assert.doesNotThrow(() => {
      const query = readSearch(text)
      searchEntries([entry("lesson", "C++ and it’s cost")], query, NONE)
      indexWords(query)
      passageAround("C++ and it’s cost", query.terms)
      markText("C++ and it’s cost", query.terms)
      linkedWordsMatcher(text)
    }, text)
  assert.equal(readSearch("x".repeat(2_000)).text.length, MAX_SEARCH_LENGTH)
  assert.deepEqual(titles([entry("lesson", "C++ basics"), entry("lesson", "Cats")], "c++"), ["C++ basics"])
  assert.deepEqual(titles([entry("lesson", "C# basics"), entry("lesson", "C basics")], "c#"), ["C# basics"])
  assert.deepEqual(titles([entry("lesson", "図書館の本")], "書館"), ["図書館の本"])
})

test("a question is told apart from words", () => {
  for (const text of ["why does tcp need three messages", "tcp?", "explain sliding window protocol"])
    assert.equal(readSearch(text).question, true, text)
  for (const text of ["tcp handshake", "how", "what is"]) assert.equal(readSearch(text).question, false, text)
})

test("a word that names a kind narrows to it, unless that finds nothing", () => {
  const entries = [entry("file", "Structure notes"), entry("chat", "Structure chat"), entry("lesson", "Card games")]
  assert.deepEqual(titles(entries, "structure files"), ["Structure notes"])
  assert.deepEqual(titles(entries, "card games"), ["Card games"])
  assert.equal(withoutKindWord(readSearch("structure files")), "structure")
  assert.equal(withoutKindWord(readSearch("files structure")), "structure")
})

test("every word has to match, in the name or inside", () => {
  const entries = [
    entry("lesson", "Routing tables"),
    entry("lesson", "Routing", { text: "How tables are filled in" }),
    entry("lesson", "Routing only"),
    entry("file", "notes.pdf", { found: readSearch("routing tables").terms }),
  ]
  assert.deepEqual(titles(entries, "routing tables").sort(), ["Routing", "Routing tables", "notes.pdf"])
  assert.equal(titles(entries, "routing tables")[0], "Routing tables", "a name counts for more than its text")
})

test("filters list only what has results, and narrow to one project", () => {
  const entries = [
    entry("lesson", "Packets"),
    entry("chat", "Packets", { projectId: "p2" }),
    entry("setting", "Packets", { projectId: undefined }),
  ]
  const all = searchEntries(entries, readSearch("packets"), NONE)
  assert.deepEqual(all.kinds, ["lesson", "chat", "setting"])
  assert.deepEqual([...all.projectIds].sort(), ["p1", "p2"])
  const one = searchEntries(entries, readSearch("packets"), { kind: null, projectId: "p2" })
  assert.deepEqual(one.results.map((result) => result.entry.kind), ["chat"])
  assert.deepEqual(one.kinds, ["chat"])
})

test("one kind can't fill the top of the list", () => {
  const entries = [...["a", "b", "c", "d"].map((name) => entry("lesson", `Packets ${name}`)), entry("question", "Packets?")]
  const kinds = searchEntries(entries, readSearch("packets"), NONE).results.map((result) => result.entry.kind)
  assert.equal(kinds.indexOf("question"), 2)
})

test("nothing typed lists what was used last, a few of each kind", () => {
  const entries = [
    ...[1, 2, 3, 4, 5].map((at) => entry("lesson", `Lesson ${at}`, { at })),
    entry("chat", "Chat", { at: 9 }),
    entry("project", "Project", { at: 10 }),
    entry("setting", "Theme", { at: 0 }),
  ]
  const found = searchEntries(entries, readSearch(""), NONE)
  assert.equal(found.recent, true)
  assert.deepEqual(found.results.map((result) => result.entry.title), ["Chat", "Lesson 5", "Lesson 4", "Lesson 3"])
})

test("passages are cut around the words, on whole characters", () => {
  const text = `${"filler ".repeat(60)}the leaky bucket limits a sender ${"after ".repeat(60)}`
  const passage = passageAround(text, ["leaky", "bucket"])
  assert.match(passage, /^….*leaky bucket.*…$/)
  assert.ok(passage.length <= 192)
  const emoji = passageAround("📚".repeat(300), ["none"])
  assert.ok(emoji.isWellFormed())
  assert.equal(passageAround("short text", ["text"]), "short text")
})

test("marking keeps every character", () => {
  const parts = markText("Packets and packet switching", ["packet"])
  assert.equal(parts.map(({ text }) => text).join(""), "Packets and packet switching")
  assert.deepEqual(parts.filter(({ hit }) => hit).map(({ text }) => text), ["Packets", "packet"])
})

test("matching pages are named", () => {
  const file = { type: "file", sourceId: "s", part: "page" } as const
  assert.equal(partsLabel({ ...file, parts: [3] }), "page 3")
  assert.equal(partsLabel({ ...file, parts: [1, 2, 3] }), "pages 1, 2 and 3")
  assert.equal(partsLabel({ ...file, parts: [1, 2, 3, 4] }), "pages 1, 2, 3 and more")
  assert.equal(partsLabel(file), "")
})

test("the word still being typed goes to the index last", () => {
  assert.equal(indexWords(readSearch("leaky buck")).split(" ").at(-1), "buck")
  assert.equal(indexWords(readSearch("a")), "")
})
