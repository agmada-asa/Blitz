/** Tests when labs get Blitz's own Node.js, and that a bad download is never used. */
import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import test, { type TestContext } from "node:test"

import { labGuide } from "../lib/server/labs/app-guide.ts"
import { ensureLabNode, LabNodeError, labNodeMissing, usesLabNode, withLabNode, type LabNodeHost } from "../lib/server/labs/app-node.ts"

const npm = process.platform === "win32" ? "npm.cmd" : "npm"

/** Makes a temporary folder that goes when the test ends. */
async function temporary(context: TestContext): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "blitz-lab-node-"))
  context.after(() => rm(folder, { recursive: true, force: true }))
  return folder
}

/** Puts a stand-in for npm in a folder. */
async function addNpm(folder: string, name = npm): Promise<string> {
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, name), "", { mode: 0o755 })
  return folder
}

test("a computer with npm keeps using its own", async (context) => {
  const folder = await temporary(context)
  const own = { PATH: await addNpm(join(folder, "own")) }
  const host: LabNodeHost = { build: "darwin-arm64", electron: false, folder: join(folder, "node") }
  assert.equal(labNodeMissing(own, host), false)
  assert.equal(withLabNode(own, host), own)
})

test("a computer without npm, and the Mac app, use Blitz's copy once it is there", async (context) => {
  const folder = await temporary(context)
  const host: LabNodeHost = { build: "darwin-arm64", electron: false, folder: join(folder, "node") }
  const bare = { PATH: join(folder, "nothing"), HOME: "/home/me" }
  const own = { PATH: await addNpm(join(folder, "own")) }
  assert.equal(labNodeMissing(bare, host), true)
  assert.equal(labNodeMissing(own, { ...host, electron: true }), true)
  assert.equal(withLabNode(bare, host), bare)

  const programs = await addNpm(join(host.folder, "v24.24.0-darwin-arm64", "bin"), "npm")
  assert.equal(labNodeMissing(bare, host), false)
  assert.deepEqual(withLabNode(bare, host), { PATH: [programs, bare.PATH].join(delimiter), HOME: "/home/me" })
  assert.equal(withLabNode(own, { ...host, electron: true }).PATH, [programs, own.PATH].join(delimiter))
})

test("a download that isn't the file expected is thrown away", { skip: process.platform !== "darwin" }, async (context) => {
  const folder = await temporary(context)
  const { PATH, BLITZ_LAB_NODE_DIR } = process.env
  const realFetch = globalThis.fetch
  let downloads = 0
  context.after(() => {
    process.env.PATH = PATH
    if (BLITZ_LAB_NODE_DIR === undefined) delete process.env.BLITZ_LAB_NODE_DIR
    else process.env.BLITZ_LAB_NODE_DIR = BLITZ_LAB_NODE_DIR
    globalThis.fetch = realFetch
  })
  context.mock.method(console, "error", () => undefined)
  process.env.PATH = join(folder, "nothing")
  process.env.BLITZ_LAB_NODE_DIR = folder
  globalThis.fetch = async () => {
    downloads += 1
    return new Response("something else")
  }
  const results = await Promise.allSettled([ensureLabNode(), ensureLabNode()])
  for (const result of results) assert.ok(result.status === "rejected" && result.reason instanceof LabNodeError)
  assert.equal(downloads, 1, "two labs asked for at once share a download")
  assert.deepEqual(await readdir(folder), [])
  assert.equal(labNodeMissing(), true)
})

test("the guide sends an agent to Blitz's Node.js only where labs run on it", async (context) => {
  const folder = await temporary(context)
  const own = { PATH: await addNpm(join(folder, "own")) }
  const host: LabNodeHost = { build: "darwin-arm64", electron: false, folder: join(folder, "node") }
  assert.equal(usesLabNode(own, host), false)
  assert.equal(usesLabNode({ PATH: join(folder, "nothing") }, host), true)
  // Set up or not, the Mac app's labs run on the copy, so an agent there always has to use it.
  await addNpm(join(host.folder, "v24.24.0-darwin-arm64", "bin"), "npm")
  assert.equal(usesLabNode(own, { ...host, electron: true }), true)
  assert.doesNotMatch(labGuide("node check-lab.ts"), /setup-lab-node|Before you start/)
  assert.match(labGuide("node check-lab.ts", "node setup-lab-node.ts"), /## Before you start[\s\S]+node setup-lab-node\.ts[\s\S]+## The course/)
})
