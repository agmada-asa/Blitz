/** Shares Markdown parsing and safe external-link policy between web and native chat. */
import { Lexer, lexer, Marked, type Token, type TokenizerExtension } from "marked"
import { decodeHTML } from "entities"

import { splitMentions } from "./chat-mentions.ts"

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

/**
 * Splits a quoted passage around the formulas in it. A quote isn't Markdown and
 * may be code, so only formulas between dollars count, which is how quotes keep
 * them. Two variables side by side, as in `$dir/$file` or `${host}:${port}`,
 * are code: the text between their dollars ends in what joins them.
 *
 * @param text The quote.
 * @returns The runs of text and the formulas, in order; joined, their sources are `text`.
 */
export function splitMath(text: string): (string | MathToken)[] {
  const parts: (string | MathToken)[] = []
  let done = 0
  for (const opener of text.matchAll(/\$/g)) {
    // A dollar inside the formula just read belongs to it.
    if (opener.index < done) continue
    const formula = mathToken(text.slice(opener.index), false)
    if (!formula) continue
    const after = text[opener.index + formula.raw.length] ?? ""
    if (/[/:,.;"=@&|?-]$/.test(formula.text) && /[A-Za-z_{]/.test(after)) continue
    if (opener.index > done) parts.push(text.slice(done, opener.index))
    parts.push(formula)
    done = opener.index + formula.raw.length
  }
  if (done < text.length) parts.push(text.slice(done))
  return parts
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

/** A mention in a message, whose name is kept as it is written, whatever Markdown characters are in it. */
export type MentionToken = {
  type: "mention"
  raw: string
  text: string
}

/**
 * Reads mentions before Markdown takes the characters in their names, as it
 * would the underscores of `@__init__.py`. Code is left alone.
 */
function mentionExtension(mentions: readonly { label: string }[]): TokenizerExtension {
  return {
    name: "mention",
    level: "inline",
    /** Stops text at each `@`, which `tokenizer` then looks at. */
    start: (source) => {
      const at = source.indexOf("@")
      return at < 0 ? undefined : at
    },
    /** Emits a mention, unless the `@` is inside a word, as in an email address. */
    tokenizer(source, before): MentionToken | undefined {
      if (source[0] !== "@") return undefined
      // The mention is judged with the character before it, as it was in the whole message.
      const previous = before.at(-1)?.raw.at(-1) ?? ""
      const parts = splitMentions(previous + source, mentions)
      const found = parts[previous ? 1 : 0]
      return found?.mention && parts[0].text === (previous || found.text)
        ? { type: "mention", raw: found.text, text: found.text }
        : undefined
    },
  }
}

/**
 * A quiz closer garbled by a model: one to three backticks followed only by non-ASCII punctuation
 * or symbols (seen as "``】" and "``】【。"), after any blockquote markers or indentation.
 */
const GARBLED_QUIZ_CLOSER = /^([ \t>]*)`{1,3}(?:(?![\x00-\x7F])[\p{P}\p{S}])+[ \t]*(\r?)$/mu

/** `GARBLED_QUIZ_CLOSER` for one line whose blockquote markers are already removed. */
const GARBLED_LINE = /^([ \t]*)`{1,3}(?:(?![\x00-\x7F])[\p{P}\p{S}])+[ \t]*(\r?)$/u

/** Blockquote markers at the start of a line, each with its optional following space. */
const QUOTE_PREFIX = /^(?:[ \t]{0,3}>[ \t]?)*/

/** A fence opening after blockquote markers are removed: indentation, an optional list marker. */
const FENCE_OPENING = /^([ \t]*((?:[-*+]|\d{1,9}[.)])[ \t]+)?[ \t]*)(`{3,}|~{3,})(.*?)\r?$/

/** A plain closing fence after blockquote markers are removed. */
const FENCE_CLOSING = /^[ \t]*(`{3,}|~{3,})[ \t]*\r?$/

/**
 * Splits a line into its blockquote depth and the text inside the quotes.
 * @param line One line of Markdown.
 * @returns The number of `>` markers and the rest of the line.
 */
function splitQuote(line: string): { depth: number; rest: string } {
  const prefix = QUOTE_PREFIX.exec(line)?.[0] ?? ""
  return { depth: prefix.split(">").length - 1, rest: line.slice(prefix.length) }
}

/**
 * Restores quiz fences whose closing line a model garbled (see `GARBLED_QUIZ_CLOSER`). Left alone,
 * Markdown keeps the fence open and swallows everything after it, prose and later quizzes
 * included, into one code block. Deliberately narrow so real code is never cut short: it only
 * rewrites a line inside a three-backtick `quiz` fence, at the same blockquote depth as the
 * opening, when the lines before it are already complete JSON and another line follows it (so a
 * streaming reply is not closed while its last line is still arriving). Fences end the way
 * Markdown ends them: at a closing fence of the same blockquote depth, or when their blockquote
 * or list item ends. CRLF line endings are kept. Other fences, including longer fences that show
 * a quiz as an example, are passed through untouched.
 * @param text Complete or streaming Markdown.
 * @returns The text with each garbled quiz closer replaced by a plain closing fence.
 */
export function repairBrokenFenceClosers(text: string): string {
  // Cheap check first: most messages have no candidate line at all.
  if (!GARBLED_QUIZ_CLOSER.test(text)) return text
  const lines = text.split("\n")
  // The fence currently open, if any. `indent` is the content column of a fence opened in a list
  // item (0 otherwise); only a quiz fence collects its body for the JSON check.
  let open:
    | { fence: string; quiz: boolean; depth: number; indent: number; body: string[] }
    | undefined
  for (const [index, line] of lines.entries()) {
    const { depth, rest } = splitQuote(line)
    if (open) {
      const indent = /^[ \t]*/.exec(rest)?.[0].length ?? 0
      // Leaving the fence's blockquote or list item ends the fence; the line is then read afresh.
      const containerEnded =
        depth < open.depth || (open.indent > 0 && rest.trim() !== "" && indent < open.indent)
      if (!containerEnded) {
        // A deeper-quoted line is content, e.g. a quoted fence shown inside a code sample.
        if (depth === open.depth) {
          const closing = FENCE_CLOSING.exec(rest)
          if (closing && closing[1][0] === open.fence[0] && closing[1].length >= open.fence.length) {
            open = undefined
            continue
          }
          const garbled = open.quiz && index < lines.length - 1 ? GARBLED_LINE.exec(rest) : null
          if (garbled && isCompleteJson(open.body)) {
            lines[index] = `${line.slice(0, line.length - rest.length)}${garbled[1]}\`\`\`${garbled[2]}`
            open = undefined
            continue
          }
        }
        open.body.push(rest)
        continue
      }
      open = undefined
    }
    const opening = FENCE_OPENING.exec(rest)
    // A backtick fence's info string cannot contain backticks (CommonMark).
    if (opening && !(opening[3][0] === "`" && opening[4].includes("`")))
      open = {
        fence: opening[3],
        quiz: opening[3] === "```" && opening[4].trim().split(/\s/)[0]?.toLowerCase() === "quiz",
        depth,
        indent: opening[2] ? opening[1].length : 0,
        body: [],
      }
  }
  return lines.join("\n")
}

/**
 * Reports whether a quiz fence body is complete JSON: one value, or several objects on their own
 * lines, which the quiz parser joins (see `parseQuizJson` in `interactive-blocks.ts`).
 * @param body Lines inside the fence so far, blockquote markers removed.
 * @returns True when the lines parse as JSON.
 */
function isCompleteJson(body: string[]): boolean {
  const source = body.join("\n")
  try {
    JSON.parse(source)
    return true
  } catch {
    const fragments = source.split(/(?<=\})\s*\n\s*(?=\{)/)
    if (fragments.length < 2) return false
    try {
      return fragments.every((fragment) => JSON.parse(fragment) !== null)
    } catch {
      return false
    }
  }
}

/** Picks the parser that reads formulas, and what a message mentions if it mentions anything. */
function messageParser(mentions: readonly { label: string }[] = []): Marked {
  return mentions.length
    ? new Marked(
        { gfm: true, breaks: true },
        { extensions: [mathExtension("block"), mathExtension("inline"), mentionExtension(mentions)] }
      )
    : markdownParser
}

/**
 * Tokenizes GFM; web renderers opt into formulas while native and speech consumers retain plain tokens.
 * @param options.mentions What the message mentions with `@`, each of which becomes a `MentionToken`. Reads formulas too.
 */
export function parseMarkdown(
  text: string,
  options: { math?: boolean; mentions?: readonly { label: string }[] } = {}
): Token[] {
  const source = repairBrokenFenceClosers(text)
  return options.math || options.mentions?.length
    ? messageParser(options.mentions).lexer(source)
    : lexer(source, { gfm: true, breaks: true })
}

/**
 * Tokenizes the inside of one paragraph or heading, formulas and mentions
 * included, as `parseMarkdown` does within a whole message. Joined, the tokens'
 * `raw` is the text, which is how `markdown-draft.ts` finds where each one is.
 */
export function parseInlineMarkdown(
  text: string,
  mentions?: readonly { label: string }[]
): Token[] {
  return new Lexer({ ...messageParser(mentions).defaults }).inlineTokens(text)
}

/** Reads a formula on lines of its own, if the text starts with one. Its `raw` includes the last line break. */
export function mathBlockAt(text: string): MathToken | undefined {
  return mathToken(text, true)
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
