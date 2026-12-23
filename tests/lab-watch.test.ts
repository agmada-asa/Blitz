/** Covers opening the labs a turn made or changed before its reply finishes: which are tried, and what happens when one fails. */
import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test, { type TestContext } from "node:test"
import { getFunctionName, type FunctionReference } from "convex/server"

import { LAB_NOT_OPENING, labRetryMessage, labStillFailingNote, labUnmadeMessage, MAX_LAB_RETRIES } from "../lib/labs/app.ts"
import type { CardChatResult } from "../lib/server/card-chat.ts"
import { endsByAsking, openTurnLabs } from "../lib/server/chat-turn/labs.ts"
import { tryLab, watchLabs, type FailingLab } from "../lib/server/labs/app-watch.ts"
import { ensureProjectDirectory } from "../lib/server/project-files.ts"

/** What `watchLabs` takes for a client, a project and a reply. */
type Client = Parameters<typeof watchLabs>[0]
type ProjectId = Parameters<typeof watchLabs>[1]
type Reply = Parameters<typeof watchLabs>[2]

/** A lab's server that answers, and one that can't start. */
const WORKS = `require("node:http").createServer((_, response) => response.end("ok")).listen(process.env.PORT, process.env.HOST)`
const BROKEN = `require("a-package-nobody-installed")`

const REPLY = { chatId: "chat", messageId: "message" } as unknown as Reply

/** Makes a data folder with one project, and returns a way to write in its `Labs/` folder. */
async function project(context: TestContext) {
  const data = await mkdtemp(join(tmpdir(), "blitz-watch-"))
  const before = process.env.BLITZ_DATA_DIR
  process.env.BLITZ_DATA_DIR = data
  context.after(async () => {
    if (before === undefined) delete process.env.BLITZ_DATA_DIR
    else process.env.BLITZ_DATA_DIR = before
    await rm(data, { recursive: true, force: true })
  })
  const projectId = "project1" as ProjectId
  const labs = join(await ensureProjectDirectory(projectId), "Labs")
  await mkdir(labs, { recursive: true })
  /** Writes a lab with this code. */
  const lab = async (folder: string, code: string) => {
    await mkdir(join(labs, folder), { recursive: true })
    await writeFile(join(labs, folder, "server.cjs"), code)
    await writeFile(join(labs, folder, "lab.json"), JSON.stringify({ title: folder, start: "node server.cjs" }))
  }
  return { projectId, labs, lab }
}

/** Stands in for Convex. It knows a row for every folder named, and keeps what it is told. */
function fakeClient(rows: Record<string, { workingIn?: string; askedIn?: string; ready?: boolean }>) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const client = {
    query: async () =>
      Object.entries(rows).map(([folder, row]) => ({
        labId: folder,
        folder,
        code: "x",
        ready: row.ready ?? true,
        workingIn: row.workingIn ?? null,
        askedIn: row.askedIn ?? null,
      })),
    mutation: async (reference: FunctionReference<"mutation">, args: Record<string, unknown>) =>
      void calls.push({ name: getFunctionName(reference).split(":")[1], args }),
  } as unknown as Client
  return { client, calls }
}

/** Lets the watcher read the labs as they are before the agent starts. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 200))

test("a lab is tried on a copy, and one that can't start says why", async (context) => {
  const { labs, lab } = await project(context)
  // It would leave a file behind if it ran in the lab's own folder.
  await lab("works", `require("node:fs").writeFileSync("ran.txt", ""); ${WORKS}`)
  await lab("broken", BROKEN)
  const { signal } = new AbortController()
  assert.equal(await tryLab(join(labs, "works"), "node server.cjs", signal), null)
  assert.deepEqual((await readdir(join(labs, "works"))).sort(), ["lab.json", "server.cjs"])
  const failure = await tryLab(join(labs, "broken"), "node server.cjs", signal)
  assert.match(failure?.error ?? "", /stopped as soon as it started/)
  assert.match(failure?.log ?? "", /a-package-nobody-installed/)
  // The agent is shown the lab's own folder, not the copy's.
  assert.doesNotMatch(failure?.log ?? "", /blitz-check-/)
})

test("stopping the turn stops the lab being tried", async (context) => {
  const { labs, lab } = await project(context)
  await lab("silent", "setInterval(() => undefined, 1000)")
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 500)
  const began = Date.now()
  await assert.rejects(tryLab(join(labs, "silent"), "node server.cjs", stop.signal), { name: "AbortError" })
  assert.ok(Date.now() - began < 30_000)
})

test("only the labs a turn made, changed or was asked about are tried", async (context) => {
  const { projectId, labs, lab } = await project(context)
  await lab("untouched", BROKEN)
  await lab("changed", WORKS)
  await lab("asked", BROKEN)
  const { client, calls } = fakeClient({
    untouched: {},
    changed: { workingIn: "chat" },
    asked: { askedIn: "message" },
    made: {},
    elsewhere: { workingIn: "another chat" },
  })
  const watching = watchLabs(client, projectId, REPLY)
  const { signal } = new AbortController()
  await settle()
  await lab("changed", BROKEN)
  await lab("made", BROKEN)
  await lab("elsewhere", BROKEN)
  assert.deepEqual((await watching.failing(signal)).map((failed) => failed.folder).sort(), ["asked", "changed", "made"])

  // Installing what is missing changes no code, so one that failed is always tried again.
  const installed = join(labs, "made", "node_modules", "a-package-nobody-installed", "index.js")
  await mkdir(dirname(installed), { recursive: true })
  await writeFile(installed, WORKS)
  await lab("changed", `${WORKS}\n`)
  const failing = await watching.failing(signal)
  assert.deepEqual(failing.map((failed) => failed.folder), ["asked"])

  await watching.finish(failing)
  await watching.finish()
  const errors = calls.filter(({ name }) => name === "setWork")
  assert.equal(errors.length, 1)
  assert.equal(errors[0].args.labId, "asked")
  assert.equal(errors[0].args.error, LAB_NOT_OPENING)
})

test("a lab that can't be tried hides nothing about the others", { skip: process.platform === "win32" }, async (context) => {
  context.mock.method(console, "warn", () => undefined)
  const { projectId, labs, lab } = await project(context)
  const watching = watchLabs(fakeClient({ broken: {}, unreadable: {} }).client, projectId, REPLY)
  await settle()
  await lab("broken", BROKEN)
  await lab("unreadable", WORKS)
  await writeFile(join(labs, "unreadable", "private.txt"), "", { mode: 0o000 })
  const failing = await watching.failing(new AbortController().signal)
  assert.deepEqual(failing.map((failed) => failed.folder), ["broken"])
  await watching.finish()
})

/** A lab that failed. */
const failed = { labId: "a", folder: "joins", title: "Joins", error: "It stopped as soon as it started.", log: "boom" } as unknown as FailingLab

/** Runs `openTurnLabs` where each try of the labs gives the next of `tries`, and the agent answers with `answers`. */
async function open(tries: FailingLab[][], answers: (string | Error)[] = [], { said = "Made it.", unmade }: { said?: string; unmade?: string } = {}) {
  const sent: { message: string; threadId: string }[] = []
  const activity: string[] = []
  let streamed = said
  const outcome = await openTurnLabs({
    labs: { failing: async () => tries.shift() ?? [], unmade: async () => unmade },
    result: { threadId: "thread", turnId: "0", text: said, durationMs: 5 } as CardChatResult,
    signal: new AbortController().signal,
    carryOn: async (message, threadId) => {
      sent.push({ message, threadId })
      const answer = answers.shift() ?? ""
      if (answer instanceof Error) throw answer
      streamed += answer
      return { threadId, turnId: String(sent.length), text: answer, durationMs: 5 } as CardChatResult
    },
    partial: () => "",
    write: (text) => void (streamed += text),
    activity: (event) => void activity.push(`${event.title}: ${event.status}`),
  })
  return { ...outcome, sent, activity, streamed }
}

test("a reply whose labs open is left alone", async () => {
  const { result, failing, sent, activity } = await open([[]])
  assert.equal(result.text, "Made it.")
  assert.deepEqual([failing, sent, activity], [[], [], []])
})

test("an agent is sent back to a lab that doesn't open, in the same reply", async () => {
  const { result, failing, sent, activity, streamed } = await open([[failed], []], ["Fixed a missing package."])
  assert.equal(result.text, "Made it.\n\nFixed a missing package.")
  // What the learner watched arrive is what gets saved.
  assert.equal(streamed, result.text)
  assert.equal(result.turnId, "1")
  assert.equal(result.durationMs, 10)
  assert.deepEqual(failing, [])
  assert.deepEqual(sent, [{ message: labRetryMessage([failed]), threadId: "thread" }])
  assert.match(sent[0].message, /Labs\/joins: It stopped as soon as it started\.\n\n[^]*boom/)
  assert.deepEqual(activity, ['Open the lab "Joins": failed'])
})

test("an agent that stops without making the lab is sent back once, unless it asked something", async () => {
  const made = await open([[]], ["Here it is."], { said: "I'll build it next.", unmade: "joins" })
  assert.deepEqual(made.sent, [{ message: labUnmadeMessage("joins"), threadId: "thread" }])
  assert.equal(made.result.text, "I'll build it next.\n\nHere it is.")
  assert.equal(made.streamed, made.result.text)
  const asked = await open([[]], [], { said: "Which unit is it for?\n", unmade: "joins" })
  assert.deepEqual(asked.sent, [])
})

test("a reply ends by asking when its question is followed by the answers to choose from, or by a last sentence", () => {
  for (const text of [
    "Which unit is it for?",
    "**Which unit is it for?**",
    "Should it cover joins (inner and outer)? I can start once I know.",
    "I read the material.\n\nWhich would you like?\n\n- A game\n- A simulator",
    "Which would you like?\n1. A game\n\n2. A simulator",
  ])
    assert.equal(endsByAsking(text), true, text)
  for (const text of [
    "What does it need? A database.\n\nI'll build it next.",
    "I'll build these next:\n\n- The editor\n- The marking",
    "I'll follow https://example.com/search?q=joins next.",
    "",
  ])
    assert.equal(endsByAsking(text), false, text)
})

test("a lab asked for from the Labs page counts as unmade until its folder has a lab.json", async (context) => {
  const { projectId, lab } = await project(context)
  const { client } = fakeClient({ joins: { askedIn: "message", ready: false }, other: { ready: false } })
  const watching = watchLabs(client, projectId, REPLY)
  assert.equal(await watching.unmade(), "joins")
  await lab("joins", WORKS)
  assert.equal(await watching.unmade(), undefined)
  await watching.finish()
})

test("a lab that never opens is said so at the end, whatever the agent wrote", async () => {
  const { result, failing, sent, streamed } = await open([[failed], [failed], [failed]], ["Fixed.", "Fixed again."])
  assert.equal(sent.length, MAX_LAB_RETRIES)
  assert.deepEqual(failing, [failed])
  assert.equal(result.text, `Made it.\n\nFixed.\n\nFixed again.\n\n${labStillFailingNote([failed])}`)
  assert.equal(streamed, result.text)
})

test("an agent that can't be sent back keeps its reply", async (context) => {
  context.mock.method(console, "warn", () => undefined)
  const { result, failing } = await open([[failed], [failed]], [new Error("usage limit")])
  assert.match(result.text, /^Made it\./)
  assert.ok(result.text.endsWith(labStillFailingNote([failed])))
  assert.deepEqual(failing, [failed])
})

test("a turn stopped while its labs are tried ends as stopped or out of time", async () => {
  for (const [reason, expected] of [
    [undefined, "aborted"],
    [new DOMException("", "TimeoutError"), "timeout"],
  ] as const) {
    const stop = new AbortController()
    stop.abort(reason)
    const labs = {
      failing: async (signal: AbortSignal): Promise<FailingLab[]> => {
        signal.throwIfAborted()
        return []
      },
      unmade: async () => undefined,
    }
    const nothing = () => undefined
    await assert.rejects(
      openTurnLabs({
        labs,
        result: { threadId: "thread", turnId: "0", text: "" } as CardChatResult,
        signal: stop.signal,
        carryOn: () => assert.fail("The agent was asked to carry on"),
        partial: () => "",
        write: nothing,
        activity: nothing,
      }),
      { reason: expected }
    )
  }
})
