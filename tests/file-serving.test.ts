/**
 * Covers how the source route sends part of a PDF: every shape of range header,
 * the access check before any of it, and that nothing may be stored or changes
 * for other files. The route is the real one, with only the database replaced
 * by a stand-in.
 */
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"

import { storeProjectFile } from "../lib/server/project-files.ts"

/** What the stand-in database returns for the next queries. */
type Stub = { record: Record<string, unknown> | null }

const stub: Stub = ((globalThis as { fileStub?: Stub }).fileStub = {
  record: null,
})
const bytes = Uint8Array.from({ length: 1_000 }, (_, index) => index % 251)
let directory: string
let GET: (request: Request) => Promise<Response>
const previousDataDirectory = process.env.BLITZ_DATA_DIR

/** Imports a route with `@/` resolved from the repository and the database stubbed. */
async function loadRoute(path: string): Promise<typeof GET> {
  type Next = (specifier: string, context: unknown) => { url: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: {
      resolve: (specifier: string, context: unknown, next: Next) => unknown
    }) => { deregister: () => void }
  }
  const root = new URL("../", import.meta.url)
  const database = `data:text/javascript,export const serverConvexClient = () => ({ query: async () => globalThis.fileStub.record })`
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "@/lib/server/convex")
        return { url: database, shortCircuit: true }
      const base = specifier.startsWith("@/")
        ? new URL(specifier.slice(2), root).href
        : specifier
      if (specifier.startsWith("@/") || specifier.startsWith(".")) {
        for (const suffix of ["", ".ts", ".js"]) {
          try {
            return next(base + suffix, context)
          } catch {
            /* Try the next extension. */
          }
        }
      }
      return next(specifier, context)
    },
  })
  try {
    return ((await import(new URL(path, root).href)) as { GET: typeof GET }).GET
  } finally {
    hooks.deregister()
  }
}

/** The record the ownership query would return for a stored file. */
function record(name: string, mimeType = "application/pdf") {
  return { relativeKey: `Sources/${name}`, filename: name, mimeType }
}

/** Stores a file where the route will look for it. */
async function store(name: string, content: Uint8Array) {
  await storeProjectFile("project-files", `Sources/${name}`, content)
}

/** Calls the route with the given request headers, returning the whole response. */
async function request(headers: Record<string, string> = {}) {
  const response = await GET(
    new Request(
      "http://localhost/api/sources/file?projectId=project-files&sourceId=s&inline=1",
      { headers }
    )
  )
  return { response, body: new Uint8Array(await response.arrayBuffer()) }
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "blitz-file-serving-"))
  process.env.BLITZ_DATA_DIR = directory
  await store("book.pdf", bytes)
  await store("empty.pdf", new Uint8Array())
  await store("notes.txt", bytes)
  GET = await loadRoute("app/api/sources/file/route.ts")
})

after(async () => {
  if (previousDataDirectory === undefined) delete process.env.BLITZ_DATA_DIR
  else process.env.BLITZ_DATA_DIR = previousDataDirectory
  await rm(directory, { recursive: true, force: true })
})

test("every shape of range header gets the right bytes", async () => {
  stub.record = record("book.pdf")
  /** The header, the status and the first and last byte sent. */
  const cases: [string | null, number, number?, number?][] = [
    [null, 200, 0, 999],
    ["bytes=0-99", 206, 0, 99],
    ["bytes=999-999", 206, 999, 999],
    ["bytes=900-", 206, 900, 999],
    ["bytes=900-5000", 206, 900, 999],
    ["bytes=-100", 206, 900, 999],
    ["bytes=-5000", 206, 0, 999],
    ["bytes=1000-", 416],
    ["bytes=5000-6000", 416],
    ["bytes=-0", 416],
    ["bytes=0-1,4-5", 200, 0, 999],
    ["bytes=5-2", 200, 0, 999],
    ["bytes=-", 200, 0, 999],
    ["bytes=a-b", 200, 0, 999],
    ["bytes 0-1", 200, 0, 999],
    ["items=0-1", 200, 0, 999],
    ["", 200, 0, 999],
  ]
  for (const [header, status, first, last] of cases) {
    const { response, body } = await request(
      header === null ? {} : { range: header }
    )
    const label = String(header)
    assert.equal(response.status, status, label)
    assert.match(response.headers.get("cache-control")!, /^no-store/, label)
    if (status === 416) {
      assert.equal(response.headers.get("content-range"), "bytes */1000", label)
      assert.equal(body.byteLength, 0, label)
      continue
    }
    assert.deepEqual(body, bytes.slice(first!, last! + 1), label)
    assert.equal(
      response.headers.get("content-length"),
      String(body.byteLength),
      label
    )
    assert.equal(
      response.headers.get("content-range"),
      status === 206 ? `bytes ${first}-${last}/1000` : null,
      label
    )
    assert.equal(response.headers.get("accept-ranges"), "bytes", label)
    assert.equal(response.headers.get("x-file-size"), "1000", label)
    assert.equal(response.headers.get("content-type"), "application/pdf")
    assert.match(response.headers.get("content-disposition")!, /^inline;/)
    assert.equal(response.headers.get("content-security-policy"), "sandbox")
    assert.equal(response.headers.get("x-content-type-options"), "nosniff")
  }
})

test("an empty file is sent whole and has no range", async () => {
  stub.record = record("empty.pdf")
  const whole = await request()
  assert.equal(whole.response.status, 200)
  assert.equal(whole.response.headers.get("content-length"), "0")
  assert.equal(whole.body.byteLength, 0)
  for (const range of ["bytes=0-", "bytes=-10"])
    assert.equal((await request({ range })).response.status, 416, range)
})

test("a file replaced between two ranges is named differently", async () => {
  stub.record = record("book.pdf")
  const first = await request({ range: "bytes=0-9" })
  const etag = first.response.headers.get("etag")!
  const same = await request({ range: "bytes=10-19", "if-range": etag })
  assert.equal(same.response.status, 206)
  assert.equal(same.response.headers.get("etag"), etag)

  const longer = new Uint8Array(1_200).fill(7)
  await store("book.pdf", longer)
  const next = await request({ range: "bytes=10-19" })
  assert.notEqual(next.response.headers.get("etag"), etag)
  // A resumed download gets the whole new file, never a splice of the two.
  const resumed = await request({ range: "bytes=10-19", "if-range": etag })
  assert.equal(resumed.response.status, 200)
  assert.deepEqual(resumed.body, longer)
  await store("book.pdf", bytes)
})

test("a file the caller may not read is not sliced", async () => {
  // Deleted, or another project's: the ownership query finds nothing.
  stub.record = null
  const { response } = await request({ range: "bytes=0-9" })
  assert.equal(response.status, 404)
  assert.equal(response.headers.get("etag"), null)
})

test("files that are not PDFs are served whole, as before", async () => {
  stub.record = record("notes.txt", "text/plain")
  const { response, body } = await request({ range: "bytes=0-9" })
  assert.equal(response.status, 200)
  assert.deepEqual(body, bytes)
  assert.equal(response.headers.get("cache-control"), "no-store")
  for (const name of ["accept-ranges", "etag", "content-range", "x-file-size"])
    assert.equal(response.headers.get(name), null, name)
})
