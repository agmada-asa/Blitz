/**
 * Holds the PDF reader's saving: opening one page of a long document with the
 * real PDF.js must fetch a small part of it, and a file that fails, stalls or
 * changes part way must be reported, because PDF.js would otherwise wait for it
 * forever.
 */
import assert from "node:assert/strict"
import { randomFillSync } from "node:crypto"
import { after, before, test } from "node:test"

import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs"

import {
  openPdfSource,
  PDF_DROPPED_MESSAGE,
  RANGE_CHUNK_BYTES,
  RANGES_BEFORE_WHOLE,
} from "../lib/client/pdf-source.ts"

/** A PDF of `pages` incompressible pages under a page tree of the given fanout. */
function syntheticPdf(pages: number, imageSide: number, fanout = 8): Buffer {
  const objects: Buffer[] = []
  /** Reserves an object number. */
  const reserve = () => objects.push(Buffer.alloc(0))
  /** Writes a reserved object's body. */
  const set = (number: number, body: string | Buffer) => {
    objects[number - 1] = Buffer.from(body)
  }
  /** Adds an object and returns its number. */
  const add = (body: string | Buffer) => {
    const number = reserve()
    set(number, body)
    return number
  }
  const catalog = reserve()
  /** A page tree node, or a page once `count` is one and it has no children. */
  type Node = { number: number; count: number; parent?: number; kids?: Node[] }
  const leaves: Node[] = Array.from({ length: pages }, () => ({
    number: reserve(),
    count: 1,
  }))
  let level = leaves
  const tree: Node[] = []
  do {
    const next: Node[] = []
    for (let index = 0; index < level.length; index += fanout) {
      const kids = level.slice(index, index + fanout)
      const node = {
        number: reserve(),
        count: kids.reduce((sum, kid) => sum + kid.count, 0),
        kids,
      }
      for (const kid of kids) kid.parent = node.number
      next.push(node)
    }
    tree.push(...next)
    level = next
  } while (level.length > 1)
  for (const node of tree)
    set(
      node.number,
      `<< /Type /Pages ${node.parent ? `/Parent ${node.parent} 0 R` : ""} /Count ${node.count} /Kids [${node.kids!.map((kid) => `${kid.number} 0 R`).join(" ")}] >>`
    )
  for (const leaf of leaves) {
    const pixels = randomFillSync(Buffer.alloc(imageSide * imageSide))
    const image = add(
      Buffer.concat([
        Buffer.from(
          `<< /Type /XObject /Subtype /Image /Width ${imageSide} /Height ${imageSide} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n`
        ),
        pixels,
        Buffer.from("\nendstream"),
      ])
    )
    const drawing = "q 400 0 0 300 90 400 cm /Im Do Q"
    const content = add(
      `<< /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`
    )
    set(
      leaf.number,
      `<< /Type /Page /Parent ${leaf.parent} 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im ${image} 0 R >> >> /Contents ${content} 0 R >>`
    )
  }
  set(catalog, `<< /Type /Catalog /Pages ${level[0].number} 0 R >>`)

  const parts = [Buffer.from("%PDF-1.7\n")]
  let position = parts[0].length
  const offsets = objects.map((body, index) => {
    const part = Buffer.concat([
      Buffer.from(`${index + 1} 0 obj\n`),
      body,
      Buffer.from("\nendobj\n"),
    ])
    parts.push(part)
    position += part.length
    return position - part.length
  })
  parts.push(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${position}\n%%EOF\n`
    )
  )
  return Buffer.concat(parts)
}

/** What the stand-in server holds, has sent and should do wrong. */
const server = {
  file: Buffer.alloc(0),
  sent: 0,
  requests: 0,
  /** The longest range asked for. */
  longest: 0,
  /** Applies to every request after this many. */
  after: Infinity,
  fault: "none" as "none" | "cut" | "stall" | "replace",
}
const realFetch = globalThis.fetch

before(() => {
  globalThis.fetch = async (_input, init) => {
    server.requests += 1
    const fault = server.requests > server.after ? server.fault : "none"
    if (fault === "cut") throw new TypeError("network error")
    if (fault === "stall")
      return new Promise<Response>((_, reject) => {
        init!.signal!.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError"))
        )
      })
    const headers: Record<string, string> = {
      etag: fault === "replace" ? '"two"' : '"one"',
      "accept-ranges": "bytes",
    }
    const range = /^bytes=(\d+)-(\d+)$/.exec(
      new Headers(init?.headers).get("range") ?? ""
    )
    const start = range ? Number(range[1]) : 0
    const end = range ? Number(range[2]) + 1 : server.file.length
    const body = new Uint8Array(server.file.subarray(start, end))
    // The first, whole request is abandoned once a large file shows its size.
    if (range) server.longest = Math.max(server.longest, body.length)
    if (range) server.sent += body.length
    // As the real server sends it: the size in its own header, no content-length.
    headers["x-file-size"] = String(server.file.length)
    return new Response(body, { status: range ? 206 : 200, headers })
  }
})

after(() => {
  globalThis.fetch = realFetch
})

/** Resets the stand-in server to hold one file, optionally failing later on. */
function serve(
  file: Buffer,
  fault: typeof server.fault = "none",
  after = Infinity
) {
  Object.assign(server, { file, sent: 0, longest: 0, requests: 0, fault, after })
}

/** Starts a download as the reader does. */
function open(onDropped: () => void, stallMs?: number) {
  return openPdfSource(pdfjs, "http://localhost/book.pdf", {
    signal: new AbortController().signal,
    onDropped,
    stallMs,
  })
}

/** Opens one page and reads everything needed to draw it. */
async function openPage(number: number) {
  const { source, drawn } = await open(() => assert.fail("nothing was dropped"))
  const task = pdfjs.getDocument(source)
  const document = await task.promise
  await (await document.getPage(number)).getOperatorList()
  drawn()
  return { task, document }
}

const balanced = syntheticPdf(300, 180)

test("opening page 200 of a large document fetches a small part of it", async () => {
  serve(balanced)
  const { task } = await openPage(200)
  await task.destroy()
  assert.ok(
    server.sent < balanced.length / 4,
    `${server.sent} of ${balanced.length} bytes in ${server.requests} requests`
  )
})

test("a flat page tree soon fetches the rest at once", async () => {
  // All pages under one node, so PDF.js reads every one before showing any.
  const flat = syntheticPdf(300, 300, 300)
  serve(flat)
  const { task } = await openPage(200)
  await task.destroy()
  // The first request, the single ranges, then the rest.
  assert.ok(
    server.requests <= RANGES_BEFORE_WHOLE + 3,
    `${server.requests} requests`
  )
  assert.ok(server.sent < flat.length * 1.05, `${server.sent} bytes`)
})

test("once a page is on screen, later ones are still read by range", async () => {
  serve(balanced)
  const { task, document } = await openPage(1)
  for (let number = 20; number <= 300; number += 20)
    await (await document.getPage(number)).getOperatorList()
  await task.destroy()
  assert.ok(server.requests > RANGES_BEFORE_WHOLE + 3)
  // Not the rest of the file in one go.
  assert.ok(server.longest <= 2 * RANGE_CHUNK_BYTES, `${server.longest} bytes`)
})

test("a small document takes one request, as before", async () => {
  const file = syntheticPdf(8, 300)
  serve(file)
  const { source } = await open(() => assert.fail("nothing was dropped"))
  assert.deepEqual(Buffer.from(source.data as Uint8Array), file)
  assert.equal(server.requests, 1)
})

for (const fault of ["cut", "stall", "replace"] as const) {
  test(`a later range that ${fault === "cut" ? "fails" : fault === "stall" ? "stalls" : "is of a replaced file"} is reported`, async () => {
    serve(balanced, fault, 1)
    let report = () => {}
    const dropped = new Promise<void>((resolve) => (report = resolve))
    const { source } = await open(report, 50)
    const task = pdfjs.getDocument(source)
    task.promise.catch(() => undefined)
    await dropped
    await task.destroy()
  })
}

test("a slow download that keeps arriving is waited for, and one that stops is not", async () => {
  const stand = globalThis.fetch
  /** Sends ten bytes, one every 20 ms, ending or falling silent after `count`. */
  const trickle = (count: number) => async (_input: unknown, init?: RequestInit) =>
    // No size header, as for a file attached to a chat.
    new Response(
      new ReadableStream({
        async start(controller) {
          init!.signal!.addEventListener("abort", () => controller.error(new Error("aborted")))
          for (let sent = 0; sent < count; sent += 1) {
            await new Promise((resolve) => setTimeout(resolve, 20))
            controller.enqueue(new Uint8Array([sent]))
          }
          if (count === 10) controller.close()
        },
      })
    )
  try {
    globalThis.fetch = trickle(10) as typeof fetch
    const { source } = await open(() => assert.fail("nothing was dropped"), 100)
    assert.deepEqual([...(source.data as Uint8Array)], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    globalThis.fetch = trickle(4) as typeof fetch
    await assert.rejects(open(() => {}, 100), { message: PDF_DROPPED_MESSAGE })
  } finally {
    globalThis.fetch = stand
  }
})

test("a reader closed before its first request asks for nothing", async () => {
  serve(balanced)
  await assert.rejects(
    openPdfSource(pdfjs, "http://localhost/book.pdf", {
      signal: AbortSignal.abort(),
      onDropped: () => assert.fail("a closed reader is not told"),
    })
  )
  assert.equal(server.requests, 0)
})

test("a first request that stalls gives up with the same message", async () => {
  serve(balanced, "stall", 0)
  await assert.rejects(open(() => {}, 50), { message: PDF_DROPPED_MESSAGE })
})
