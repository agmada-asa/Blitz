/**
 * Checks that the MCP `add_material` tool never reports a file as ready to
 * teach while another upload is still reading it, against a fake app: a
 * stubbed upload route and a Convex client that answers status reads.
 */

import assert from "node:assert/strict"
import test from "node:test"
import { getFunctionName } from "convex/server"
import { addMaterial, PENDING_WAIT } from "../mcp/blitz.mjs"

/** One module with one unit that already has a lesson. */
const PATH = { units: [{ id: "u1", title: "Week 1", sources: [] }], unsortedSources: [], referenceSources: [] }

/**
 * Builds a fake app whose upload route answers 202 pending, and whose
 * status reads return each of `readiness` in turn, repeating the last.
 *
 * @returns The fake, and the app routes it was sent to.
 */
function fakeBlitz(t: test.TestContext, readiness: string[]) {
  const routes: string[] = []
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const path = new URL(url).pathname
    routes.push(path)
    if (path === "/api/projects") return Response.json([{ id: "p1", title: "Databases", createdAt: 1 }])
    if (path === "/api/sources/upload")
      return Response.json(
        { status: "pending", pending: true, sourceId: "s1", duplicate: true, unitId: "u1" },
        { status: 202 }
      )
    return Response.json({ status: "started" })
  })
  let reads = 0
  const blitz = {
    app: "http://blitz.test",
    links: "http://blitz.test",
    convex: {
      query: async (ref: unknown) => {
        const name = getFunctionName(ref as never)
        if (name === "units:listForProject") return PATH
        assert.equal(name, "preparation:sourceStates")
        const state = readiness[Math.min(reads++, readiness.length - 1)]
        return [{ sourceId: "s1", reference: false, readiness: state }]
      },
      mutation: async () => undefined,
    },
  }
  return { blitz, routes }
}

/** Shortens the tool's wait for this test only. */
function shortWait(t: test.TestContext, totalMs: number) {
  const saved = { ...PENDING_WAIT }
  Object.assign(PENDING_WAIT, { totalMs, pollMs: 1 })
  t.after(() => Object.assign(PENDING_WAIT, saved))
}

test("a file another upload is reading is reported once it is ready", async (t) => {
  shortWait(t, 500)
  const { blitz, routes } = fakeBlitz(t, ["pending", "ready"])

  const text = await addMaterial(blitz, { module: "Databases", unit: "Week 1", notes: "# Joins\nInner joins" })

  assert.match(text, /1 of 1 added .* Teach it:/)
  assert.match(text, /- Joins\.md: already in this unit/)
  assert.ok(!routes.includes("/api/teach/update"))
})

test("a file still being read isn't offered to Teach or a lesson update", async (t) => {
  shortWait(t, 5)
  const { blitz, routes } = fakeBlitz(t, ["pending"])

  const text = await addMaterial(blitz, {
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

test("a file whose reading failed is not counted as added", async (t) => {
  shortWait(t, 500)
  const { blitz } = fakeBlitz(t, ["failed"])

  const text = await addMaterial(blitz, { module: "Databases", unit: "Week 1", notes: "# Joins\nInner joins" })

  assert.match(text, /0 of 1 added/)
  assert.match(text, /- Joins\.md: it couldn't be read/)
})
