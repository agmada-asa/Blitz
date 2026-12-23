/** Checks that `.blitz` archives survive a round trip and that unsafe or damaged ones are refused. */
import assert from "node:assert/strict"
import { chmod, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"

import { zipSync, strToU8, type Zippable } from "fflate"

import {
  isSafeEntryName,
  ShareArchive,
  ShareArchiveError,
  ShareArchiveWriter,
  startsAsArchive,
} from "../lib/server/share/archive.ts"

let folder = ""
before(async () => {
  folder = await mkdtemp(join(tmpdir(), "blitz-share-"))
})
after(() => rm(folder, { recursive: true, force: true }))

/** Writes a zip made by another program and opens it. */
async function openZip(name: string, files: Zippable, change?: (bytes: Buffer) => void): Promise<ShareArchive> {
  const bytes = Buffer.from(zipSync(files))
  change?.(bytes)
  const path = join(folder, name)
  await writeFile(path, bytes)
  return ShareArchive.open(path)
}

test("text, files and their permissions come back as they went in", async () => {
  const program = join(folder, "run.sh")
  const large = join(folder, "large.txt")
  await writeFile(program, "echo hello\n")
  await chmod(program, 0o755)
  await writeFile(large, "queue ".repeat(200_000))
  await writeFile(join(folder, "empty.txt"), "")
  const path = join(folder, "round-trip.blitz")
  const writer = await ShareArchiveWriter.create(path)
  await writer.addText("manifest.json", '{"title":"Réseaux"}')
  await writer.addFile("labs/l1/run.sh", program)
  await writer.addFile("labs/l1/large.txt", large)
  await writer.addFile("labs/l1/empty.txt", join(folder, "empty.txt"))
  await writer.finish()
  assert.equal((await stat(path)).size, writer.size)

  const archive = await ShareArchive.open(path)
  assert.equal(await archive.text("manifest.json", 1_000), '{"title":"Réseaux"}')
  assert.equal(await archive.text("missing.json", 1_000), null)
  await assert.rejects(archive.text("labs/l1/large.txt", 1_000), ShareArchiveError)
  const lab = archive.list("labs/l1/")
  assert.deepEqual(lab.map((entry) => entry.name).sort(), ["labs/l1/empty.txt", "labs/l1/large.txt", "labs/l1/run.sh"])
  for (const entry of lab) await archive.extract(entry, join(folder, "out", entry.name))
  await archive.close()
  assert.equal(await readFile(join(folder, "out/labs/l1/large.txt"), "utf8"), "queue ".repeat(200_000))
  assert.ok((await stat(join(folder, "out/labs/l1/run.sh"))).mode & 0o100)
  assert.ok(!((await stat(join(folder, "out/labs/l1/large.txt"))).mode & 0o100))
})

test("a link is never followed into a file", async () => {
  await writeFile(join(folder, "secret.txt"), "secret")
  await symlink(join(folder, "secret.txt"), join(folder, "link.txt"))
  const writer = await ShareArchiveWriter.create(join(folder, "link.blitz"))
  await assert.rejects(writer.addFile("labs/l1/link.txt", join(folder, "link.txt")))
  await writer.abandon()
})

test("names that could leave the folder are refused", async () => {
  for (const name of ["../a", "/a", "a/../b", "a//b", "a\\b", "C:/a", "a/./b", "a/", "", "a\u0000b", "x".repeat(2_000)])
    assert.equal(isSafeEntryName(name), false, name)
  assert.equal(isSafeEntryName("labs/l1/src/Réseau (1).ts"), true)
  await assert.rejects(openZip("climb.blitz", { "../../evil.txt": strToU8("x") }), ShareArchiveError)
})

test("links, two entries with one name and altered bytes are refused", async () => {
  await assert.rejects(
    openZip("symlink.blitz", { evil: [strToU8("/etc/passwd"), { os: 3, attrs: (0o120777 << 16) >>> 0 }] }),
    ShareArchiveError
  )
  await assert.rejects(openZip("case.blitz", { "lab/A.txt": strToU8("a"), "lab/a.txt": strToU8("b") }), ShareArchiveError)
  const altered = await openZip("altered.blitz", { "a.txt": [strToU8("hello there"), { level: 0 }] }, (bytes) => {
    bytes[bytes.indexOf("hello")] = 0x48
  })
  await assert.rejects(altered.text("a.txt", 100), ShareArchiveError)
  await altered.close()
})

test("an entry can't unpack to more than it says", async () => {
  const bomb = await openZip("bomb.blitz", { "a.txt": strToU8("a".repeat(100_000)) }, (bytes) => {
    // The size in the directory, which is what limits are checked against.
    const directory = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    bytes.writeUInt32LE(10, directory + 24)
  })
  await assert.rejects(bomb.text("a.txt", 100), ShareArchiveError)
  await bomb.close()
})

test("something that isn't a zip, or was cut short, is refused", async () => {
  const path = join(folder, "not.blitz")
  await writeFile(path, "hello")
  await assert.rejects(ShareArchive.open(path), ShareArchiveError)
  assert.equal(await startsAsArchive(path), false)
  /** Leaves the start of a zip with one entry. */
  const cut = (name: string) =>
    writeFile(path, Buffer.from(zipSync({ [name]: strToU8("a".repeat(500)) })).subarray(0, 60))
  await cut("units/u1.json")
  await assert.rejects(ShareArchive.open(path), ShareArchiveError)
  assert.equal(await startsAsArchive(path), true)
  await cut("word/document.xml")
  assert.equal(await startsAsArchive(path), false)
})

test("reading many entries leaves nothing attached to the file", async () => {
  const warnings: Error[] = []
  const note = (warning: Error) => warnings.push(warning)
  process.on("warning", note)
  const folder = await mkdtemp(join(tmpdir(), "blitz-share-many-"))
  try {
    const path = join(folder, "many.blitz")
    const writer = await ShareArchiveWriter.create(path)
    for (let index = 0; index < 40; index += 1) await writer.addText(`text/s${index}.txt`, index ? `Text ${index}` : "")
    await writer.finish()
    const archive = await ShareArchive.open(path)
    for (let index = 0; index < 40; index += 1)
      assert.equal(await archive.text(`text/s${index}.txt`, 100), index ? `Text ${index}` : "")
    await archive.close()
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(warnings, [])
  } finally {
    process.off("warning", note)
    await rm(folder, { recursive: true, force: true })
  }
})
