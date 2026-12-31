/** Checks what a message's @ mentions bring with them: the text read for each, its limits, and what is refused. */
import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import type { ConvexHttpClient } from "convex/browser"
import { getFunctionName } from "convex/server"

import type { ChatMention } from "../lib/chat-mentions.ts"
import { CardChatError } from "../lib/server/card-chat.ts"
import { citationKey } from "../lib/citable-text.ts"
import { textCopy } from "../lib/server/chat-turn/course-files.ts"
import { mentionExcerpt, withMentions } from "../lib/server/chat-turn/mentions.ts"
import { readLabText } from "../lib/server/labs/app-text.ts"
import { buildWorkspaceChatPrompt } from "../lib/server/workspace-chat-prompt.ts"
import { parseWorkspaceChatRequest } from "../lib/server/workspace-chat.ts"

/** Answers queries by name from fixed replies, and fails on any other. */
function client(replies: Record<string, (args: Record<string, string>) => unknown>): ConvexHttpClient {
  return {
    query: async (reference: Parameters<typeof getFunctionName>[0], args: Record<string, string>) => {
      const name = getFunctionName(reference)
      if (!replies[name]) throw new Error(`Unexpected query ${name}`)
      return replies[name](args)
    },
  } as unknown as ConvexHttpClient
}

/** Parses a message with mentions the way the route does. */
const request = (message: string, mentions: ChatMention[], more: Record<string, unknown> = {}) =>
  parseWorkspaceChatRequest({
    message,
    mentions,
    clientMessageId: "m1",
    projectIds: [],
    attachments: [],
    ...more,
  })

/** Whether an error is one the composer shows, with these words. */
const refusal = (words: RegExp) => (error: unknown) =>
  error instanceof CardChatError && error.reason === "invalid-input" && words.test(error.message)

const notes: ChatMention = { type: "file", id: "s1", label: "Notes.pdf", projectId: "p1" }

/** A file as `chatMentions.file` returns it. */
const file = (text: string, later: unknown[] = []) => ({
  projectId: "p1",
  sourceId: "s1",
  filename: "Notes.pdf",
  text,
  later,
})

test("a message without mentions is left as it is", async () => {
  const plain = request("Hello", [])
  assert.equal(await withMentions(client({}), plain), plain)
})

test("a file's text goes with the message, under the name the message uses", async () => {
  const sent = await withMentions(
    client({ "chatMentions:file": ({ question }) => (assert.equal(question, "Explain"), file("Trees have no cycles.")) }),
    request("Explain @Notes.pdf", [notes])
  )
  assert.deepEqual(sent.attachments, [
    {
      kind: "file",
      label: "Notes.pdf",
      text: "Trees have no cycles.",
      mention: { type: "file", id: "s1" },
      projectId: "p1",
      fullText: textCopy("Notes.pdf", "s1", "Trees have no cycles."),
    },
  ])
  const prompt = buildWorkspaceChatPrompt(sent, [])
  assert.match(prompt, /FILE: Notes\.pdf\nTrees have no cycles\./)
  assert.match(prompt, /Where the user's message has @ and a name/)
  // Once its text is in the agent's folder the prompt only says where, except in a call.
  sent.attachments[0].textWorkspacePath = "attachments/file-s1.txt"
  assert.match(
    buildWorkspaceChatPrompt(sent, []),
    /FILE: Notes\.pdf\nText copy: attachments\/file-s1\.txt\nATTACHED CONTEXT END/
  )
  assert.match(buildWorkspaceChatPrompt({ ...sent, spoken: true }, []), /Trees have no cycles\./)
  assert.doesNotMatch(buildWorkspaceChatPrompt(request("Hello", []), []), /has @ and a name/)
})

test("a long file sends what suits the question, and the rest for the agent's folder", async () => {
  const text = Array.from(
    { length: 200 },
    (_, index) => `[Page ${index + 1}]\n${index === 150 ? "Dijkstra settles the nearest vertex." : "Filler words here. ".repeat(20)}`
  ).join("\n\n")
  const sent = await withMentions(
    client({
      "chatMentions:file": () =>
        file(text, [{ chunkId: "c9", label: "Page 900", text: "Dijkstra again, far into the book." }]),
    }),
    request("How does Dijkstra work in @Notes.pdf", [notes])
  )
  const [attachment] = sent.attachments
  assert.ok(attachment.text.length <= 24_000)
  assert.match(attachment.text, /^\[Page 1\]/)
  assert.match(attachment.text, /Dijkstra settles the nearest vertex/)
  assert.match(attachment.text, /\[Page 900\]\nDijkstra again/)
  assert.equal(attachment.fullText, textCopy("Notes.pdf", "s1", text))
  const { fullText } = attachment
  // Each passage in the copy has the link that cites it.
  assert.ok(fullText!.includes(`cite as [Page 151](citation:${citationKey("s1", text)}_150)\n[Page 151]\nDijkstra settles`))
  assert.deepEqual(attachment.chunkIds, ["c9"])
})

test("a whole book's file in the agent's folder says it is only the opening part", async () => {
  const text = "Opening words. ".repeat(5_000)
  /** Writes the prompt once the text has been put in the agent's folder. */
  const prompt = async (partial: boolean) => {
    const sent = await withMentions(
      client({ "chatMentions:file": () => ({ ...file(text), partial }) }),
      request("@Notes.pdf", [notes])
    )
    sent.attachments[0].textWorkspacePath = "attachments/file-s1.txt"
    return buildWorkspaceChatPrompt(sent, [])
  }
  assert.match(await prompt(false), /Text copy: attachments/)
  assert.match(await prompt(true), /Text copy of the opening part only, .*: attachments/)
})

test("several mentions share the room one message has", async () => {
  const mentions = Array.from({ length: 8 }, (_, index) => ({ ...notes, id: `s${index}`, label: `File ${index}` }))
  const sent = await withMentions(
    client({ "chatMentions:file": () => file("Word. ".repeat(20_000)) }),
    request(mentions.map(({ label }) => `@${label}`).join(" "), mentions)
  )
  assert.equal(sent.attachments.length, 8)
  assert.ok(sent.attachments.reduce((sum, { text }) => sum + text.length, 0) <= 96_000)
  await assert.rejects(
    withMentions(
      client({ "chatMentions:file": () => file("Word") }),
      request("@Notes.pdf", [notes], { attachments: [{ kind: "file", label: "big", text: "x".repeat(95_500) }] })
    ),
    refusal(/too much attached/)
  )
})

test("a lesson brings what it taught, the learner's answers and its files", async () => {
  const reply = (id: string, content: string, createdAt: number) => ({
    id,
    role: "assistant",
    status: "completed",
    content,
    clientMessageId: null,
    replacesMessageId: null,
    redoSectionId: null,
    createdAt,
    citations: [],
  })
  const lesson = {
    projectId: "p1",
    title: "Graphs",
    outline: { title: "Graphs", sections: [{ id: "a", title: "Trees" }, { id: "b", title: "Cycles" }] },
    messages: [reply("r1", "```section\na\n```\n\nA tree has no cycles.", 1)],
    files: [{ sourceId: "s1", filename: "week1.pdf", text: "[Page 1]\nVertices and edges.", later: [] }],
    answers: [
      { question: "Has a tree cycles?", right: false, guessed: false, answer: "Yes", correctAnswer: "No" },
      { question: "Edges in a tree?", right: true, guessed: true, answer: "n - 1", correctAnswer: "n - 1" },
    ],
  }
  const mention: ChatMention = { type: "lesson", id: "u1", label: "Graphs", projectId: "p1" }
  const sent = await withMentions(client({ "chatMentions:lesson": () => lesson }), request("Quiz me on @Graphs", [mention]))
  const { text, fullText } = sent.attachments[0]
  assert.match(text, /## Trees\n\nA tree has no cycles\./)
  assert.match(text, /Not taught yet: Cycles/)
  assert.match(text, /- Wrong: Has a tree cycles\?\n {2}They answered: Yes\n {2}Right answer: No/)
  assert.match(text, /- Right, but a guess: Edges in a tree\?/)
  assert.match(text, /File: week1\.pdf\n\[Page 1\]\nVertices and edges\./)
  assert.ok(fullText!.includes(`cite as [Page 1](citation:${citationKey("s1", lesson.files[0].text)}_0)`))
  assert.match(fullText!, /## Trees\n\nA tree has no cycles\./)
  assert.match(buildWorkspaceChatPrompt(sent, []), /LESSON: Graphs/)

  const untaught = await withMentions(
    client({ "chatMentions:lesson": () => ({ ...lesson, outline: null, messages: [], files: [], answers: [] }) }),
    request("@Graphs", [mention])
  )
  assert.match(untaught.attachments[0].text, /hasn't been taught yet[\s\S]*haven't answered any yet[\s\S]*has no files/)
})

test("a long lesson keeps some of each part within its limit", async () => {
  const lesson = {
    projectId: "p1",
    title: "Graphs",
    outline: null,
    messages: [],
    files: ["a.pdf", "b.pdf", "c.pdf"].map((filename) => ({ sourceId: filename, filename, text: `${filename} opening. ${"Words go here. ".repeat(5_000)}`, later: [] })),
    answers: Array.from({ length: 60 }, (_, index) => ({
      question: `Question ${index} ${"long ".repeat(60)}`,
      right: false,
      guessed: false,
      answer: "One",
      correctAnswer: "Two",
    })),
  }
  const sent = await withMentions(
    client({ "chatMentions:lesson": () => lesson }),
    request("@Graphs", [{ type: "lesson", id: "u1", label: "Graphs", projectId: "p1" }])
  )
  const { text, fullText } = sent.attachments[0]
  assert.ok(text.length <= 24_000)
  for (const part of ["Question 0", "a.pdf opening", "b.pdf opening", "c.pdf opening"]) assert.ok(text.includes(part), part)
  assert.ok(fullText!.includes("Question 59"))
})

test("a chat keeps its latest messages and drops the code of interactive pages", async () => {
  const mention: ChatMention = { type: "chat", id: "c1", label: "Old chat" }
  const message = (role: string, content: string) => ({ role, content, citations: [] })
  const sent = await withMentions(
    client({
      "workspaceChats:get": () => ({
        messages: [
          message("user", "x".repeat(30_000)),
          // Sent with only a note, whose words are what was asked.
          { ...message("user", ""), annotations: [{ selectedText: "a prefix", note: "how long?" }] },
          message("assistant", "Here.\n\n```viz id=a\n<p>secret html</p>\n```\n\nTry it [Page 2](citation:zz)."),
        ],
      }),
    }),
    request("Carry on from @Old chat", [mention])
  )
  const { text, projectId } = sent.attachments[0]
  assert.ok(text.length <= 24_000)
  assert.match(text, /LEARNER: On your words "a prefix": how long\?\n\nBLITZ: Here\.\n\n\[An interactive page\]\n\nTry it Page 2\.$/)
  assert.equal(projectId, undefined)
})

test("a project joins the ones searched, once and up to three", async () => {
  const project = (id: string): ChatMention => ({ type: "project", id, label: id, projectId: id })
  const found = client({ "projects:getProject": ({ projectId }) => (projectId === "gone" ? null : { _id: projectId }) })
  const sent = await withMentions(found, request("@p1 @p2", [project("p1"), project("p2")], { projectIds: ["p1"] }))
  assert.deepEqual(sent.projectIds, ["p1", "p2"])
  assert.deepEqual(sent.attachments, [])
  await assert.rejects(
    withMentions(found, request("@p2 @p3 @p4", ["p2", "p3", "p4"].map(project), { projectIds: ["p1"] })),
    refusal(/3 projects at once/)
  )
  await assert.rejects(withMentions(found, request("@gone", [project("gone")])), refusal(/project “gone” isn’t in Blitz/))
})

test("something deleted since it was mentioned stops the message and says what", async () => {
  await assert.rejects(
    withMentions(client({ "chatMentions:file": () => null }), request("@Notes.pdf", [notes])),
    refusal(/The file “Notes\.pdf” isn’t in Blitz any more\. Take it out/)
  )
})

test("a continued reply can't mention anything", () => {
  assert.throws(
    () => request("", [notes], { message: undefined, chatId: "c1", continuationOf: "r1" }),
    /cannot add context/
  )
})

test("an excerpt never passes its limit", () => {
  const text = Array.from({ length: 40 }, (_, index) => `[Page ${index + 1}]\n${"word ".repeat(150)}`).join("\n\n")
  for (const limit of [0, 10, 500, 5_000, 20_000])
    assert.ok(mentionExcerpt(text, limit, "word").length <= limit, String(limit))
  assert.equal(mentionExcerpt("short", 10, ""), "short")
})

test("a lab is read from its own folder, without secrets, links or packages", async () => {
  const root = await mkdtemp(join(tmpdir(), "blitz-lab-text-"))
  const outside = await mkdtemp(join(tmpdir(), "blitz-outside-"))
  try {
    await mkdir(join(root, "src"))
    await mkdir(join(root, "data"))
    await mkdir(join(root, "node_modules", "left"), { recursive: true })
    await writeFile(join(outside, "private.txt"), "OUTSIDE")
    await Promise.all([
      writeFile(join(root, "lab.json"), "{}"),
      writeFile(join(root, "README.md"), "How it works"),
      writeFile(join(root, "src", "app.js"), "const answer = 42"),
      writeFile(join(root, ".env"), "TOKEN=hidden"),
      writeFile(join(root, "credentials.json"), "PASSWORD"),
      writeFile(join(root, "picture.png"), "PNG"),
      writeFile(join(root, "node_modules", "left", "index.js"), "PACKAGE"),
      writeFile(join(root, "data", "progress.json"), '{"solved":3}'),
      symlink(join(outside, "private.txt"), join(root, "link.txt")),
      symlink(outside, join(root, "data", "linked")),
    ])
    const { code, work } = await readLabText(root)
    assert.match(code, /^--- README\.md ---\nHow it works\n\n--- src\/app\.js ---\nconst answer = 42$/)
    assert.equal(work, '--- data/progress.json ---\n{"solved":3}')
    assert.deepEqual(await readLabText(join(root, "missing")), { code: "", work: "" })

    // The folder of saved work can be a link itself.
    await rm(join(root, "data"), { recursive: true })
    await symlink(outside, join(root, "data"))
    assert.equal((await readLabText(root)).work, "")
  } finally {
    await Promise.all([root, outside].map((path) => rm(path, { recursive: true, force: true })))
  }
})

test("a lab's files that look like keys or passwords stay on the computer, and its code doesn't", async () => {
  const root = await mkdtemp(join(tmpdir(), "blitz-lab-keys-"))
  try {
    const hidden = ["api-key.txt", "token.json", "authToken.json", "passwords.csv", "service-account.json", "APIKEYS.yml", "keys/prod.txt", "data/tokens.json", "data/accesstoken.json", "data/refreshtoken.txt", "data/privatekey.json", "openaikey.txt"]
    const read = ["tokenizer.js", "tokens.js", "keyboard.json", "tokenizer.json", "data/monkeys.json"]
    await mkdir(join(root, "keys"))
    await mkdir(join(root, "data"))
    await Promise.all([...hidden, ...read].map((path) => writeFile(join(root, path), `inside ${path}`)))
    const { code, work } = await readLabText(root)
    for (const path of hidden) assert.ok(!`${code}${work}`.includes(`inside ${path}`), path)
    for (const path of read) assert.ok(`${code}${work}`.includes(`inside ${path}`), path)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a lab's database is read as its latest rows", async (context) => {
  const sqlite = (await import("node:sqlite" as string).catch(() => null)) as {
    DatabaseSync: new (path: string) => { exec: (sql: string) => void; close: () => void }
  } | null
  if (!sqlite) return context.skip("This Node.js has no SQLite")
  const root = await mkdtemp(join(tmpdir(), "blitz-lab-data-"))
  try {
    await mkdir(join(root, "data"))
    const database = new sqlite.DatabaseSync(join(root, "data", "lab.db"))
    database.exec("CREATE TABLE tries (n INTEGER, note TEXT)")
    for (let index = 1; index <= 25; index += 1) database.exec(`INSERT INTO tries VALUES (${index}, 'try ${index}')`)
    // One table that can't be read, and a number too big for JavaScript, leave the rest readable.
    database.exec("CREATE TABLE ids (id INTEGER); INSERT INTO ids VALUES (9007199254740993)")
    database.exec("CREATE TABLE broken (n TEXT); INSERT INTO broken VALUES ('{')")
    database.exec("ALTER TABLE broken ADD COLUMN bad AS (json_extract(n, '$'))")
    database.close()
    const { work } = await readLabText(root)
    assert.match(work, /Table ids, 1 rows:\n\{"id":"9007199254740993"\}/)
    assert.doesNotMatch(work, /broken/)
    assert.match(work, /Table tries, 25 rows, latest:\n\{"n":6,"note":"try 6"\}/)
    assert.match(work, /"try 25"\}$/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a long mentioned chat starts on a whole character and keeps to its room", async () => {
  // Two offsets one code unit apart, so one of them puts the cut inside an emoji.
  for (const offset of ["", "x"]) {
    const content = `${"😀".repeat(20_000)}${offset}`
    const sent = await withMentions(
      client({ "workspaceChats:get": () => ({ messages: [{ role: "assistant", content, citations: [] }] }) }),
      request("Carry on from @Old chat", [{ type: "chat", id: "c1", label: "Old chat" }])
    )
    const { text } = sent.attachments[0]
    assert.ok(text.length <= 24_000 && text.length >= 23_998)
    assert.ok(text.startsWith("[…]\n\n😀"))
    assert.ok(text.isWellFormed())
  }
})
