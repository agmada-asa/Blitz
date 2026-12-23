/**
 * Prepares Markdown replies and lessons for read aloud.
 *
 * The local speech model reads exactly the characters it receives, so Markdown structure and
 * written notation must become spoken English first. This module keeps headings, list items, and
 * paragraphs as separate sentences, speaks formulas through `spokenMath`, and leaves currency and
 * symbols that the model would otherwise read literally, such as "£1" as "pound one", to the
 * `voice-engines` package. Code, images, and interactive blocks stay silent, matching what a listener
 * can follow without seeing them.
 */
import type { Token, Tokens } from "marked"
import { spokenProse as proseInWords } from "voice-engines/text"

import { markdownText, parseMarkdown } from "./markdown.ts"
import { spokenAudioText } from "./spoken-audio.ts"
import { spokenMath } from "./spoken-math.ts"

/**
 * Rewrites written notation in prose into words the speech model reads naturally. The package knows
 * currency, units, ranges and symbols; exponents go through this app's own maths reader.
 * @param text Plain prose without Markdown syntax.
 * @returns Prose with currency, powers, simple fractions, and symbols spelled out.
 */
export function spokenProse(text: string): string {
  return proseInWords(text, {
    power: (exponent) => spokenMath(`{}^{${exponent}}`),
  })
}

/**
 * Ends a spoken block with punctuation so the speech model pauses before the next block.
 * @param text One heading, paragraph line, list item, or table row.
 * @returns The text with terminal punctuation, or an empty string when there is nothing to say.
 */
function sentence(text: string): string {
  const trimmed = text
    .replace(/\s+/g, " ")
    // Formulas end in pauses, which must not leave stray commas before the sentence punctuation.
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/,+([.;:!?])/g, "$1")
    .replace(/,{2,}/g, ",")
    .replace(/^[\s,]+|[\s,]+$/g, "")
  if (!trimmed || !/[\p{L}\p{N}]/u.test(trimmed)) return ""
  return /[.!?:;…]["'”’)]*$/.test(trimmed) ? trimmed : `${trimmed}.`
}

/**
 * Collects spoken text from inline tokens. Line breaks stay as newlines so each line becomes a sentence.
 * @param tokens Inline Marked tokens.
 * @returns Spoken text for the run.
 */
function inlineText(tokens: readonly Token[]): string {
  return tokens
    .map((token) => {
      switch (token.type) {
        case "math":
          return ` ${spokenMath((token as unknown as { text: string }).text)} `
        case "br":
          return "\n"
        case "codespan":
          return markdownText(token.text)
        case "image":
        case "html":
          return ""
        default:
          if ("tokens" in token && token.tokens) return inlineText(token.tokens)
          if ("text" in token && typeof token.text === "string")
            return spokenProse(markdownText(token.text))
          return ""
      }
    })
    .join("")
}

/**
 * Turns inline content into sentences, splitting at hard line breaks.
 * @param tokens Inline Marked tokens for one block.
 * @returns One sentence per non-empty line.
 */
function inlineSentences(tokens: readonly Token[]): string[] {
  return inlineText(tokens).split("\n").map(sentence).filter(Boolean)
}

/**
 * Collects spoken sentences from block tokens in reading order.
 * @param tokens Block-level Marked tokens.
 * @returns Sentences for headings, paragraphs, list items, quotes, tables, and display formulas.
 */
function blockSentences(tokens: readonly Token[]): string[] {
  return tokens.flatMap((token): string[] => {
    switch (token.type) {
      case "code":
      case "space":
      case "hr":
      case "html":
      case "image":
        return []
      case "math":
        return [
          sentence(spokenMath((token as unknown as { text: string }).text)),
        ]
      case "list":
        return (token as Tokens.List).items.flatMap((item) =>
          blockSentences(item.tokens)
        )
      case "table": {
        const table = token as Tokens.Table
        // Each row reads as one sentence with its cells separated by short pauses.
        return [table.header, ...table.rows]
          .map((row) =>
            sentence(
              row
                .map((cell) =>
                  inlineText(cell.tokens).replace(/\s+/g, " ").trim()
                )
                .filter(Boolean)
                .join(", ")
            )
          )
          .filter(Boolean)
      }
      case "blockquote":
        return blockSentences((token as Tokens.Blockquote).tokens)
      default:
        if ("tokens" in token && token.tokens) {
          // Tight list items wrap inline content in a block-level text token.
          const nested = token.tokens
          return nested.some((child) =>
            ["paragraph", "list", "code", "heading", "blockquote"].includes(
              child.type
            )
          )
            ? blockSentences(nested)
            : inlineSentences(nested)
        }
        if ("text" in token && typeof token.text === "string")
          return [sentence(spokenProse(markdownText(token.text)))].filter(
            Boolean
          )
        return []
    }
  })
}

/**
 * Converts a Markdown reply or lesson into the text read aloud.
 * @param markdown Reply or lesson Markdown, which may contain TeX formulas and fenced blocks.
 * @returns One sentence per line, each ending in punctuation; empty when nothing is speakable.
 */
export function spokenMarkdownText(markdown: string): string {
  return blockSentences(parseMarkdown(markdown, { math: true }))
    .map((line) => spokenAudioText(line))
    .filter(Boolean)
    .join("\n")
}
