/**
 * Guards what every page downloads before it can be used. It follows static
 * imports from a file, as the bundler does, so an import that would pull the
 * chat workspace back into every route fails here rather than going unnoticed.
 * It also checks that code fetched on demand can be fetched again after a
 * dropped connection.
 */

import assert from "node:assert/strict"
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import ts from "typescript"

import { lazyAttempt, lazyModule } from "../lib/client/lazy-module.ts"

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
  "components/projects/learning-side-pane.tsx",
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
  const loaded = loadedWith("components/projects/learning-side-pane.tsx")
  for (const name of HEAVY) assert.ok(loaded.has(name), `${name} has moved; update the list`)
})

test("the layout on every route leaves out the chat workspace and the share dialogs", () => {
  assertLeavesOut("app/layout.tsx", [
    ...HEAVY,
    "components/projects/project-page.tsx",
    "components/share/import-dialog.tsx",
    "components/share/share-dialog.tsx",
  ])
})

test("a project's page leaves the side chat until it is opened", () => {
  assertLeavesOut("components/projects/project-page.tsx", HEAVY)
})

test("code that failed to download is fetched again on the next try", async () => {
  let tries = 0
  const lazy = lazyModule(async () => {
    if (++tries === 1) throw new Error("offline")
    return { name: "dialog" }
  })

  await assert.rejects(lazy.load(), /offline/)
  assert.equal(lazy.loaded(), undefined)
  assert.deepEqual(await lazy.load(), { name: "dialog" })
  assert.deepEqual(lazy.loaded(), { name: "dialog" })
  await lazy.load()
  assert.equal(tries, 2)
})

test("a failed download stays failed until it is retried or reopened", async () => {
  let tries = 0
  let online = false
  const attempt = lazyAttempt(
    lazyModule(async () => {
      tries++
      if (!online) throw new Error("offline")
      return {}
    })
  )
  const seen: string[] = []
  attempt.subscribe(() => seen.push(attempt.status()))
  /** Lets a settled download report back. */
  const settle = () => new Promise((done) => setImmediate(done))

  attempt.start()
  await settle()
  // Asking again, as a re-render does, must not try again by itself.
  attempt.start()
  await settle()
  assert.deepEqual(seen, ["loading", "failed"])
  assert.equal(tries, 1)

  attempt.retry()
  await settle()
  assert.equal(attempt.status(), "failed")
  assert.equal(tries, 2)

  // Closed and opened again.
  online = true
  attempt.stop()
  attempt.start()
  await settle()
  assert.equal(attempt.status(), "arrived")
  assert.equal(tries, 3)
})

test("a download that finishes after closing reports nothing", async () => {
  const attempt = lazyAttempt(lazyModule(async () => ({})))
  attempt.start()
  attempt.stop()
  await new Promise((done) => setImmediate(done))
  assert.equal(attempt.status(), "idle")
})
