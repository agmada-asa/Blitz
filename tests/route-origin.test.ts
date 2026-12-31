/**
 * Every route that changes something turns away other websites. A browser sends
 * a page's request to Blitz even when the page is someone else's, so a route
 * without the check could be used to delete files or record answers.
 */
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import { refuseOtherSite } from "../lib/server/request-origin.ts"

const root = fileURLToPath(new URL("..", import.meta.url))

/** The checks a route can make: its own, or through a helper that makes it. */
const CHECKS = /\b(?:refuseOtherSite|isTrustedBlitzOrigin|refuseOutsider|readLabRequest)\(request\)|request\.headers\.get\("origin"\)/

/** Splits a route file into the handlers that can change something. */
function writeHandlers(source: string): { method: string; code: string }[] {
  return source
    .split(/^(?=export (?:async )?(?:function|const) [A-Z]+\b)/m)
    .flatMap((code) => {
      const method = /^export (?:async )?(?:function|const) (POST|PUT|PATCH|DELETE)\b/.exec(code)?.[1]
      return method ? [{ method, code }] : []
    })
}

test("every route that changes something checks where the request came from", () => {
  const routes = readdirSync(`${root}/app/api`, { recursive: true, encoding: "utf8" }).filter((path) =>
    path.endsWith("route.ts")
  )
  const handlers = routes.flatMap((route) =>
    writeHandlers(readFileSync(`${root}/app/api/${route}`, "utf8")).map((handler) => ({ route, ...handler }))
  )
  assert.ok(handlers.length > 40, `only ${handlers.length} handlers were found`)
  assert.deepEqual(
    handlers.filter(({ code }) => !CHECKS.test(code)).map(({ method, route }) => `${method} ${route}`),
    []
  )
})

test("another site is refused, and Blitz's own pages and tools are not", async () => {
  /** Builds a write to Blitz sent from an origin, or from a tool that names none. */
  const from = (origin?: string) =>
    new Request("http://localhost:3000/api/sources/delete", { method: "POST", headers: origin ? { origin } : {} })

  for (const origin of ["https://example.com", "http://localhost:4000", "null"]) {
    const refused = refuseOtherSite(from(origin))
    assert.equal(refused?.status, 403, origin)
    assert.deepEqual(await refused.json(), { error: "This request didn't come from Blitz." })
  }
  assert.equal(refuseOtherSite(from("http://localhost:3000")), null)
  assert.equal(refuseOtherSite(from("http://127.0.0.1:3000")), null)
  assert.equal(refuseOtherSite(from()), null)
})
