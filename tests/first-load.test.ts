/**
 * Guards what every page downloads before it can be used. It follows static
 * imports from a file, as the bundler does, so an import that would pull the
 * chat workspace back into every route fails here rather than going unnoticed.
 * It also checks that code fetched later is asked for again until it arrives.
 */

import assert from "node:assert/strict"
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import test, { mock } from "node:test"
import { fileURLToPath } from "node:url"
import ts from "typescript"

import { keepLoading, lazyModule } from "../lib/client/lazy-module.ts"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

/** The file an import names, or nothing for a package. */
function localFile(from: string, specifier: string): string | undefined {
  if (!specifier.startsWith("@/") && !specifier.startsWith(".")) return undefined
  const base = specifier.startsWith("@/") ? join(ROOT, specifier.slice(2)) : resolve(dirname(from), specifier)
  const found = ["", ".ts", ".tsx", ".js", "/index.ts", "/index.tsx"]
    .map((ending) => base + ending)
    .find((path) => existsSync(path) && statSync(path).isFile())
  assert.ok(found, `${from} imports ${specifier}, which wasn't found`)
  return found
}

/** What a file imports when it loads: not types, and not `import()`. */
function staticImports(path: string): string[] {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest)
  return source.statements.flatMap((statement) => {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause
      const named = clause?.namedBindings
      const typesOnly =
        clause?.isTypeOnly ||
        (!clause?.name && named && ts.isNamedImports(named) && named.elements.every((element) => element.isTypeOnly))
      return typesOnly ? [] : [(statement.moduleSpecifier as ts.StringLiteral).text]
    }
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && !statement.isTypeOnly)
      return [(statement.moduleSpecifier as ts.StringLiteral).text]
    return []
  })
}

/** Every local file (from the repository root) and package a file loads with it. */
function loadedWith(entry: string): Set<string> {
  const seen = new Set<string>()
  const queue = [join(ROOT, entry)]
  const loaded = new Set<string>()
  while (queue.length) {
    const path = queue.pop()!
    if (seen.has(path)) continue
    seen.add(path)
    loaded.add(path.slice(ROOT.length + 1))
    if (!/\.tsx?$/.test(path)) continue
    for (const specifier of staticImports(path)) {
      const file = localFile(path, specifier)
      if (file) queue.push(file)
      else loaded.add(specifier)
    }
  }
  return loaded
}

/** Code that is large and only some visits use. */
const HEAVY = [
  "components/chat/chat-workspace.tsx",
  "components/chat/source-pane.tsx",
  "lib/markdown.ts",
  "lib/code-highlight.ts",
  "katex",
]

/** Asserts that none of `unwanted` is loaded along with a file. */
function assertLeavesOut(entry: string, unwanted: string[]) {
  const loaded = loadedWith(entry)
  assert.deepEqual(
    unwanted.filter((name) => loaded.has(name)),
    [],
    `${entry} now loads these up front`
  )
}

test("the walk follows the app's imports", () => {
  const loaded = loadedWith("components/chat/chat-workspace.tsx")
  for (const name of HEAVY) assert.ok(loaded.has(name), `${name} has moved; update the list`)
})

test("the layout on every route leaves out the chat workspace", () => {
  assertLeavesOut("app/layout.tsx", [...HEAVY, "components/projects/project-page.tsx"])
})

test("a project's page leaves the chat until it is on screen", () => {
  assertLeavesOut("components/projects/project-page.tsx", HEAVY)
})

/** A module that downloads only while `page.online`, counting the tries. */
function unreliable() {
  const page = Object.assign(new EventTarget(), { online: false, tries: 0 })
  const lazy = lazyModule(async () => {
    page.tries++
    if (!page.online) throw new Error("offline")
    return { name: "chat" }
  })
  return { page, lazy }
}

/** Lets a settled download report back. */
const settle = () => new Promise((done) => setImmediate(done))

test("a download that fails is tried again until it arrives", async () => {
  mock.timers.enable({ apis: ["setTimeout"] })
  const { page, lazy } = unreliable()
  const seen: boolean[] = []
  lazy.subscribe(() => seen.push(lazy.failed()))
  const stop = keepLoading(lazy, page)
  await settle()
  assert.equal(lazy.failed(), true)
  assert.equal(page.tries, 1, "a failure waits before the next try")

  mock.timers.tick(1_000)
  await settle()
  assert.equal(page.tries, 2)

  // Blitz comes back without the browser having gone offline.
  page.online = true
  mock.timers.tick(2_000)
  await settle()
  assert.deepEqual(lazy.loaded(), { name: "chat" })
  assert.equal(lazy.failed(), false)
  assert.deepEqual(seen, [true, true, false])
  stop()
  mock.timers.reset()
})

test("coming back online tries at once", async () => {
  const { page, lazy } = unreliable()
  const stop = keepLoading(lazy, page)
  await settle()
  page.online = true
  page.dispatchEvent(new Event("online"))
  await settle()
  assert.equal(page.tries, 2)
  assert.ok(lazy.loaded())
  stop()
})

test("nothing is tried once the last thing wanting it has gone", async () => {
  mock.timers.enable({ apis: ["setTimeout"] })
  const { page, lazy } = unreliable()
  const stop = keepLoading(lazy, page)
  stop()
  await settle()
  mock.timers.tick(60_000)
  page.dispatchEvent(new Event("online"))
  await settle()
  assert.equal(page.tries, 1)
  mock.timers.reset()
})
