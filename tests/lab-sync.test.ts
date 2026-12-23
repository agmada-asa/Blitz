/** Covers keeping the Labs page in step with a project's folder: what is added, kept and forgotten, and what counts as a change. */
import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test, { type TestContext } from "node:test"
import { getFunctionName, type FunctionReference } from "convex/server"

import { labFolderName, parseLabManifest } from "../lib/labs/app.ts"
import { endStrandedLabWork } from "../lib/server/labs/app-build.ts"
import { findLabFolders, fingerprint, syncLabApps } from "../lib/server/labs/app-folders.ts"
import { ensureProjectDirectory } from "../lib/server/project-files.ts"

/** What `syncLabApps` takes for a client and a project. */
type Client = Parameters<typeof syncLabApps>[0]
type ProjectId = Parameters<typeof syncLabApps>[1]

/** A lab as `labApps.known` returns it. */
type Known = { labId: string; folder: string; code: string | null; ready: boolean; workingIn?: string | null }

/** Makes a data folder with one project, and returns the project's `Labs/` folder and a way to write in it. */
async function project(context: TestContext) {
  const data = await mkdtemp(join(tmpdir(), "blitz-sync-"))
  const before = process.env.BLITZ_DATA_DIR
  process.env.BLITZ_DATA_DIR = data
  context.after(async () => {
    if (before === undefined) delete process.env.BLITZ_DATA_DIR
    else process.env.BLITZ_DATA_DIR = before
    await rm(data, { recursive: true, force: true })
  })
  const projectId = "project1" as ProjectId
  const labs = join(await ensureProjectDirectory(projectId), "Labs")
  /** Writes a file in `Labs/`, with its folders. */
  const write = async (path: string, text: string) => {
    await mkdir(dirname(join(labs, path)), { recursive: true })
    await writeFile(join(labs, path), text)
  }
  return { projectId, labs, write }
}

/** Stands in for Convex with the labs it has, and keeps what it is told. */
function fakeClient(known: Known[]) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const client = {
    query: async () => known,
    mutation: async (reference: FunctionReference<"mutation">, args: Record<string, unknown>) =>
      void calls.push({ name: getFunctionName(reference).split(":")[1], args }),
  } as unknown as Client
  return { client, calls }
}

test("Blitz's own folders and names Windows keeps are never used for a lab", async (context) => {
  assert.equal(labFolderName("Material", []), "material-2")
  assert.equal(labFolderName("Look", ["look-2"]), "look-3")
  assert.equal(labFolderName("Con", []), "con-2")
  const { projectId, write } = await project(context)
  await write("material/lab.json", '{"title":"Not a lab"}')
  await write("Look/lab.json", '{"title":"Nor this"}')
  await write("joins/lab.json", '{"title":"Joins"}')
  assert.deepEqual((await findLabFolders(projectId))?.map(({ folder }) => folder), ["joins"])
})

test("a lab is forgotten when its folder goes, not when lab.json can't be read", async (context) => {
  const { projectId, write } = await project(context)
  await write("half-written/lab.json", '{"title":"Joi')
  await write("no-manifest/server.js", "")
  const { client, calls } = fakeClient([
    { labId: "a", folder: "half-written", code: "x", ready: true },
    { labId: "b", folder: "no-manifest", code: "x", ready: true },
    { labId: "c", folder: "deleted", code: "x", ready: true },
    // Asked for a moment ago, so its agent hasn't made the folder yet.
    { labId: "d", folder: "not-made-yet", code: null, ready: false },
  ])
  await syncLabApps(client, projectId)
  assert.deepEqual(calls, [{ name: "forget", args: { labId: "c" } }])
})

test("a lab whose folder an agent has moved stays until that agent has finished", async (context) => {
  const { projectId, write } = await project(context)
  await write("AGENTS.md", "")
  const known = [{ labId: "a", folder: "being-made-again", code: "x", ready: true, workingIn: "chat" }]
  const agent = { chatId: "chat", since: 5 } as unknown as NonNullable<Parameters<typeof syncLabApps>[2]>["agent"]
  const during = fakeClient(known)
  await syncLabApps(during.client, projectId, { agent })
  await syncLabApps(during.client, projectId)
  assert.deepEqual(during.calls, [])
  const after = fakeClient(known)
  await syncLabApps(after.client, projectId, { agent, finished: true })
  assert.deepEqual(after.calls, [{ name: "forget", args: { labId: "a" } }])
})

test("a lab's code is summed up when it is found and when an agent has finished", async (context) => {
  const { projectId, write } = await project(context)
  await write("new/lab.json", '{"title":"New"}')
  await write("old/lab.json", '{"title":"Old"}')
  const known = [{ labId: "old", folder: "old", code: "x", ready: true }]
  const agent = { chatId: "chat", since: 5 } as unknown as NonNullable<Parameters<typeof syncLabApps>[2]>["agent"]

  const during = fakeClient(known)
  await syncLabApps(during.client, projectId, { agent })
  /** The arguments a folder was saved with. */
  const saved = ({ calls }: typeof during, folder: string) => calls.find(({ args }) => args.folder === folder)?.args
  assert.equal(typeof saved(during, "new")?.code, "string")
  assert.equal(saved(during, "old")?.code, undefined)
  assert.deepEqual(saved(during, "new")?.agent, agent)
  // Named, so that one deleted in the meantime isn't added again.
  assert.equal(saved(during, "old")?.labId, "old")
  assert.equal(saved(during, "new")?.labId, undefined)

  const after = fakeClient(known)
  await syncLabApps(after.client, projectId, { agent, finished: true })
  assert.equal(typeof saved(after, "old")?.code, "string")

  // One that another chat is still changing isn't started from half-written code.
  const elsewhere = fakeClient([{ ...known[0], workingIn: "another chat" }])
  await syncLabApps(elsewhere.client, projectId, { agent, finished: true })
  assert.equal(saved(elsewhere, "old")?.code, undefined)
  const own = fakeClient([{ ...known[0], workingIn: "chat" }])
  await syncLabApps(own.client, projectId, { agent, finished: true })
  assert.equal(typeof saved(own, "old")?.code, "string")
})

test("using a lab doesn't count as changing it, and changing it does", async (context) => {
  const { labs, write } = await project(context)
  const manifest = parseLabManifest('{"title":"Joins"}')!
  const sum = () => fingerprint(join(labs, "joins"), manifest)
  await write("joins/server.js", "one")
  await write("joins/src/data/tasks.json", "[1]")
  await write("joins/dist/app.js", "one")
  let code = await sum()

  for (const path of ["data/saved.json", "store/work.sqlite", "store/work.sqlite-wal", "server.log", "node_modules/a/index.js", ".check/desktop.png"])
    await write(`joins/${path}`, "written by the lab")
  await utimes(join(labs, "joins/server.js"), 1, 1)
  assert.equal(await sum(), code)

  // Tasks an agent wrote and a build of the lab are its code, whatever their folders are called.
  for (const path of ["src/data/tasks.json", "dist/app.js", "server.js"]) {
    await write(`joins/${path}`, "two")
    const next = await sum()
    assert.notEqual(next, code, path)
    code = next
  }
})

test("a change is noticed beside a program with thousands of files", async (context) => {
  const { labs, write } = await project(context)
  const manifest = parseLabManifest('{"title":"Python"}')!
  const sum = () => fingerprint(join(labs, "python"), manifest)
  await write("python/server.js", "one")
  await write("python/src/marking.js", "one")
  await mkdir(join(labs, "python/python/lib"), { recursive: true })
  await Promise.all(Array.from({ length: 4_200 }, (_, index) => writeFile(join(labs, `python/python/lib/${index}.py`), "")))
  let code = await sum()
  assert.equal(await sum(), code)
  for (const path of ["server.js", "src/marking.js", "python/lib/4100.py"]) {
    await write(`python/${path}`, "changed")
    const next = await sum()
    assert.notEqual(next, code, path)
    code = next
  }
})

test("a lab renamed while the folder is being read keeps its new name", async (context) => {
  const { projectId, write } = await project(context)
  await write("first/lab.json", '{"title":"First"}')
  await write("second/lab.json", '{"title":"Old name"}')
  const { client, calls } = fakeClient([])
  const mutation = client.mutation as (...args: unknown[]) => Promise<unknown>
  // Saving the first lab stands in for anything slow that happens between reading the folder and saving the second.
  client.mutation = (async (...args: unknown[]) => {
    if (!calls.length) await write("second/lab.json", '{"title":"New name","summary":"Mine"}')
    return mutation(...args)
  }) as typeof client.mutation
  await syncLabApps(client, projectId)
  const second = calls.find(({ args }) => args.folder === "second")
  assert.deepEqual([second?.args.title, second?.args.summary], ["New name", "Mine"])
})

test("a lab whose work never started is let go of", async () => {
  const since = Date.now() - 60_000
  const app = { chatId: null, workingMessageId: null, starting: true }
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const client = {
    query: async () => ({
      labs: [
        { id: "stranded", app: { ...app, workingSince: since } },
        { id: "just-asked-for", app: { ...app, workingSince: Date.now() } },
      ],
    }),
    mutation: async (reference: FunctionReference<"mutation">, args: Record<string, unknown>) =>
      void calls.push({ name: getFunctionName(reference).split(":")[1], args }),
  } as unknown as Parameters<typeof endStrandedLabWork>[0]
  await endStrandedLabWork(client, "project1" as ProjectId, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, "giveUp")
  assert.equal(calls[0].args.labId, "stranded")
  assert.equal(calls[0].args.since, since)
})
