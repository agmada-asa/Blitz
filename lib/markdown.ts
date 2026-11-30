/** Shares Markdown parsing and safe external-link policy between web and native chat. */
import { lexer, Marked, type Token, type TokenizerExtension } from "marked"
import { decodeHTML } from "entities"

/** A formula whose delimiters are preserved in raw for source copying and fallback rendering. */
export type MathToken = {
  type: "math"
  raw: string
  text: string
  display: boolean
}

/**
 * Detects an inline math match that crosses two MongoDB operators, field
 * paths or `$$` variables (`"$$value"`, `"$$this"`, `"$$ROOT"`). The first
 * name ends at code punctuation and the apparent closing dollar starts
 * another name. Quotes and punctuation inside a self-contained formula are
 * allowed.
 * @param body The text between the two dollars.
 * @param after The remaining text after the apparent closing dollar.
 * @returns True when the match should stay literal text.
 */
function crossesDollarIdentifiers(body: string, after: string): boolean {
  return (
    /^\$?[A-Za-z_]/.test(after) &&
    /^[A-Za-z_]\w*(?:\.[\w]+)*["':,}\]]/.test(body)
  )
}

/** Recognizes complete formulas before Markdown consumes backslashes or emphasis characters. */
function mathToken(source: string, block: boolean): MathToken | undefined {
  const rules = block
    ? [
        /^ {0,3}\$\$((?:\\.|[^\\])*?)\$\$(?:[ \t]*(?:\n|$))/,
        /^ {0,3}\\\[([\s\S]*?)\\\](?:[ \t]*(?:\n|$))/,
      ]
    : [
        /^\$\$((?:\\.|[^\\])*?)\$\$/,
        /^\\\[([\s\S]*?)\\\]/,
        /^\\\(([^\n]*?)\\\)/,
        /^\$((?:\\.|[^\\$\n])+?)\$(?!\d)/,
      ]

  for (const [index, rule] of rules.entries()) {
    const match = rule.exec(source)
    if (!match || !match[1].trim()) continue
    // Single dollars follow math spacing rules so ordinary prices remain prose.
    if (!block && index === 3 && /^\s|\s$/.test(match[1])) continue
    // Dollars inside JSON or MongoDB queries are operators, not maths. Inline
    // `$$` matters too: two `$$` variables in one query would otherwise pair up.
    if (
      !block &&
      (index === 0 || index === 3) &&
      crossesDollarIdentifiers(match[1], source.slice(match[0].length))
    )
      continue
    return {
      type: "math",
      raw: match[0],
      text: match[1].trim(),
      display: block || index < 2,
    }
  }
}

/** Builds a tokenizer at either Markdown level without changing code spans or fenced source. */
function mathExtension(level: "block" | "inline"): TokenizerExtension {
  return {
    name: "math",
    level,
    /** Stops text consumption at a possible formula; escaped openers stay handled by Marked. */
    start(source) {
      return level === "block"
        ? source.match(/(?:^|\n) {0,3}(?:\$\$|\\\[)/)?.index
        : source.match(/\$|\\[([]/)?.index
    },
    /** Emits only complete formulas, leaving unfinished streamed input as literal Markdown. */
    tokenizer(source) {
      return mathToken(source, level === "block")
    },
  }
}

/** Private parser keeps formula extensions isolated from other Marked consumers. */
const markdownParser = new Marked(
  { gfm: true, breaks: true },
  {
    extensions: [mathExtension("block"), mathExtension("inline")],
  }
)

/** A line of one to three backticks or tildes followed only by non-ASCII punctuation or symbols. */
const GARBLED_FENCE_CLOSER = /^ {0,3}([`~]{1,3})(?:(?![\x00-\x7F])[\p{P}\p{S}])+[ \t]*$/mu

/**
 * Restores fenced code blocks whose closing line a model garbled into a short run of backticks or
 * tildes followed only by stray punctuation (seen as "``】" and "``】【。"). Left alone, Markdown
 * keeps the fence open and swallows everything after it, prose and later quizzes included, into one
 * code block. Only a line inside an open fence is changed, and only when everything after its one
 * to three backticks or tildes is non-ASCII punctuation or symbols, so real code lines (even one
 * like "``)") are not touched.
 * @param text Complete or streaming Markdown.
 * @returns The text with each garbled closer replaced by its opening fence; unchanged otherwise.
 */
export function repairBrokenFenceClosers(text: string): string {
  // Cheap check first: most messages have no candidate line at all.
  if (!GARBLED_FENCE_CLOSER.test(text)) return text
  let open: string | undefined
  return text
    .split("\n")
    .map((line) => {
      if (open === undefined) {
        const opening = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
        // A backtick fence's info string cannot contain backticks (CommonMark).
        if (opening && !(opening[1][0] === "`" && opening[2].includes("`")))
          open = opening[1]
        return line
      }
      const char = open[0]
      const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
      if (closing && closing[1][0] === char && closing[1].length >= open.length) {
        open = undefined
        return line
      }
      const garbled = GARBLED_FENCE_CLOSER.exec(line)
      if (garbled && garbled[1][0] === char) {
        const fence = open
        open = undefined
        return fence
      }
      return line
    })
    .join("\n")
}

/** Tokenizes GFM; web renderers opt into formulas while native and speech consumers retain plain tokens. */
export function parseMarkdown(
  text: string,
  options: { math?: boolean } = {}
): Token[] {
  const source = repairBrokenFenceClosers(text)
  return options.math
    ? markdownParser.lexer(source)
    : lexer(source, { gfm: true, breaks: true })
}

/** Decodes Markdown entities as literal text, never as markup. */
export function markdownText(text: string): string {
  return decodeHTML(text)
}

/** Allows explicit web and email links; blocks scripts, local files, and app intents. */
export function markdownHref(value: string): string | undefined {
  const href = decodeHTML(value).trim()
  if (!/^(https?:\/\/|mailto:)/i.test(href) || /[\u0000-\u0020]/.test(href))
    return undefined
  try {
    const url = new URL(href)
    if (url.username || url.password) return undefined
    return url.href
  } catch {
    return undefined
  }
}

/** Allows only remote HTTP(S) image sources, excluding credentials and control characters. */
export function markdownImageSrc(value: string): string | undefined {
  const href = decodeHTML(value).trim()
  if (!/^https?:\/\//i.test(href) || /[\u0000-\u0020]/.test(href))
    return undefined
  try {
    const url = new URL(href)
    if (url.username || url.password) return undefined
    return url.href
  } catch {
    return undefined
  }
}
