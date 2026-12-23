/** Checks what of a lab is shared, and that a received one can't run before the learner agrees. */
import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"

import { acceptSharedLab, isUntrustedLab, prepareSharedLab } from "../lib/server/labs/app-shared.ts"
import { openLabApp, stopLabApp, withLabStopped } from "../lib/server/labs/app-server.ts"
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
    "credentials.json": "x",
    "certs/server.pem": "x",
    "config/service-account-prod.json": "x",
    "src/tokens.js": "export {}",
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
    "labs/l1/src/tokens.js",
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
  // Nor can an agent's check of it, which is a way of running it.
  const check = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/check-lab.ts", folder], { encoding: "utf8" })
  assert.equal(check.status, 1)
  assert.match(check.stdout, /hasn't agreed to run it/)
  const refused = await openLabApp("lab1", folder, async () => "node server.js")
  assert.ok("error" in refused && /agreed to run/.test(refused.error))
  await acceptSharedLab(folder)
  assert.equal(await isUntrustedLab(folder), false)
  await prepareSharedLab(folder)
  // A lab made here has no marker and is never asked about.
  assert.equal(await isUntrustedLab(lab), false)
})

test("deleting a shared lab doesn't wait for its packages to install", async () => {
  const lab = join(root, "slow")
  await write(lab, {
    "lab.json": manifest,
    ".shared.json": '{"accepted":true,"installed":false}',
    "wait.js": "require('fs').writeFileSync('started', ''); setTimeout(() => undefined, 60_000)",
    "package.json": JSON.stringify({
      name: "slow",
      version: "1.0.0",
      dependencies: { dep: "file:./dep" },
      scripts: { preinstall: "node wait.js" },
    }),
    "dep/package.json": '{"name":"dep","version":"1.0.0"}',
  })
  const opened = openLabApp("slow", lab, async () => "node server.js")
  const again = openLabApp("slow", lab, async () => "node server.js")
  for (let tries = 0; tries < 100 && !(await readdir(lab)).includes("started"); tries += 1)
    await new Promise((resolve) => setTimeout(resolve, 100))
  assert.ok((await readdir(lab)).includes("started"))
  const began = Date.now()
  // Stopping it because an agent changed something nearby neither ends the installing nor waits for it.
  await stopLabApp("slow")
  assert.ok(Date.now() - began < 1_000)
  assert.equal(await Promise.race([opened, new Promise((resolve) => setTimeout(resolve, 300, "installing"))]), "installing")
  await withLabStopped("slow", () => rm(lab, { recursive: true, force: true }))
  assert.ok(Date.now() - began < 5_000)
  for (const door of await Promise.all([opened, again])) assert.ok("error" in door)
})

test("a shared lab changed while it installs opens as it was changed", async () => {
  const lab = join(root, "changed")
  const server = (says: string) =>
    `require("fs").writeFileSync("ran", "${says}"); require("http").createServer((_, reply) => reply.end()).listen(process.env.PORT, process.env.HOST)`
  await write(lab, {
    ".shared.json": '{"accepted":true,"installed":false}',
    "old.js": server("old"),
    "new.js": server("new"),
    "wait.js": "require('fs').appendFileSync('installs', 'x'); setTimeout(() => undefined, 1_000)",
    "package.json": JSON.stringify({
      name: "changed",
      version: "1.0.0",
      dependencies: { dep: "file:./dep" },
      scripts: { preinstall: "node wait.js" },
    }),
    "dep/package.json": '{"name":"dep","version":"1.0.0"}',
  })
  let start = "node old.js"
  const opened = openLabApp("changed", lab, async () => start)
  const installs = () => readFile(join(lab, "installs"), "utf8").catch(() => "")
  for (let tries = 0; tries < 100 && !(await installs()); tries += 1) await new Promise((resolve) => setTimeout(resolve, 100))
  start = "node new.js"
  await stopLabApp("changed")
  assert.ok("port" in (await opened))
  await stopLabApp("changed")
  assert.equal(await installs(), "xx")
  assert.equal(await readFile(join(lab, "ran"), "utf8"), "new")
})

test("installing a lab's packages ends when Blitz does", async () => {
  const lab = join(root, "orphan")
  await write(lab, {
    ".shared.json": '{"accepted":true,"installed":false}',
    "wait.js": "require('fs').writeFileSync('pid', String(process.pid)); setTimeout(() => undefined, 60_000)",
    "package.json": JSON.stringify({
      name: "orphan",
      version: "1.0.0",
      dependencies: { dep: "file:./dep" },
      scripts: { preinstall: "node wait.js" },
    }),
    "dep/package.json": '{"name":"dep","version":"1.0.0"}',
  })
  const code = `import { prepareSharedLab } from "./lib/server/labs/app-shared.ts"; await prepareSharedLab(process.argv[1])`
  const blitz = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", code, lab], { stdio: "ignore" })
  /** The number of the program npm is running, once it is. */
  const npmChild = async () => Number(await readFile(join(lab, "pid"), "utf8").catch(() => 0))
  for (let tries = 0; tries < 100 && !(await npmChild()); tries += 1) await new Promise((resolve) => setTimeout(resolve, 100))
  const pid = await npmChild()
  assert.ok(pid)
  blitz.kill("SIGKILL")
  /** Whether it is still there. */
  const alive = () => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }
  for (let tries = 0; tries < 60 && alive(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(alive(), false)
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
