/**
 * Guards what every page downloads before it can be used. It follows static
 * imports from a file, as the bundler does, so an import that would pull the
 * chat workspace back into every route fails here rather than going unnoticed.
 */

import assert from "node:assert/strict"
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import ts from "typescript"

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

test("the walk follows the app's imports", () => {
  const loaded = loadedWith("components/chat/chat-workspace.tsx")
  for (const name of HEAVY) assert.ok(loaded.has(name), `${name} has moved; update the list`)
})

test("the layout on every route leaves out the chat workspace", () => {
  const loaded = loadedWith("app/layout.tsx")
  assert.deepEqual(
    [...HEAVY, "components/projects/project-page.tsx"].filter((name) => loaded.has(name)),
    [],
    "app/layout.tsx now loads these up front"
  )
})
