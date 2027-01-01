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
      import { createElement } from "react"
      import { Markdown, plainMarkdownRenderer } from "@/components/ui/markdown"
      export const within = (text) => renderToStaticMarkup(plainMarkdownRenderer(text, { inline: true }))
      export const reply = (text, citations) =>
        renderToStaticMarkup(createElement(Markdown, { text, citations, onCitation: () => {} }))
      export const quiz = (block, citations) =>
        renderToStaticMarkup(
          createElement(Markdown, {
            text: "\`\`\`quiz\\n" + JSON.stringify(block) + "\\n\`\`\`",
            citations,
            onCitation: () => {},
          })
        )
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
const loaded = {
  exports: {} as {
    within: (text: string) => string
    reply: (text: string, citations: object[]) => string
    quiz: (block: object, citations: object[]) => string
  },
}
new Function("require", "module", "exports", bundle.outputFiles[0]!.text)(
  createRequire(import.meta.url),
  loaded,
  loaded.exports
)
const { within, reply, quiz } = loaded.exports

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

test("a link or a citation is only words in an answer, and still opens from the question", () => {
  const html = quiz(
    {
      id: "q1",
      concept: "Heaps",
      type: "single-choice",
      question: "Which one does [Page 8](citation:c1) describe?",
      options: ["As in [Page 8](citation:c1)", "The [docs](https://example.com/docs)", "Neither"],
      answer: 0,
      explanation: "It says so.",
    },
    [{ id: "c1", filename: "notes.pdf", label: "Page 8", text: "", startOffset: 0, endOffset: 0 }]
  )
  const options = html.match(/<button[^>]*data-quiz-option[\s\S]*?<\/button>/g) ?? []
  assert.equal(options.length, 3)
  for (const option of options) assert.doesNotMatch(option.slice(1), /<(?:button|a)[\s>]/)
  assert.match(textOf(options.join()), /As in.*Page 8/)
  assert.match(textOf(options.join()), /The docs/)
  assert.match(html, /<button[^>]*aria-label="Open notes\.pdf, Page 8"/)
})

test("a citation is shown once, by the name the reply gave it", () => {
  const citations = [
    { id: "c1", filename: "CS101 Video 7 The Network Layer.pdf", label: "Page 18" },
    { id: "c2", filename: "Routing.pdf", label: "Page 2" },
  ]
  const named = reply("It is laid out like this [The Network Layer, Page 18](citation:c1):", citations)
  assert.equal(textOf(named).trim(), "It is laid out like this The Network Layer, Page 18:")
  // A label on a button is what leaves the name out of a quoted passage.
  assert.match(named, /<button/)
  assert.match(named, /title="CS101 Video 7 The Network Layer\.pdf, Page 18" aria-label="Open The Network Layer, Page 18"><span>The Network Layer, Page 18<\/span><\/button>/)

  const prose = reply("So [a router **picks** a route](citation:c2) for each packet.", citations)
  assert.equal(textOf(prose).trim(), "So a router picks a route for each packet.")
  // The words are outside the button, which is left out of quotes and read aloud's highlight.
  assert.match(prose, /<button type="button" class="sr-only" aria-label="Open Routing\.pdf, Page 2"><\/button>/)

  // The wrong page is never shown for the one it opens.
  const wrong = reply("See [The Network Layer, Page 81](citation:c1).", citations)
  assert.equal(textOf(wrong).trim(), "See CS101 Video 7 The Network Layer.pdf, Page 18.")

  // A bare page doesn't say which file, so it is filled in only when there are several.
  assert.match(textOf(reply("Routes [Page 2](citation:c2).", citations)), /Routes Routing\.pdf, Page 2\./)
  assert.match(textOf(reply("Routes [Page 2](citation:c2).", [citations[1]])), /Routes Page 2\./)
})

test("a list keeps its numbers and its order", () => {
  assert.match(textOf(within("3. three\n4. four")), /3\.three4\.four/)
  assert.match(textOf(within("0. zero\n1. one")), /0\.zero1\.one/)
})

test("one line is a phrase, even when it starts like a list, a quote or a heading", () => {
  assert.match(within("**Heap**"), /<strong>.*Heap/)
  for (const phrase of ["# of packets", "- 5", "2. The second", "&gt; 5"])
    assert.equal(textOf(within(phrase.replace("&gt;", ">"))), phrase)
})
