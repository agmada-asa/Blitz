/** Checks how lib/code-highlight.ts labels and highlights fenced code by its language tag. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { highlightCode } from "../lib/code-highlight.ts"

test("Haskell, OCaml, Kotlin and Scala fences are highlighted under their own names", () => {
  const cases: Array<[string, string, string]> = [
    ["haskell", "addConstB n = \\m -> n + m", "Haskell"],
    ["hs", "thriceFromZero f = f (f (f 0))", "Haskell"],
    ["ocaml", "let rec fact n = if n = 0 then 1 else n * fact (n - 1)", "OCaml"],
    ["kotlin", "fun main() { println(\"hi\") }", "Kotlin"],
    ["kt", "val x: Int = 1", "Kotlin"],
    ["scala", "object Main { def main(args: Array[String]) = () }", "Scala"],
  ]
  for (const [fence, code, label] of cases) {
    const result = highlightCode(code, fence)
    assert.equal(result.label, label, fence)
    assert.match(result.markup, /hljs-/, `${fence} should be highlighted`)
  }
})

test("A known tag wins over what the code looks like, and aliases resolve", () => {
  assert.equal(highlightCode("SELECT 1", "python").label, "Python")
  assert.equal(highlightCode("x = 1", "PY").label, "Python")
  assert.equal(highlightCode("fn main() {}", "rs").label, "Rust")
  assert.equal(highlightCode("int x;", "c++").label, "C++")
  assert.equal(highlightCode("echo hi", "shell").label, "Bash")
  assert.equal(highlightCode("a: 1", "yml {1}").label, "YAML")
  assert.equal(highlightCode("<p>hi</p>", "html").label, "HTML / XML")
})

test("An unknown tag keeps its name and is shown as plain, escaped text", () => {
  const code = 'defmodule Hi do\n  def hi, do: "<b>"\nend'
  const result = highlightCode(code, "Elixir {2}")
  assert.equal(result.label, "Elixir")
  assert.doesNotMatch(result.markup, /hljs-/)
  assert.match(result.markup, /&lt;b&gt;/)
  assert.doesNotMatch(result.markup, /<b>/)
})

test("Tags that name Object.prototype members are just unknown languages", () => {
  for (const tag of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    const result = highlightCode("x", tag)
    assert.equal(result.label, tag)
    assert.equal(result.markup, "x")
  }
})

test("Mermaid source is plain text labelled Mermaid", () => {
  const result = highlightCode("graph TD; A-->B", "mermaid")
  assert.equal(result.label, "Mermaid")
  assert.doesNotMatch(result.markup, /hljs-/)
})

test("Only an untagged fence is auto-detected, and only a clear winner is labelled", () => {
  // C++ scores 9 against C#'s 6: a clear winner.
  const cpp = highlightCode(
    '#include <stdio.h>\nint main(void) {\n  printf("hi\\n");\n  return 0;\n}',
    ""
  )
  assert.equal(cpp.label, "C++")
  assert.match(cpp.markup, /hljs-/)

  // Python and Ruby tie at 6, and a tie is decided by registration order, so neither is named.
  const tied = highlightCode(
    "import os\nclass Foo:\n    def __init__(self):\n        self.x = None\n",
    ""
  )
  assert.equal(tied.label, "Plain text")

  // Scores 1 as Java: too weak to name, so it stays plain.
  const weak = highlightCode("thriceFromZero f = f (f (f 0))", "")
  assert.equal(weak.label, "Plain text")
  assert.doesNotMatch(weak.markup, /hljs-/)

  assert.equal(highlightCode("", "  ").label, "Plain text")
})
