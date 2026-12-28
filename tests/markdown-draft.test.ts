/** Checks what a message being written shows as formatting, and that it agrees with the message once sent. */
import assert from "node:assert/strict"
import test from "node:test"
import type { Token, Tokens } from "marked"

import { draftInWords, draftRuns } from "../lib/markdown-draft.ts"
import { parseMarkdown } from "../lib/markdown.ts"

/** The styled stretches of a draft as text and styles, leaving out plain ones. */
const styled = (text: string, mentions?: { label: string }[]) =>
  draftRuns(text, mentions)
    .filter(({ styles }) => styles.length)
    .map(({ start, end, styles }) => [text.slice(start, end), styles.join(" ")])

/** Only the words of a draft that carry a style, without the symbols and list markers. */
const words = (text: string, style: string) =>
  draftRuns(text)
    .filter(({ styles }) => styles.some((one) => one === style) && !styles.includes("mark") && !styles.includes("bullet"))
    .map(({ start, end }) => text.slice(start, end))

test("bold, italics, strikes and code mark their symbols", () => {
  assert.deepEqual(styled("a **b** c"), [["**", "strong mark"], ["b", "strong"], ["**", "strong mark"]])
  assert.deepEqual(styled("*i* _j_").map(([text]) => text), ["*", "i", "*", "_", "j", "_"])
  assert.deepEqual(words("~~gone~~ kept", "strike"), ["gone"])
  assert.deepEqual(styled("run ``a`*b*``"), [["``", "code mark"], ["a`*b*", "code"], ["``", "code mark"]])
  assert.deepEqual(words("**a *b***", "em"), ["b"])
  assert.deepEqual(words("**over\ntwo lines**", "strong"), ["over\ntwo lines"])
})

test("half typed and spaced symbols stay plain", () => {
  for (const text of ["a **b", "2 * 3 * 4", "snake_case_name", "** b **", "#5 is wrong", "-no space", "£5 and $10", "me@x", ""])
    assert.deepEqual(styled(text), [], text)
})

test("an escaped symbol is dimmed and what it escapes is plain", () => {
  assert.deepEqual(styled("\\*no\\*"), [["\\", "mark"], ["\\", "mark"]])
})

test("links show their words, and only ones that would open look like links", () => {
  assert.deepEqual(styled("see [docs](https://x.dev/a_b_c)"), [
    ["[", "link mark"],
    ["docs", "link"],
    ["](https://x.dev/a_b_c)", "link mark"],
  ])
  assert.deepEqual(words("at https://x.dev/a_b_c.", "link"), ["https://x.dev/a_b_c"])
  assert.deepEqual(words("[here](javascript:alert)", "link"), [])
})

test("maths is kept from being read as emphasis", () => {
  assert.deepEqual(styled("$x^*_1 + y^*_2$ is"), [["$", "math mark"], ["x^*_1 + y^*_2", "math"], ["$", "math mark"]])
  assert.deepEqual(words("so\n$$\na + b\n- c\n$$\nand **d**", "math"), ["\na + b\n- c\n"])
  assert.deepEqual(words("so\n$$\na + b\n- c\n$$\nand **d**", "strong"), ["d"])
})

test("headings, quotes and lists are read where a line starts", () => {
  assert.deepEqual(styled("# A *b*"), [
    ["# ", "heading mark"],
    ["A ", "heading"],
    ["*", "heading em mark"],
    ["b", "heading em"],
    ["*", "heading em mark"],
  ])
  assert.deepEqual(styled("> said\nand so on\n\nmine"), [["> ", "quote mark"], ["said\nand so on", "quote"]])
  assert.deepEqual(styled("- one\n  2) two\n- [x] three"), [
    ["-", "bullet"],
    ["2)", "bullet"],
    ["-", "bullet"],
    ["[x]", "bullet"],
  ])
  assert.deepEqual(styled("Back then\n2024. A good year"), [])
  assert.deepEqual(styled("a\n\n---\nb"), [["---", "mark"]])
})

test("nothing in a block of code is formatted", () => {
  assert.deepEqual(styled("```ts\nconst a = *1*\n- b\n```\n**c**"), [
    ["```ts", "mark"],
    ["const a = *1*", "code"],
    ["- b", "code"],
    ["```", "mark"],
    ["**", "strong mark"],
    ["c", "strong"],
    ["**", "strong mark"],
  ])
  assert.deepEqual(words("~~~\n```\n*x*", "em"), [])
  assert.deepEqual(words("    def f(*a, *b):", "em"), [])
  assert.deepEqual(words("- a\n\n    *b*", "em"), ["b"])
  assert.deepEqual(words("> ```\n> *a*\n*b*", "em"), ["b"])
})

test("a mentioned name isn't read as Markdown", () => {
  const mentions = [{ label: "__init__.py" }]
  assert.deepEqual(styled("fix @__init__.py **now**", mentions), [["**", "strong mark"], ["now", "strong"], ["**", "strong mark"]])
  assert.equal(draftInWords("fix @__init__.py **now**", mentions), "fix @__init__.py now")
})

test("a message in words loses only its symbols", () => {
  assert.equal(draftInWords("# Plan\n\n1. **Read** [week 2](https://x.dev)\n2. `d / s`"), "Plan 1. Read week 2 2. d / s")
})

/** Messages with a bit of everything, and ones that are easy to misread. */
const MESSAGES = [
  "Quiz me on **packet switching**, but skip the *history*.\n\n1. Why is `d / s` it?\n2. When is $L/R$ bigger?\n\n> Links are **shared**\nby all",
  "- a **b**\n  - c *d*\n    1. e `f`\n- [ ] g ~~h~~",
  "***both*** **a *b*** __c__ _d e_ f_g_h * i * j*k*",
  "**not\n\nbold** and `not\n\ncode`",
  "> - **a**\n> # *b*\n\n- > `c`",
  "# **a** b\n## *c*\n####### *d*",
  "```\n**a**\n```\n\n~~~py\n*b*\n~~~\n`c`",
  "1986. *a*\n\nIn\n2. *b*\n- *c*\n2. *d*",
  "a\\*b\\* **c\\*d** &amp; <b>*e*</b> [f *g*](https://x.dev) ![h](https://x.dev/i.png)",
  "$a*b*c$ and *$d$* and \\(e*f*g\\) costs $5 or *$6*",
  "    *a*\n\nb\n    *c*\n\n- d\n\n  *e*",
  "- \n*a*\n- *b*\n\n\n*c*",
  "- a\n  ```\n  *x*\n- next **c**",
  "text\n    - *a*\n    # b",
  "> said\n2. *next*",
  "1. a\n# b\n    *c*",
  "- a\n  - b\n\n    # *c*\n\n        *d*\n\ne",
  "1. - *a*\n     b\n\n     **c**\n   - d",
  "- a\n\n  $$\n  b\n  $$\n  *c*",
  "* * *\n*a*\n***\n**b**",
  "```md\n> ```\n**x**\n```\nafter **b**",
  "```\na\n    ```\n*x*\n```\n*b*",
  "> ```\n> x = *1*\n> ```\n> *b*",
  "-\ta\n\n    *b*",
]

/** Collects the words that kinds of token cover in a sent message, in order. */
function sentWords(tokens: readonly Token[], types: string[], inside = false): string[] {
  return tokens.flatMap((token) => {
    const within = inside || types.includes(token.type)
    if (token.type === "list") return (token as Tokens.List).items.flatMap((item) => sentWords(item.tokens, types, within))
    if ("tokens" in token && token.tokens?.length) return sentWords(token.tokens, types, within)
    return within && "text" in token ? [String(token.text)] : []
  })
}

test("a draft is formatted as the sent message will be", () => {
  /** Ignores how a stretch was split up, and the space around it. */
  const plain = (parts: string[]) => parts.join("").replace(/\s+/g, "")
  for (const text of MESSAGES) {
    const sent = parseMarkdown(text, { math: true })
    for (const [style, ...types] of [
      ["strong", "strong"],
      ["em", "em"],
      ["strike", "del"],
      ["heading", "heading"],
      ["math", "math"],
      ["quote", "blockquote"],
      ["code", "codespan", "code"],
    ])
      assert.equal(plain(words(text, style)), plain(sentWords(sent, types)), `${style} in ${JSON.stringify(text)}`)
  }
})

test("every character is covered once, whatever is typed", () => {
  const pieces = ["*", "**", "_", "`", "```", "~", "$", "$$", "[", "](", ")", ">", "- ", "1. ", "# ", "\n", "\n\n", " ", "    ", "a", "b c", "\\", "@", "https://x.dev", "\t", "😀", "é"]
  // A fixed sequence, so a failure can be run again.
  let seed = 7
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  for (let round = 0; round < 3000; round += 1) {
    const text = Array.from({ length: 1 + Math.floor(random() * 14) }, () => pieces[Math.floor(random() * pieces.length)]).join("")
    let at = 0
    for (const { start, end } of draftRuns(text, [{ label: "a" }])) {
      assert.equal(start, at, JSON.stringify(text))
      assert.ok(end > start, JSON.stringify(text))
      at = end
    }
    assert.equal(at, text.length, JSON.stringify(text))
  }
})
