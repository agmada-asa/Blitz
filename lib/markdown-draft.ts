/**
 * Finds the Markdown in a message that is still being written, so the text
 * field can show it as formatting in place.
 *
 * The finished message is drawn by `components/ui/markdown.tsx`, which builds
 * headings, lists and formulas. A field can't: every character has to stay
 * where it was typed. So this gives each stretch of the text its styles and
 * changes none of it. What starts a line is read here; everything within a
 * line goes through the same parser as the finished message, so what looks
 * bold while it is typed is bold once it is sent.
 */

import type { Token } from "marked"

import { markdownHref, mathBlockAt, parseInlineMarkdown, type MathToken } from "./markdown.ts"

/** What a stretch of a draft is part of. It can be several, such as bold inside a link. */
export type DraftStyle =
  /** Markdown's own symbols, which the sent message doesn't show. */
  | "mark"
  | "strong"
  | "em"
  | "strike"
  | "code"
  | "link"
  | "math"
  | "heading"
  | "quote"
  /** What starts a list item: `-`, `1.` and a task's box. */
  | "bullet"

/** A stretch of a draft from `start` up to `end`, whose characters share their styles. Plain text has none. */
export type DraftRun = { start: number; end: number; styles: readonly DraftStyle[] }

/** A heading's symbols. */
const HEADING = /^[ \t]*#{1,6}[ \t]+/
/** A quoted line's symbol. */
const QUOTE = /^[ \t]*>[ \t]?/
/** A list item's marker, its number, and the box of a task. */
const ITEM = /^([ \t]*)((?:[-*+]|(\d{1,9})[.)])[ \t]+)(\[[ xX]\](?=[ \t]))?/
/** A line drawn across the message. */
const RULE = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/
/** The start of a block of code. Backticks later in the line make it a code span instead. */
const FENCE = /^[ \t]*(`{3,}(?=[^`]*$)|~{3,})/

/** How much further in than the text around it a line has to be to count as code. */
const CODE_INDENT = 4

/** How far in a line starts, with a tab as four spaces. */
export function indentOf(line: string): number {
  return /^[ \t]*/.exec(line)![0].replace(/\t/g, "    ").length
}

/**
 * How far after the start of its marker a list item's text starts, which is
 * how far in a line has to be to belong to the item.
 *
 * @param marker - The marker alone, such as `-` or `10.`.
 * @param space - What is between it and the text. The parser counts a tab here as three spaces.
 */
export function itemWidth(marker: string, space: string): number {
  const gap = space.replace(/\t/g, "   ").length
  // Text far from its marker is code, which starts one space after it.
  return marker.length + (gap > CODE_INDENT ? 1 : gap)
}

/**
 * Splits a draft into styled stretches.
 *
 * @param mentions - What it may mention with `@`, whose names are kept from being read as Markdown.
 * @returns Every character of the text once, in order.
 */
export function draftRuns(text: string, mentions: readonly { label: string }[] = []): DraftRun[] {
  const runs: DraftRun[] = []
  let at = 0

  /** Gives the next characters these styles. */
  const emit = (length: number, styles: readonly DraftStyle[]): void => {
    if (length <= 0) return
    const last = runs.at(-1)
    if (last && last.styles.join() === styles.join()) last.end += length
    else runs.push({ start: at, end: at + length, styles })
    at += length
  }

  /** Passes the line break after a line, which the last line doesn't have. */
  const lineBreak = (): void => emit(Math.min(1, text.length - at), [])

  /** Styles what is between two symbols, and the symbols. */
  const wrapped = (raw: string, open: number, close: number, styles: readonly DraftStyle[]): void => {
    emit(open, [...styles, "mark"])
    emit(raw.length - open - close, styles)
    emit(close, [...styles, "mark"])
  }

  /** Styles a formula. One on lines of its own also has the space around it. */
  const formula = ({ raw }: MathToken, styles: readonly DraftStyle[]): void => {
    const lead = raw.length - raw.trimStart().length
    const body = raw.trim()
    const delimiter = /^\$(?!\$)/.test(body) ? 1 : 2
    emit(lead, styles)
    wrapped(body, delimiter, delimiter, [...styles, "math"])
    emit(raw.length - lead - body.length, styles)
  }

  /** Styles parsed text. When the parser rewrote its source, the symbols can't be placed, so it is left as one. */
  const inline = (source: string, tokens: readonly Token[], styles: readonly DraftStyle[]): void => {
    if (tokens.map(({ raw }) => raw).join("") !== source) return emit(source.length, styles)
    for (const token of tokens) {
      const { raw } = token
      switch (token.type) {
        case "strong":
        case "em":
        case "del": {
          const symbols = (raw.length - token.text.length) / 2
          const inside: DraftStyle[] = [...styles, token.type === "del" ? "strike" : token.type]
          emit(symbols, [...inside, "mark"])
          inline(token.text, token.tokens ?? [], inside)
          emit(symbols, [...inside, "mark"])
          break
        }
        case "link":
        case "image": {
          // An address the sent message won't open isn't shown as a link here either.
          const inside: readonly DraftStyle[] = markdownHref(token.href) ? [...styles, "link"] : styles
          const open = raw.startsWith("![") ? 2 : /^[[<]/.test(raw) ? 1 : 0
          if (!raw.startsWith(token.text, open)) {
            emit(raw.length, inside)
            break
          }
          emit(open, [...inside, "mark"])
          inline(token.text, token.tokens ?? [], inside)
          emit(raw.length - open - token.text.length, [...inside, "mark"])
          break
        }
        case "codespan": {
          const ticks = /^`+/.exec(raw)?.[0].length ?? 0
          wrapped(raw, ticks, ticks, [...styles, "code"])
          break
        }
        case "math":
          formula(token as MathToken, styles)
          break
        case "escape":
          emit(1, [...styles, "mark"])
          emit(raw.length - 1, styles)
          break
        default:
          emit(raw.length, styles)
      }
    }
  }

  /** The line that starts at a position, without its line break. */
  const lineAt = (start: number): string => {
    const end = text.indexOf("\n", start)
    return text.slice(start, end < 0 ? text.length : end)
  }

  /** Where the text of each open list item starts, the outermost first. */
  let items: number[] = []
  /** Whether the last line was text, which the next one can carry on, and whether that was a quote's. */
  let paragraph = false
  let quoted = false

  /** How much further in a line starts than the item it would be inside, or than the message. */
  const depthOf = (line: string): number => {
    const indent = indentOf(line)
    return indent - (items.findLast((column) => column <= indent) ?? 0)
  }

  /** Reads the list marker a line starts with, if it can start an item there. */
  const itemOf = (line: string): RegExpExecArray | null => {
    const item = ITEM.exec(line)
    if (!item || depthOf(line) >= CODE_INDENT) return null
    // Only a 1 can start a list right under a line of text, so "2024. A good year" there is prose.
    return paragraph && !quoted && !items.length && item[3] && Number(item[3]) !== 1 ? null : item
  }

  /** Reads a formula that has the line from a position to itself. */
  const blockAt = (start: number): MathToken | undefined =>
    mathBlockAt(text.slice(start).replace(/^[ \t]+/, ""))

  /** Whether a line starts something of its own, so it can't carry on the text above it. */
  const opens = (line: string, start: number): boolean =>
    depthOf(line) < CODE_INDENT &&
    (QUOTE.test(line) || HEADING.test(line) || FENCE.test(line) || RULE.test(line) || Boolean(blockAt(start)))

  while (at < text.length) {
    let line = lineAt(at)
    if (!line.trim()) {
      emit(line.length, [])
      lineBreak()
      paragraph = false
      continue
    }
    const first = RULE.test(line) ? null : itemOf(line)
    if (!first) {
      // Lines that carry text on are read with it, so this one is only in the items it is indented for.
      const indent = indentOf(line)
      items = items.filter((column) => column <= indent)
      if (!paragraph && depthOf(line) >= CODE_INDENT) {
        emit(line.length, ["code"])
        lineBreak()
        continue
      }
    }

    // What the line starts with, such as a quote with a list in it.
    let styles: DraftStyle[] = []
    let item = first
    quoted = false
    while (!RULE.test(line)) {
      const quote = QUOTE.exec(line)
      if (quote) {
        emit(quote[0].length, ["quote", "mark"])
        styles = ["quote"]
        quoted = true
      } else if (item) {
        const marker = item[2].trimEnd()
        const space = item[2].slice(marker.length)
        emit(item[1].length, styles)
        emit(marker.length, [...styles, "bullet"])
        emit(space.length, styles)
        emit(item[4]?.length ?? 0, [...styles, "bullet"])
        if (!quoted) {
          const column = (item === first ? 0 : (items.at(-1) ?? 0)) + indentOf(item[1])
          items = [...items.filter((open) => open <= column), column + itemWidth(marker, space)]
        }
      } else break
      line = lineAt(at)
      item = ITEM.exec(line)
    }

    const fence = FENCE.exec(line)
    const block = quoted ? undefined : blockAt(at)
    const heading = HEADING.exec(line)
    if (fence) {
      emit(line.length, [...styles, "mark"])
      const closing = new RegExp(`^[ \\t]*${fence[1][0]}{${fence[1].length},}[ \\t]*$`)
      while (at < text.length) {
        const next = lineAt(at + 1)
        const quote = quoted ? QUOTE.exec(next)?.[0] : ""
        // Code ends with the quote or the list item it is in.
        if (quote === undefined || (!quoted && next.trim() && indentOf(next) < (items.at(-1) ?? 0))) break
        lineBreak()
        emit(quote.length, [...styles, "mark"])
        const code = next.slice(quote.length)
        const closed = closing.test(code) && (quoted || depthOf(code) < CODE_INDENT)
        emit(code.length, [...styles, closed ? "mark" : "code"])
        if (closed) break
      }
    } else if (block) {
      emit(line.length - line.trimStart().length, styles)
      formula(block, styles)
      paragraph = false
      // It has taken its own line break.
      continue
    } else if (RULE.test(line)) {
      emit(line.length, [...styles, "mark"])
    } else if (heading) {
      emit(heading[0].length, [...styles, "heading", "mark"])
      const rest = lineAt(at)
      inline(rest, parseInlineMarkdown(rest, mentions), [...styles, "heading"])
    } else {
      // Emphasis can run over a line break, so the lines that carry this one on are read with it.
      paragraph = true
      let end = at + line.length
      while (end < text.length) {
        const next = lineAt(end + 1)
        if (!next.trim() || opens(next, end + 1) || itemOf(next)) break
        end += 1 + next.length
      }
      const source = text.slice(at, end)
      inline(source, parseInlineMarkdown(source, mentions), styles)
      lineBreak()
      continue
    }
    paragraph = false
    lineBreak()
  }
  return runs
}

/** A message's lines without Markdown's symbols, leaving out lines that have nothing else, or only a list's marker. */
export function draftLines(text: string, mentions: readonly { label: string }[] = []): string[] {
  const kept = draftRuns(text, mentions).filter(({ styles }) => !styles.includes("mark"))
  /** Puts stretches together again, split into lines. No marker has a line break, so leaving them out keeps the lines. */
  const linesOf = (runs: readonly DraftRun[]): string[] =>
    runs
      .map(({ start, end }) => text.slice(start, end))
      .join("")
      .split("\n")
  const words = linesOf(kept.filter(({ styles }) => !styles.includes("bullet")))
  return linesOf(kept)
    .filter((_, index) => words[index].trim())
    .map((line) => line.replace(/\s+/g, " ").trim())
}

/** A message on one line without Markdown's symbols, for places too small to show its formatting. */
export function draftInWords(text: string, mentions: readonly { label: string }[] = []): string {
  return draftLines(text, mentions).join(" ")
}
