/**
 * Covers how stored files are served: byte ranges, revalidation and the access
 * checks both file routes make before either. The routes are the real ones,
 * with only the database replaced by a stand-in.
 */
import assert from "node:assert/strict"
import { mkdtemp, rm, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"

import { parseByteRange } from "../lib/server/file-response.ts"
import {
  resolveProjectFile,
  storeProjectFile,
} from "../lib/server/project-files.ts"

type Route = (request: Request) => Promise<Response>
/** What the stand-in database returns for the next queries. */
type Stub = { record: Record<string, unknown> | null }

const stub: Stub = ((globalThis as { fileStub?: Stub }).fileStub = {
  record: null,
})
const bytes = Uint8Array.from({ length: 1_000 }, (_, index) => index % 251)
let directory: string
let routes: { name: string; get: Route; url: string }[]
const previousDataDirectory = process.env.BLITZ_DATA_DIR

/** Imports a route with `@/` resolved from the repository and the database stubbed. */
async function loadRoute(path: string): Promise<Route> {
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
    return ((await import(new URL(path, root).href)) as { GET: Route }).GET
  } finally {
    hooks.deregister()
  }
}

/** Calls a route with the given request headers, returning the whole response. */
async function request(
  route: { get: Route; url: string },
  headers: Record<string, string> = {}
): Promise<{ response: Response; body: Uint8Array }> {
  const response = await route.get(new Request(route.url, { headers }))
  return { response, body: new Uint8Array(await response.arrayBuffer()) }
}

/** The record each route's ownership query would return for the stored file. */
const RECORD = {
  projectId: "project-files",
  relativeKey: "Sources/book.pdf",
  filename: "book.pdf",
  mimeType: "application/pdf",
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "blitz-file-serving-"))
  process.env.BLITZ_DATA_DIR = directory
  await storeProjectFile(RECORD.projectId, RECORD.relativeKey, bytes)
  routes = [
    {
      name: "source",
      get: await loadRoute("app/api/sources/file/route.ts"),
      url: "http://localhost/api/sources/file?projectId=project-files&sourceId=s&inline=1",
    },
    {
      name: "chat",
      get: await loadRoute("app/api/chat/files/route.ts"),
      url: "http://localhost/api/chat/files?projectId=project-files&documentId=d",
    },
  ]
})

after(async () => {
  if (previousDataDirectory === undefined) delete process.env.BLITZ_DATA_DIR
  else process.env.BLITZ_DATA_DIR = previousDataDirectory
  await rm(directory, { recursive: true, force: true })
})

test("parses one byte range and ignores what it cannot honour", () => {
  assert.deepEqual(parseByteRange("bytes=0-99", 1000), { start: 0, end: 99 })
  assert.deepEqual(parseByteRange("bytes=900-", 1000), { start: 900, end: 999 })
  assert.deepEqual(parseByteRange("bytes=900-5000", 1000), {
    start: 900,
    end: 999,
  })
  assert.deepEqual(parseByteRange("bytes=-100", 1000), { start: 900, end: 999 })
  assert.deepEqual(parseByteRange("bytes=-5000", 1000), { start: 0, end: 999 })
  for (const value of ["bytes=1000-", "bytes=-0"])
    assert.equal(parseByteRange(value, 1000), "unsatisfiable", value)
  assert.equal(parseByteRange("bytes=0-", 0), "unsatisfiable")
  for (const value of [
    null,
    "bytes=-",
    "bytes=5-2",
    "bytes=0-1,4-5",
    "items=0-1",
    "bytes=a-b",
  ])
    assert.equal(parseByteRange(value, 1000), null, String(value))
})

test("both routes serve whole files and single ranges with their safety headers", async () => {
  stub.record = RECORD
  for (const route of routes) {
    const whole = await request(route)
    assert.equal(whole.response.status, 200, route.name)
    assert.deepEqual(whole.body, bytes)
    const part = await request(route, { range: "bytes=100-199" })
    assert.equal(part.response.status, 206, route.name)
    assert.equal(part.response.headers.get("content-range"), "bytes 100-199/1000")
    assert.equal(part.response.headers.get("content-length"), "100")
    assert.deepEqual(part.body, bytes.slice(100, 200))
    const tail = await request(route, { range: "bytes=-10" })
    assert.deepEqual(tail.body, bytes.slice(-10))
    for (const { response } of [whole, part]) {
      assert.equal(response.headers.get("accept-ranges"), "bytes")
      assert.equal(response.headers.get("content-type"), "application/pdf")
      assert.match(response.headers.get("content-disposition")!, /^inline;/)
      assert.equal(response.headers.get("content-security-policy"), "sandbox")
      assert.equal(response.headers.get("x-content-type-options"), "nosniff")
      assert.match(response.headers.get("cache-control")!, /^private, no-cache/)
      assert.ok(response.headers.get("etag"))
    }
    const outside = await request(route, { range: "bytes=1000-" })
    assert.equal(outside.response.status, 416, route.name)
    assert.equal(outside.response.headers.get("content-range"), "bytes */1000")
  }
})

test("an unchanged file revalidates as 304 and a rewritten one is sent again", async () => {
  stub.record = RECORD
  for (const route of routes) {
    const etag = (await request(route)).response.headers.get("etag")!
    for (const value of [etag, `W/${etag}`, `"other", ${etag}`, "*"]) {
      const again = await request(route, { "if-none-match": value })
      assert.equal(again.response.status, 304, `${route.name} ${value}`)
      assert.equal(again.body.byteLength, 0)
    }
    const current = await request(route, {
      range: "bytes=0-9",
      "if-range": etag,
    })
    assert.equal(current.response.status, 206)
    const stale = await request(route, {
      range: "bytes=0-9",
      "if-range": '"old"',
    })
    assert.equal(stale.response.status, 200)
    assert.equal(stale.body.byteLength, bytes.byteLength)

    const path = await resolveProjectFile(RECORD.projectId, RECORD.relativeKey)
    const later = new Date(Date.now() + 5_000 * (routes.indexOf(route) + 1))
    await utimes(path, later, later)
    const replaced = await request(route, { "if-none-match": etag })
    assert.equal(replaced.response.status, 200, route.name)
  }
})

test("a file the caller may not read is never confirmed or sliced", async () => {
  stub.record = RECORD
  const etags = await Promise.all(
    routes.map(async (route) => (await request(route)).response.headers.get("etag")!)
  )
  // Deleted, or another project's: the ownership query finds nothing.
  stub.record = null
  for (const [index, route] of routes.entries()) {
    for (const headers of [
      { "if-none-match": etags[index] },
      { range: "bytes=0-9", "if-range": etags[index] },
    ] as Record<string, string>[]) {
      const { response } = await request(route, headers)
      assert.equal(response.status, 404, route.name)
      assert.equal(response.headers.get("etag"), null)
    }
  }
})
