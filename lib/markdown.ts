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

/**
 * A quiz closer garbled by a model: one to three backticks followed only by non-ASCII punctuation
 * or symbols (seen as "``】" and "``】【。"), after any blockquote markers or indentation.
 */
const GARBLED_QUIZ_CLOSER = /^([ \t>]*)`{1,3}(?:(?![\x00-\x7F])[\p{P}\p{S}])+[ \t]*(\r?)$/mu

/** A fence opening, after any blockquote markers, indentation or list marker. */
const FENCE_OPENING = /^([ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)(`{3,}|~{3,})(.*?)\r?$/

/** A plain closing fence, after any blockquote markers or indentation. */
const FENCE_CLOSING = /^[ \t>]*(`{3,}|~{3,})[ \t]*\r?$/

/** Counts the blockquote markers in a line's leading container prefix. */
function quoteDepth(prefix: string): number {
  return prefix.split(">").length - 1
}

/**
 * Restores quiz fences whose closing line a model garbled (see `GARBLED_QUIZ_CLOSER`). Left alone,
 * Markdown keeps the fence open and swallows everything after it, prose and later quizzes
 * included, into one code block. Deliberately narrow so real code is never cut short: it only
 * rewrites a line inside a three-backtick `quiz` fence, at the same blockquote depth as the
 * opening, when the lines before it are already complete JSON and another line follows it (so a
 * streaming reply is not closed while its last line is still arriving). Blockquotes, list items
 * and CRLF line endings are handled. Other fences, including longer fences that show a quiz as an
 * example, are passed through untouched.
 * @param text Complete or streaming Markdown.
 * @returns The text with each garbled quiz closer replaced by a plain closing fence.
 */
export function repairBrokenFenceClosers(text: string): string {
  // Cheap check first: most messages have no candidate line at all.
  if (!GARBLED_QUIZ_CLOSER.test(text)) return text
  const lines = text.split("\n")
  // The fence currently open, if any; only a quiz fence collects its body for the JSON check.
  let open: { fence: string; quiz: boolean; depth: number; body: string[] } | undefined
  for (const [index, line] of lines.entries()) {
    if (!open) {
      const opening = FENCE_OPENING.exec(line)
      // A backtick fence's info string cannot contain backticks (CommonMark).
      if (opening && !(opening[2][0] === "`" && opening[3].includes("`")))
        open = {
          fence: opening[2],
          quiz: opening[2] === "```" && opening[3].trim().split(/\s/)[0]?.toLowerCase() === "quiz",
          depth: quoteDepth(opening[1]),
          body: [],
        }
      continue
    }
    const closing = FENCE_CLOSING.exec(line)
    if (closing && closing[1][0] === open.fence[0] && closing[1].length >= open.fence.length) {
      open = undefined
      continue
    }
    const garbled = open.quiz && index < lines.length - 1 ? GARBLED_QUIZ_CLOSER.exec(line) : null
    if (garbled && quoteDepth(garbled[1]) === open.depth && isCompleteJson(open.body)) {
      lines[index] = `${garbled[1]}\`\`\`${garbled[2]}`
      open = undefined
      continue
    }
    open.body.push(line)
  }
  return lines.join("\n")
}

/**
 * Reports whether a fence body, with blockquote markers and indentation removed, is complete JSON.
 * @param body Lines inside the fence so far.
 * @returns True when the lines parse as JSON.
 */
function isCompleteJson(body: string[]): boolean {
  try {
    JSON.parse(body.map((line) => line.replace(/^[ \t>]*/, "")).join("\n"))
    return true
  } catch {
    return false
  }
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
