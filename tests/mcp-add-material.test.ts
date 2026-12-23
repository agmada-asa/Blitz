/**
 * Checks that the MCP `add_material` tool never reports a file as ready to
 * teach while another upload is still reading it, against a fake app: a
 * stubbed upload route and a Convex client that answers status reads.
 */

import assert from "node:assert/strict"
import test from "node:test"
import { getFunctionName } from "convex/server"
import { addMaterial, MAX_STATUS_SOURCES, PENDING_WAIT } from "../mcp/blitz.mjs"
import { MAX_STATUS_SOURCES as SERVER_MAX_STATUS_SOURCES } from "../lib/source-upload.ts"

/** One module with one unit that already has a lesson. */
const PATH = { units: [{ id: "u1", title: "Week 1", sources: [] }], unsortedSources: [], referenceSources: [] }

/**
 * Builds a fake app whose upload route answers 202 pending, and whose
 * status reads return each of `readiness` in turn, repeating the last.
 *
 * @returns The fake, and the app routes it was sent to.
 */
function fakeClient(t: test.TestContext, readiness: string[]) {
  const routes: string[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init?: { headers?: Record<string, string> }) => {
    const path = new URL(url).pathname
    routes.push(path)
    if (path === "/api/projects") return Response.json([{ id: "p1", title: "Databases", createdAt: 1 }])
    // The duplicate is placed in whichever unit the upload named.
    if (path === "/api/sources/upload")
      return Response.json(
        { status: "pending", pending: true, sourceId: "s1", duplicate: true, unitId: init?.headers?.["x-blitz-unit-id"] },
        { status: 202 }
      )
    return Response.json({ status: "started" })
  })
  let reads = 0
  const client = {
    app: "http://app.test",
    links: "http://app.test",
    convex: {
      query: async (ref: unknown) => {
        const name = getFunctionName(ref as never)
        if (name === "units:listForProject") return PATH
        assert.equal(name, "preparation:sourceStates")
        const state = readiness[Math.min(reads++, readiness.length - 1)]
        return [{ sourceId: "s1", reference: false, readiness: state }]
      },
      mutation: async (ref: unknown): Promise<string | boolean | undefined> =>
        assert.fail(`Unexpected mutation ${getFunctionName(ref as never)}`),
    },
  }
  return { client, routes }
}

/** Shortens the tool's wait for this test only. */
function shortWait(t: test.TestContext, totalMs: number) {
  const saved = { ...PENDING_WAIT }
  Object.assign(PENDING_WAIT, { totalMs, pollMs: 1 })
  t.after(() => Object.assign(PENDING_WAIT, saved))
}

test("a file another upload is reading is reported once it is ready", async (t) => {
  shortWait(t, 500)
  const { client, routes } = fakeClient(t, ["pending", "ready"])

  const text = await addMaterial(client, { module: "Databases", unit: "Week 1", notes: "# Joins\nInner joins" })

  assert.match(text, /1 of 1 added .* Teach it:/)
  assert.match(text, /- Joins\.md: already in this unit/)
  assert.ok(!routes.includes("/api/teach/update"))
})

test("a file still being read isn't offered to Teach or a lesson update", async (t) => {
  shortWait(t, 5)
  const { client, routes } = fakeClient(t, ["pending"])

  const text = await addMaterial(client, {
    module: "Databases",
    unit: "Week 1",
    notes: "# Joins\nInner joins",
    update_lesson: true,
  })

  assert.match(text, /Teach can use it once every file is read/)
  assert.match(text, /- Joins\.md: still being read/)
  assert.match(text, /lesson wasn't updated/)
  assert.ok(!routes.includes("/api/teach/update"))
})

test("a pending file moved to another unit isn't reported as in this one", async (t) => {
  shortWait(t, 500)
  const { client } = fakeClient(t, ["ready"])
  const listUnits = client.convex.query
  client.convex.query = async (ref: unknown, args?: unknown) => {
    if (getFunctionName(ref as never) !== "preparation:sourceStates") return listUnits(ref)
    assert.equal((args as { unitId?: string }).unitId, "u1")
    return [{ sourceId: "s1", reference: false, readiness: "ready", inUnit: false }]
  }

  const text = await addMaterial(client, { module: "Databases", unit: "Week 1", notes: "# Joins\nInner joins" })

  assert.match(text, /0 of 1 added/)
  assert.match(text, /- Joins\.md: it was moved out of this unit/)
})

test("a stalled status read doesn't hold the tool past its wait", async (t) => {
  shortWait(t, 20)
  const { client } = fakeClient(t, ["pending"])
  const listUnits = client.convex.query
  client.convex.query = async (ref: unknown) =>
    getFunctionName(ref as never) === "preparation:sourceStates"
      ? new Promise(() => {})
      : listUnits(ref)

  const text = await addMaterial(client, { module: "Databases", unit: "Week 1", notes: "# Joins\nInner joins" })

  assert.match(text, /- Joins\.md: still being read/)
})

test("a file whose reading failed is not counted as added", async (t) => {
  shortWait(t, 500)
  const { client } = fakeClient(t, ["failed"])

  const text = await addMaterial(client, { module: "Databases", unit: "Week 1", notes: "# Joins\nInner joins" })

  assert.match(text, /0 of 1 added/)
  assert.match(text, /- Joins\.md: it couldn't be read/)
})

test("a pending file that turns out to be a reference book leaves no empty new unit", async (t) => {
  shortWait(t, 500)
  for (const removed of [true, false]) {
    const { client } = fakeClient(t, ["ready"])
    const listUnits = client.convex.query
    client.convex.query = async (ref: unknown) =>
      getFunctionName(ref as never) === "preparation:sourceStates"
        ? [{ sourceId: "s1", reference: true, readiness: "ready", inUnit: false }]
        : listUnits(ref)
    const mutations: string[] = []
    client.convex.mutation = async (ref: unknown) => {
      const name = getFunctionName(ref as never)
      mutations.push(name)
      return name === "units:create" ? "u9" : name === "units:removeIfEmpty" ? removed : undefined
    }

    const text = await addMaterial(client, { module: "Databases", unit: "Week 9", notes: "# Book\nWhole book" })

    // Only the guarded removal is used, never the plain one.
    assert.deepEqual(mutations, ["units:create", "units:removeIfEmpty"])
    assert.doesNotMatch(text, /Teach it/)
    assert.match(text, /- Book\.md: saved as a reference book/)
    if (removed) assert.match(text, /^Nothing Databases can teach as a unit was added, so no unit was created\./)
    else {
      // The server kept the unit, so the reply mustn't say it wasn't created.
      assert.match(text, /^0 of 1 added to Databases › Week 9 \(new unit\)\. Nothing in it can be taught yet\./)
      assert.doesNotMatch(text, /no unit was created/)
    }
  }
})

test("more pending files than one status read covers all get their status", async (t) => {
  shortWait(t, 500)
  const links = Array.from({ length: 51 }, (_, index) => `https://notes.test/week-${index}.md`)
  let uploads = 0
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const path = new URL(url).pathname
    if (path === "/api/projects") return Response.json([{ id: "p1", title: "Databases", createdAt: 1 }])
    if (path === "/api/sources/fetch")
      return new Response("# Notes", { headers: { "content-type": "text/markdown" } })
    if (path === "/api/sources/upload") {
      const sourceId = `s${uploads++}`
      return Response.json({ status: "pending", pending: true, sourceId, duplicate: true, unitId: "u1" }, { status: 202 })
    }
    throw new Error(`unexpected route ${path}`)
  })
  const reads: string[][] = []
  const client = {
    app: "http://app.test",
    links: "http://app.test",
    convex: {
      query: async (ref: unknown, args?: { sourceIds: string[] }) => {
        if (getFunctionName(ref as never) === "units:listForProject") return PATH
        reads.push(args!.sourceIds)
        return args!.sourceIds.map((sourceId) => ({ sourceId, reference: false, readiness: "ready", inUnit: true }))
      },
      mutation: async () => undefined,
    },
  }

  const text = await addMaterial(client, { module: "Databases", unit: "Week 1", links })

  assert.equal(uploads, 51)
  assert.ok(reads.every((ids) => ids.length <= MAX_STATUS_SOURCES))
  assert.equal(new Set(reads.flat()).size, 51)
  assert.match(text, /^51 of 51 added .* Teach it:/)
  assert.equal(text.match(/already in this unit/g)?.length, 51)
})

test("a title that two units share adds nothing until one is named by id", async (t) => {
  shortWait(t, 500)
  const { client, routes } = fakeClient(t, ["ready"])
  const read = client.convex.query
  client.convex.query = async (ref: unknown) =>
    getFunctionName(ref as never) === "units:listForProject"
      ? { ...PATH, units: [...PATH.units, { id: "u2", title: "week 1", sources: [] }] }
      : read(ref)
  const input = { module: "Databases", notes: "# Joins\nInner joins" }

  await assert.rejects(addMaterial(client, { ...input, unit: "Week 1" }), /id u1.*id u2/)
  assert.ok(!routes.includes("/api/sources/upload"))

  await addMaterial(client, { ...input, unit: "u2" })
  assert.ok(routes.includes("/api/sources/upload"))
})

test("the MCP status read size matches the server's limit", () => {
  assert.equal(MAX_STATUS_SOURCES, SERVER_MAX_STATUS_SOURCES)
})
