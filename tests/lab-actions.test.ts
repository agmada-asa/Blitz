/** Covers what the learner does to a lab from its ⋯ menu: renaming it, editing its description and deleting it. */
import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"
import { getFunctionName, type FunctionReference } from "convex/server"

import { describeLabManifest, MANIFEST_LIMITS, parseLabManifest } from "../lib/labs/app.ts"
import { registerChatRun } from "../lib/server/chat-run-registry.ts"
import { fingerprint, writeLabDetails } from "../lib/server/labs/app-folders.ts"
import { removeLab, stopProjectLabs } from "../lib/server/labs/app-remove.ts"
import { openLabApp } from "../lib/server/labs/app-server.ts"
import { ensureProjectDirectory } from "../lib/server/project-files.ts"

/** What `removeLab` takes for a client and a lab. */
type Client = Parameters<typeof removeLab>[0]
type LabId = Parameters<typeof removeLab>[1]
type ProjectId = Parameters<typeof stopProjectLabs>[1]

/** A lab's server that answers. */
const SERVER = `require("node:http").createServer((_, response) => response.end("ok")).listen(process.env.PORT, process.env.HOST)`

/** Makes a data folder with one project holding one lab, and returns the lab's folder. */
async function labFolder(context: TestContext): Promise<string> {
  const data = await mkdtemp(join(tmpdir(), "blitz-actions-"))
  const before = process.env.BLITZ_DATA_DIR
  process.env.BLITZ_DATA_DIR = data
  context.after(async () => {
    if (before === undefined) delete process.env.BLITZ_DATA_DIR
    else process.env.BLITZ_DATA_DIR = before
    await rm(data, { recursive: true, force: true })
  })
  const folder = join(await ensureProjectDirectory("project1"), "Labs", "joins")
  await mkdir(join(folder, "data"), { recursive: true })
  await writeFile(join(folder, "data", "work.json"), "{}")
  await writeFile(join(folder, "server.cjs"), SERVER)
  await writeFile(join(folder, "lab.json"), JSON.stringify({ title: "Joins", start: "node server.cjs" }))
  return folder
}

/**
 * Stands in for Convex with one lab.
 * @param reply Returns the reply an agent is working on the lab in, `starting` before it has one, or null when nobody is.
 */
function fakeClient(labId: string, reply: () => { chatId: string; messageId: string } | "starting" | null = () => null) {
  const calls: string[] = []
  let gone = false
  const client = {
    query: async (reference: FunctionReference<"query">) => {
      if (getFunctionName(reference) === "labApps:known") return [{ labId }]
      if (gone) return null
      const working = reply()
      const { chatId = null, messageId = null } = working && working !== "starting" ? working : {}
      return { projectId: "project1", folder: "joins", state: { chatId, workingMessageId: messageId } }
    },
    mutation: async (reference: FunctionReference<"mutation">) => {
      const name = getFunctionName(reference)
      if (name === "labApps:claim" && reply()) return "busy"
      calls.push(name)
      if (name === "labs:remove") gone = true
      return "claimed"
    },
  } as unknown as Client
  return { client, calls }
}

/** Whether a path is still there. */
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false
  )

test("a new name and description change only those in lab.json", () => {
  const before = JSON.stringify({ title: "Joins", summary: "Old", start: "node server.cjs", cover: "cover.svg", extra: [1] })
  const described = describeLabManifest(before, { title: "  SQL\njoins ", summary: " Join  two tables. " })
  assert.deepEqual(JSON.parse(described?.text ?? ""), {
    title: "SQL joins",
    summary: "Join two tables.",
    start: "node server.cjs",
    cover: "cover.svg",
    extra: [1],
  })
  // What is saved has to match what is read back, or the next look at the folder would change it.
  const long = describeLabManifest(before, { title: "t".repeat(200), summary: "s".repeat(900) })
  const read = parseLabManifest(long?.text ?? "")
  assert.deepEqual([read?.title, read?.summary], [long?.title, long?.summary])
  assert.equal(long?.title.length, MANIFEST_LIMITS.title)
  // A description can be cleared, a name can't, and a file that can't be read isn't replaced.
  assert.equal(describeLabManifest(before, { title: "Joins", summary: "" })?.summary, "")
  assert.equal(describeLabManifest(before, { title: " ", summary: "x" }), null)
  assert.equal(describeLabManifest('{"title":"Joi', { title: "Joins", summary: "" }), null)
})

test("renaming a lab doesn't count as a change to its code, and leaves nothing behind", async (context) => {
  const folder = await labFolder(context)
  /** Sums up the lab's code as it is now. */
  const code = async () => {
    const manifest = parseLabManifest(await readFile(join(folder, "lab.json"), "utf8"))
    assert.ok(manifest)
    return fingerprint(folder, manifest)
  }
  const before = await code()
  assert.deepEqual(await writeLabDetails(folder, { title: "SQL joins", summary: "Join tables." }), {
    title: "SQL joins",
    summary: "Join tables.",
  })
  assert.equal(await code(), before)
  assert.deepEqual((await readdir(folder)).sort(), ["data", "lab.json", "server.cjs"])
  await rm(join(folder, "lab.json"))
  assert.equal(await writeLabDetails(folder, { title: "SQL joins", summary: "" }), null)
})

test("deleting a lab stops it, then deletes its folder with the work in it, then its row", async (context) => {
  const folder = await labFolder(context)
  const labId = "running-lab" as LabId
  const door = await openLabApp(labId, folder, async () => "node server.cjs")
  assert.ok("port" in door)
  const { client, calls } = fakeClient(labId)
  assert.equal(await removeLab(client, labId), "removed")
  assert.equal(await exists(folder), false)
  assert.deepEqual(calls, ["labApps:claim", "labs:remove"])
  await assert.rejects(fetch(`http://127.0.0.1:${door.port}/`))
  // A second press finds it gone, which is what was wanted.
  assert.equal(await removeLab(client, labId), "removed")
})

test("deleting a lab first stops the agent working on it", async (context) => {
  const folder = await labFolder(context)
  const run = { chatId: "chat-deleting", messageId: "message-deleting" }
  const controller = new AbortController()
  let working = true
  const unregister = registerChatRun(run.chatId, run.messageId, controller, Date.now() + 60_000)
  controller.signal.addEventListener("abort", () => {
    // Its last file, written as it stops.
    void writeFile(join(folder, "late.js"), "").then(() => {
      working = false
      unregister()
    })
  })
  // The reply is there to stop only once it has begun.
  let looks = 0
  const { client, calls } = fakeClient("made-lab", () => (!working ? null : ++looks < 3 ? "starting" : run))
  assert.equal(await removeLab(client, "made-lab" as LabId), "removed")
  assert.equal(controller.signal.aborted, true)
  assert.equal(await exists(folder), false)
  assert.deepEqual(calls, ["labApps:claim", "labs:remove"])
})

test("nothing is deleted when the agent working on a lab can't be stopped", async (context) => {
  const folder = await labFolder(context)
  const { client, calls } = fakeClient("busy-lab", () => "starting")
  assert.equal(await removeLab(client, "busy-lab" as LabId, 0), "busy")
  assert.equal(await exists(join(folder, "data", "work.json")), true)
  assert.deepEqual(calls, [])
})

test("deleting a project stops its running labs and keeps their folders", async (context) => {
  const folder = await labFolder(context)
  const door = await openLabApp("project-lab", folder, async () => "node server.cjs")
  assert.ok("port" in door)
  await stopProjectLabs(fakeClient("project-lab").client, "project1" as ProjectId)
  await assert.rejects(fetch(`http://127.0.0.1:${door.port}/`))
  assert.equal(await exists(folder), true)
})
