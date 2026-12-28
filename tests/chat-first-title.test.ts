/** Checks the name a chat has until a better one is written. */
import assert from "node:assert/strict"
import path from "node:path"
import test from "node:test"
import { build } from "esbuild"

import type * as ChatFields from "../convex/chatFields.ts"

const bundle = await build({
  entryPoints: [path.resolve(import.meta.dirname, "../convex/chatFields.ts")],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
})
const { titleForMessage } = (await import(
  `data:text/javascript,${encodeURIComponent(bundle.outputFiles[0].text)}`
)) as typeof ChatFields

test("a title has the message's words without Markdown's symbols", () => {
  assert.equal(titleForMessage("Quiz me on **delay**, not the *history*.\n\n1. one"), "Quiz me on delay, not the history.")
  assert.equal(titleForMessage("# Plan\nmore"), "Plan")
  assert.equal(titleForMessage("```python\nx = a * b * c"), "x = a * b * c")
  assert.equal(titleForMessage("```\r\ndef __init__(self):\r\n```"), "def __init__(self):")
  assert.equal(titleForMessage("$$\na^*b^*\n$$\nwhy?"), "a^*b^*")
  assert.equal(titleForMessage("**over\ntwo** lines"), "over")
  assert.equal(titleForMessage("- ```\n  x"), "x")
  assert.equal(titleForMessage("> ```\n> x = 1\n> ```"), "x = 1")
  assert.equal(titleForMessage("1. one\n2. two"), "1. one")
  assert.equal(titleForMessage("-"), "-")
  assert.equal(titleForMessage("2 * 3 * 4 and snake_case_name"), "2 * 3 * 4 and snake_case_name")
  assert.equal(titleForMessage(`**${"long ".repeat(30)}**end`).length, 64)
})

test("a mentioned name is kept, and a message without words still has a title", () => {
  const mention = { type: "file", id: "f" }
  assert.equal(titleForMessage("fix @__init__.py", [{ label: "__init__.py", mention }]), "fix @__init__.py")
  assert.equal(titleForMessage("```"), "```")
  assert.equal(titleForMessage(" "), "Annotation on reply")
  const project = { kind: "project", label: "Networks" }
  assert.equal(titleForMessage("", [project, { kind: "file", label: "__init__.py" }]), "__init__.py")
  assert.equal(titleForMessage("", [project]), "Annotation on reply")
})
