/** Verifies how the Mac app passes `.blitz` files to and from Blitz, against a stand-in for its routes. */

import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import test from "node:test"
import { isSharedFile, saveMadeFile, sharedFilePage } from "../electron/shared-files.mjs"

const TOKEN = "0123456789abcdef0123456789abcdef"

/** Serves the two routes, answering by what is in the file it gets. */
async function withBlitz(work: (origin: string, folder: string) => Promise<void>) {
  const server = createServer(async (request, response) => {
    if (request.url === `/api/share/export/${TOKEN}`) {
      response.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent("Réseaux 1.blitz")}`)
      return response.end("made")
    }
    if (request.url !== "/api/share/import") return response.writeHead(404).end()
    let body = ""
    for await (const chunk of request) body += String(chunk)
    const answers: Record<string, [number, object]> = {
      good: [200, { token: TOKEN }],
      new: [422, { problem: "newer" }],
    }
    const [status, answer] = answers[body] ?? [500, { error: "Blitz couldn't read this file. Try again." }]
    response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(answer))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const folder = await mkdtemp(join(tmpdir(), "blitz-shared-"))
  try {
    await work(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, folder)
  } finally {
    server.close()
    await rm(folder, { recursive: true, force: true })
  }
}

test("files are told apart from links", () => {
  assert.equal(isSharedFile("/Users/someone/Downloads/Networks.blitz"), true)
  assert.equal(isSharedFile("/Users/someone/Downloads/NETWORKS.BLITZ"), true)
  assert.equal(isSharedFile("/Users/someone/Downloads/notes.pdf"), false)
  assert.equal(isSharedFile("blitz://projects/abc.blitz"), false)
})

test("a file opens the page that asks where to add it, or says why it can't be", () =>
  withBlitz(async (origin, folder) => {
    const path = join(folder, "Networks & more.blitz")
    await writeFile(path, "good")
    assert.equal(await sharedFilePage(path, origin), `${origin}/?import=${TOKEN}`)
    await writeFile(path, "new")
    const page = new URL(await sharedFilePage(path, origin))
    assert.equal(page.searchParams.get("import"), "newer")
    assert.equal(page.searchParams.get("file"), "Networks & more.blitz")
    await writeFile(path, "broken")
    await assert.rejects(sharedFilePage(path, origin), /couldn't read/)
    await assert.rejects(sharedFilePage(join(folder, "missing.blitz"), origin))
  }))

test("a made file is saved under its own name for the share menu", () =>
  withBlitz(async (origin, folder) => {
    const path = await saveMadeFile(TOKEN, origin, folder)
    assert.equal(basename(path), "Réseaux 1.blitz")
    assert.equal(await readFile(path, "utf8"), "made")
    await assert.rejects(saveMadeFile("../../etc/passwd", origin, folder), /Unknown file/)
    await assert.rejects(saveMadeFile("f".repeat(32), origin, folder), /isn't here any more/)
  }))
