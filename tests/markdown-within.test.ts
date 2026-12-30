/**
 * Checks Markdown drawn inside a button, a label or a heading, as an answer, a card or a
 * question is: lists, code, formulas and tables are laid out rather than shown as typed,
 * with only elements that are allowed there and nothing of their own to press.
 *
 * The real renderer is bundled and draws to HTML.
 */

import assert from "node:assert/strict"
import { createRequire } from "node:module"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const root = fileURLToPath(new URL("..", import.meta.url))

const bundle = await build({
  stdin: {
    contents: `
      import { renderToStaticMarkup } from "react-dom/server"
      import { plainMarkdownRenderer } from "@/components/ui/markdown"
      export const within = (text) => renderToStaticMarkup(plainMarkdownRenderer(text, { inline: true }))
    `,
    resolveDir: root,
    loader: "js",
  },
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".css": "empty", ".woff2": "empty", ".woff": "empty", ".ttf": "empty" },
  external: ["mermaid", "next/*"],
  alias: { "@": path.resolve(root) },
})
const loaded = { exports: {} as { within: (text: string) => string } }
new Function("require", "module", "exports", bundle.outputFiles[0]!.text)(
  createRequire(import.meta.url),
  loaded,
  loaded.exports
)
const { within } = loaded.exports

/** Elements that a browser moves out of a button or a paragraph, or that would take a press or the keyboard. */
const NOT_ALLOWED = /<(?:div|p|ul|ol|li|pre|table|tr|td|th|blockquote|h[1-6]|hr|button|input|section)[\s>]|tabindex/i

/** The HTML with its tags taken out. */
const textOf = (html: string): string => html.replace(/<[^>]+>/g, "")

const CASES: [string, string][] = [
  ["a list", "Rules:\n\n- one\n- **two**\n  - deeper"],
  ["a numbered list", "3. three\n4. four"],
  ["two paragraphs", "First.\n\nSecond."],
  ["a formula on its own", "$$\\frac{a}{b}$$"],
  ["a formula fence", "```math\nx^2\n```"],
  ["text and a formula", "The loss is\n\n$$L = \\sum_i x_i$$"],
  ["code", "```python\nreturn 1\n```"],
  ["a table", "| a | b |\n| - | - |\n| 1 | 2 |"],
  ["a quote", "As said:\n\n> quoted"],
  ["a heading", "## Title\n\ntext"],
  ["tasks", "- [ ] to do\n- [x] done"],
  ["HTML", "<div>\n<p>hi</p>\n</div>"],
]

for (const [name, text] of CASES)
  test(`${name} uses only elements allowed in a button`, () => {
    const html = within(text)
    assert.doesNotMatch(html, NOT_ALLOWED)
    assert.doesNotMatch(textOf(html), /```|\*\*|^- |\$\$/m)
  })

test("code keeps its colours and lines, and a formula is typeset", () => {
  const code = within("```python\ndef f():\n    return 1\n```")
  assert.match(code, /hljs-keyword/)
  assert.match(textOf(code), /def f\(\):\n {4}return 1/)
  assert.match(within("$$\\frac{a}{b}$$"), /katex-display/)
})

test("a list keeps its numbers and its order", () => {
  assert.match(textOf(within("3. three\n4. four")), /3\.three4\.four/)
})

test("one line is a phrase, even when it starts like a list, a quote or a heading", () => {
  assert.match(within("**Heap**"), /<strong>.*Heap/)
  for (const phrase of ["# of packets", "- 5", "2. The second", "&gt; 5"])
    assert.equal(textOf(within(phrase.replace("&gt;", ">"))), phrase)
})
