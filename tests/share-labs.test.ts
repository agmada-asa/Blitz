/** Checks what of a lab is shared, and that a received one can't run before the learner agrees. */
import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"

import { acceptSharedLab, isUntrustedLab, prepareSharedLab } from "../lib/server/labs/app-shared.ts"
import { openLabApp } from "../lib/server/labs/app-server.ts"
import { labFolderPath } from "../lib/server/labs/app-folders.ts"
import { ShareArchive, ShareArchiveError, ShareArchiveWriter } from "../lib/server/share/archive.ts"
import { addSharedLab, writeSharedLab } from "../lib/server/share/labs.ts"

let root = ""
before(async () => {
  root = await mkdtemp(join(tmpdir(), "blitz-share-labs-"))
  process.env.BLITZ_DATA_DIR = join(root, "data")
})
after(() => rm(root, { recursive: true, force: true }))

/** Writes files into a folder, making the folders they need. */
async function write(folder: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(folder, name, ".."), { recursive: true })
    await writeFile(join(folder, name), text)
  }
}

const manifest = JSON.stringify({ title: "Packet race", summary: "Race packets.", start: "node server.js" })

test("a lab is shared without the learner's work, and waits for them to agree", async () => {
  const lab = join(root, "lab")
  await write(lab, {
    "lab.json": manifest,
    "server.js": "console.log('hi')",
    "src/data/routes.json": "[]",
    "data/answers.json": "mine",
    ".env": "SECRET=1",
    "src/.cache/x": "x",
    "node_modules/thing/index.js": "x",
    "progress.sqlite": "x",
    "debug.log": "x",
  })
  const path = join(root, "lab.blitz")
  const writer = await ShareArchiveWriter.create(path)
  await writeSharedLab(writer, "l1", lab)
  await writer.finish()
  const archive = await ShareArchive.open(path)
  assert.deepEqual(archive.list().map((entry) => entry.name).sort(), [
    "labs/l1/lab.json",
    "labs/l1/server.js",
    "labs/l1/src/data/routes.json",
  ])

  const first = await addSharedLab(archive, "l1", "Packet race", "project1")
  const second = await addSharedLab(archive, "l1", "Packet race", "project1")
  assert.notEqual(first, second)
  await archive.close()
  const folder = await labFolderPath("project1", first)
  assert.deepEqual((await readdir(join(folder, ".."))).sort(), [first, second].sort())
  assert.equal(await readFile(join(folder, "server.js"), "utf8"), "console.log('hi')")

  assert.equal(await isUntrustedLab(folder), true)
  await assert.rejects(prepareSharedLab(folder), /agreed to run/)
  const refused = await openLabApp("lab1", folder, async () => "node server.js")
  assert.ok("error" in refused && /agreed to run/.test(refused.error))
  await acceptSharedLab(folder)
  assert.equal(await isUntrustedLab(folder), false)
  await prepareSharedLab(folder)
  // A lab made here has no marker and is never asked about.
  assert.equal(await isUntrustedLab(lab), false)
})

test("a file can't arrive with a lab already agreed to, or without a lab in it", async () => {
  const path = join(root, "sneaky.blitz")
  const writer = await ShareArchiveWriter.create(path)
  await writer.addText("labs/l1/lab.json", manifest)
  await writer.addText("labs/l1/.shared.json", '{"accepted":true,"installed":true}')
  await writer.addText("labs/l1/node_modules/x/index.js", "x")
  await writer.addText("labs/l2/lab.json", "not a manifest")
  await writer.finish()
  const archive = await ShareArchive.open(path)
  const folder = await labFolderPath("project2", await addSharedLab(archive, "l1", "Sneaky", "project2"))
  assert.equal(await isUntrustedLab(folder), true)
  assert.deepEqual((await readdir(folder)).sort(), [".shared.json", "data", "lab.json"])
  await assert.rejects(addSharedLab(archive, "l2", "Broken", "project2"), ShareArchiveError)
  await assert.rejects(addSharedLab(archive, "l3", "Missing", "project2"), ShareArchiveError)
  // Nothing is left half unpacked.
  assert.equal((await readdir(join(folder, ".."))).length, 1)
  await archive.close()
})
