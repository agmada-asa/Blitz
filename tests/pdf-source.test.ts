/**
 * Holds the PDF reader's saving: opening one page of a long document with the
 * real PDF.js must fetch a small part of it, and a failed range must be
 * reported, because PDF.js would otherwise wait for it forever.
 */
import assert from "node:assert/strict"
import { randomFillSync } from "node:crypto"
import { after, before, test } from "node:test"

import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs"

import { openPdfSource } from "../lib/client/pdf-source.ts"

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

/** What the stand-in server holds and has sent. */
const server = { file: Buffer.alloc(0), sent: 0, requests: 0, cut: false }
const realFetch = globalThis.fetch

before(() => {
  globalThis.fetch = async (_input, init) => {
    server.requests += 1
    const range = /^bytes=(\d+)-(\d+)$/.exec(
      new Headers(init?.headers).get("range") ?? ""
    )
    assert.ok(range, "every request asks for a range")
    if (server.cut && server.requests > 1) throw new TypeError("network error")
    const start = Number(range[1])
    const end = Math.min(Number(range[2]), server.file.length - 1)
    const body = server.file.subarray(start, end + 1)
    server.sent += body.length
    return new Response(new Uint8Array(body), {
      status: 206,
      headers: {
        etag: '"one"',
        "content-range": `bytes ${start}-${end}/${server.file.length}`,
      },
    })
  }
})

after(() => {
  globalThis.fetch = realFetch
})

/** Resets the stand-in server to hold one file. */
function serve(file: Buffer, cut = false) {
  Object.assign(server, { file, sent: 0, requests: 0, cut })
}

/** Opens one page as the reader does and reads everything needed to draw it. */
async function openPage(number: number, onDropped: () => void) {
  const task = pdfjs.getDocument(
    await openPdfSource(pdfjs, "http://localhost/book.pdf", {
      signal: new AbortController().signal,
      onDropped,
    })
  )
  const document = await task.promise
  await (await document.getPage(number)).getOperatorList()
  return task
}

test("opening page 200 of a large document fetches a small part of it", async () => {
  const file = syntheticPdf(300, 180)
  serve(file)
  const task = await openPage(200, () => assert.fail("nothing was dropped"))
  await task.destroy()
  assert.ok(
    server.sent < file.length / 4,
    `${server.sent} of ${file.length} bytes in ${server.requests} requests`
  )
})

test("a flat page tree does not cost a round trip for every range", async () => {
  // All pages under one node: PDF.js reads each of them, so blocks must take over.
  const file = syntheticPdf(300, 300, 300)
  serve(file)
  const task = await openPage(200, () => assert.fail("nothing was dropped"))
  await task.destroy()
  assert.ok(server.requests < 50, `${server.requests} requests`)
})

test("a small document arrives whole", async () => {
  const file = syntheticPdf(8, 300)
  serve(file)
  const source = await openPdfSource(pdfjs, "http://localhost/small.pdf", {
    signal: new AbortController().signal,
    onDropped: () => assert.fail("nothing was dropped"),
  })
  assert.deepEqual(Buffer.from(source.data as Uint8Array), file)
  assert.equal(server.requests, 2)
})

test("a range that fails is reported instead of leaving the page waiting", async () => {
  serve(syntheticPdf(300, 180), true)
  const controller = new AbortController()
  let task: ReturnType<typeof pdfjs.getDocument> | undefined
  const dropped = new Promise<string>((resolve) => {
    void openPdfSource(pdfjs, "http://localhost/book.pdf", {
      signal: controller.signal,
      onDropped: () => resolve("dropped"),
    }).then((source) => {
      task = pdfjs.getDocument(source)
      task.promise.catch(() => undefined)
    })
  })
  assert.equal(await dropped, "dropped")
  controller.abort()
  await task?.destroy()
})
