/**
 * Picks the grammar and label for a fenced code block and highlights it.
 *
 * The fence's language tag decides. A tag Blitz has a grammar for is
 * highlighted with that grammar; a tag it doesn't know keeps its own name as
 * the label and is shown as plain text, because a guessed grammar puts the
 * wrong language's name on the block. Only an untagged fence is auto-detected.
 * `components/ui/markdown.tsx` renders the returned markup.
 */
import hljs from "highlight.js/lib/core"
import type { LanguageFn } from "highlight.js"
import bash from "highlight.js/lib/languages/bash"
import c from "highlight.js/lib/languages/c"
import cpp from "highlight.js/lib/languages/cpp"
import css from "highlight.js/lib/languages/css"
import csharp from "highlight.js/lib/languages/csharp"
import go from "highlight.js/lib/languages/go"
import haskell from "highlight.js/lib/languages/haskell"
import java from "highlight.js/lib/languages/java"
import javascript from "highlight.js/lib/languages/javascript"
import json from "highlight.js/lib/languages/json"
import kotlin from "highlight.js/lib/languages/kotlin"
import markdown from "highlight.js/lib/languages/markdown"
import ocaml from "highlight.js/lib/languages/ocaml"
import php from "highlight.js/lib/languages/php"
import plaintext from "highlight.js/lib/languages/plaintext"
import python from "highlight.js/lib/languages/python"
import ruby from "highlight.js/lib/languages/ruby"
import rust from "highlight.js/lib/languages/rust"
import scala from "highlight.js/lib/languages/scala"
import sql from "highlight.js/lib/languages/sql"
import typescript from "highlight.js/lib/languages/typescript"
import xml from "highlight.js/lib/languages/xml"
import yaml from "highlight.js/lib/languages/yaml"

/** A private Highlight.js instance, so other code can't change its grammars. */
const codeHighlighter = hljs.newInstance()

/**
 * Grammars Blitz highlights, keyed by name, with the label shown above the
 * block. Untagged fences are auto-detected among these only.
 */
const codeLanguages: Record<string, { grammar: LanguageFn; label: string }> = {
  bash: { grammar: bash, label: "Bash" },
  c: { grammar: c, label: "C" },
  cpp: { grammar: cpp, label: "C++" },
  css: { grammar: css, label: "CSS" },
  csharp: { grammar: csharp, label: "C#" },
  go: { grammar: go, label: "Go" },
  haskell: { grammar: haskell, label: "Haskell" },
  java: { grammar: java, label: "Java" },
  javascript: { grammar: javascript, label: "JavaScript" },
  json: { grammar: json, label: "JSON" },
  kotlin: { grammar: kotlin, label: "Kotlin" },
  markdown: { grammar: markdown, label: "Markdown" },
  ocaml: { grammar: ocaml, label: "OCaml" },
  php: { grammar: php, label: "PHP" },
  plaintext: { grammar: plaintext, label: "Plain text" },
  python: { grammar: python, label: "Python" },
  ruby: { grammar: ruby, label: "Ruby" },
  rust: { grammar: rust, label: "Rust" },
  scala: { grammar: scala, label: "Scala" },
  sql: { grammar: sql, label: "SQL" },
  typescript: { grammar: typescript, label: "TypeScript" },
  xml: { grammar: xml, label: "HTML / XML" },
  yaml: { grammar: yaml, label: "YAML" },
}

for (const [name, { grammar }] of Object.entries(codeLanguages))
  codeHighlighter.registerLanguage(name, grammar)

/**
 * Fence names Highlight.js doesn't already treat as aliases of a registered
 * grammar. Each grammar's own aliases (`hs`, `kt`, `ml`, `rs`, `py`…) resolve
 * through Highlight.js.
 */
const extraAliases: Record<string, string> = {
  plain: "plaintext",
  shell: "bash",
}

/**
 * Least Highlight.js relevance an untagged block needs before it is labelled
 * with a language. Below it, a one-line snippet like `f (f (f 0))` scores 1
 * as Java and would be mislabelled.
 */
const minimumDetectedRelevance = 3

/** What a code block shows: escaped Highlight.js markup and its language label. */
export type HighlightedCode = {
  /** Escaped HTML with `hljs-*` spans; never contains unescaped source. */
  markup: string
  /** The language name shown above the block. */
  label: string
}

/**
 * Finds the registered grammar a fence tag names, directly or by alias.
 * @param tag The fence's language word, lowercased.
 * @returns The registered grammar's key, or undefined when Blitz has none.
 */
function registeredLanguage(tag: string): string | undefined {
  // Own-property checks, so tags like `constructor` don't read Object.prototype.
  const name = Object.hasOwn(extraAliases, tag) ? extraAliases[tag] : tag
  if (Object.hasOwn(codeLanguages, name)) return name
  const grammar = codeHighlighter.getLanguage(name)
  if (!grammar) return undefined
  return Object.keys(codeLanguages).find(
    (key) => codeHighlighter.getLanguage(key) === grammar
  )
}

/**
 * Highlights fenced code and picks its label from the fence's language tag.
 *
 * - A tag with a registered grammar is highlighted with it and labelled with its name.
 * - `mermaid` (a diagram whose source is shown) is plain text labelled "Mermaid".
 * - Any other tag is plain text labelled with the tag exactly as written.
 * - No tag at all is auto-detected; unless one grammar clearly wins, it is plain "Plain text".
 *
 * @param code Exact code text to display.
 * @param fenceLanguage The fence's info string, e.g. `haskell` or `python {1,3}`; may be empty.
 * @returns Escaped markup and the label to show above the code.
 */
export function highlightCode(
  code: string,
  fenceLanguage: string
): HighlightedCode {
  // The info string's first word is the language; the rest is metadata such as line ranges.
  const tag = fenceLanguage.trim().split(/[\s,{]/, 1)[0] ?? ""

  if (!tag) {
    const result = codeHighlighter.highlightAuto(code)
    const detected = result.language && registeredLanguage(result.language)
    // A tie goes to whichever grammar was registered first, so only a clear winner is trusted.
    const confident =
      result.relevance >= minimumDetectedRelevance &&
      result.relevance > (result.secondBest?.relevance ?? 0)
    if (detected && confident)
      return { markup: result.value, label: codeLanguages[detected].label }
    return {
      markup: codeHighlighter.highlight(code, { language: "plaintext" }).value,
      label: "Plain text",
    }
  }

  const lowered = tag.toLowerCase()
  const known = registeredLanguage(lowered)
  if (known)
    return {
      markup: codeHighlighter.highlight(code, {
        language: known,
        ignoreIllegals: true,
      }).value,
      label: codeLanguages[known].label,
    }

  return {
    markup: codeHighlighter.highlight(code, { language: "plaintext" }).value,
    label: lowered === "mermaid" ? "Mermaid" : tag,
  }
}
