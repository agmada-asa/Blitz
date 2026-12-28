/**
 * Keeps a Markdown list going while it is typed in a plain text field: a new
 * line starts the next item, and Tab moves an item in and out.
 *
 * Text and a cursor go in and come out, with no field involved, so all of it
 * can be tested on its own. `components/chat/markdown-field.tsx` applies the
 * result. Items are indented to where the text above them starts, since that
 * is what puts one list inside another once the message is drawn.
 */

import { draftRuns, indentOf } from "./markdown-draft.ts"

/** The text after an edit, and where its cursor goes. */
export type TextEdit = { text: string; cursor: number }

/** A list item: its indent, marker, number and delimiter, the space after, and a task's box. */
const ITEM = /^([ \t]*)([-*+]|(\d{1,9})([.)]))([ \t]+)(\[[ xX]\][ \t]+)?/

/** Starts a line further in, or further out. */
const reindent = (line: string, by: number): string => {
  const indent = Math.max(0, indentOf(line) + by)
  return " ".repeat(indent) + line.trimStart()
}

/** The list item a cursor is in, or nothing when its line isn't one or is part of some code or a formula. */
function itemAt(text: string, cursor: number) {
  const start = text.lastIndexOf("\n", cursor - 1) + 1
  const end = text.indexOf("\n", cursor)
  const line = text.slice(start, end < 0 ? text.length : end)
  const item = ITEM.exec(line)
  if (!item) return undefined
  const marker = start + item[1].length
  const run = draftRuns(text).find((found) => found.start <= marker && marker < found.end)
  return run?.styles.includes("bullet") ? { start, line, item } : undefined
}

/**
 * Counts on through the numbered items of one list, changing the lines in place.
 *
 * @param from - The first line to look at.
 * @param next - The number the first of them gets.
 */
function renumber(lines: string[], from: number, indent: number, delimiter: string, next: number): void {
  let number = next
  /** How much wider the last number became, which moves what is inside its item. */
  let wider = 0
  /** Whether there has been a blank line. What is inside an item goes on after one, but its list may be another. */
  let apart = false
  for (let index = from; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line.trim()) {
      apart = true
      continue
    }
    if (indentOf(line) > indent) {
      if (wider) lines[index] = reindent(line, wider)
      continue
    }
    const item = ITEM.exec(line)
    if (apart || !item || indentOf(line) < indent || item[4] !== delimiter) return
    lines[index] = `${item[1]}${number}${delimiter}${line.slice(item[1].length + item[2].length)}`
    wider = String(number).length - item[3].length
    number += 1
  }
}

/** Finds the nearest item above a line that starts no further in than `indent`, in the same list. */
function itemAbove(lines: readonly string[], index: number, indent: number) {
  for (let above = index - 1; above >= 0; above -= 1) {
    const line = lines[above]
    if (!line.trim() || indentOf(line) > indent) continue
    const item = ITEM.exec(line)
    return item ? { indent: indentOf(line), item } : undefined
  }
  return undefined
}

/**
 * Starts a new line in a list.
 *
 * The next item gets the same marker, or the next number, and what is after
 * the cursor. An item with nothing in it ends the list instead, one level at a
 * time, and leaves a blank line after it.
 *
 * @returns Nothing when it should be an ordinary new line: outside a list, or with the cursor in the marker.
 */
export function continueList(text: string, cursor: number): TextEdit | undefined {
  const found = itemAt(text, cursor)
  if (!found) return undefined
  const { start, line, item } = found
  const [prefix, indent, marker, number, delimiter, space, box] = item
  if (cursor - start < (box ? prefix.length : indent.length + marker.length + 1)) return undefined

  if (!line.slice(prefix.length).trim()) {
    const outer = shiftItem(text, cursor, "out")
    if (outer) return outer
    // Right under an item, what is typed next would still be part of it.
    const gap = /\S[^\n]*\n$/.test(text.slice(0, start)) ? "\n" : ""
    return {
      text: text.slice(0, start) + gap + text.slice(start + line.length),
      cursor: start + gap.length,
    }
  }

  const next = `${indent}${number ? `${Number(number) + 1}${delimiter}` : marker}${space}${box ? `[ ]${box.slice(3)}` : ""}`
  const before = `${text.slice(0, cursor)}\n${next}`
  const lines = (before + text.slice(cursor)).split("\n")
  if (number) renumber(lines, before.split("\n").length, indentOf(line), delimiter, Number(number) + 2)
  return { text: lines.join("\n"), cursor: before.length }
}

/**
 * Moves a list item, with everything inside it, into the item above or out of the one it is in.
 *
 * @returns Nothing when it can't move that way, so that Tab can do what it does elsewhere.
 */
export function shiftItem(text: string, cursor: number, way: "in" | "out"): TextEdit | undefined {
  const found = itemAt(text, cursor)
  if (!found) return undefined
  const { start, line, item } = found
  const lines = text.split("\n")
  const index = text.slice(0, start).split("\n").length - 1
  const from = indentOf(line)

  const above = itemAbove(lines, index, way === "in" ? from : from - 1)
  let to = above?.indent ?? 0
  if (way === "in") {
    if (!above) return undefined
    to += above.item[2].length + 1
    // Already inside the item above.
    if (to <= from) return undefined
  } else if (!from) return undefined

  lines[index] = reindent(line, to - from)
  for (let inside = index + 1; inside < lines.length; inside += 1) {
    // A blank line doesn't end an item: what is indented for it after one is still inside it.
    if (!lines[inside].trim()) continue
    if (indentOf(lines[inside]) <= from) break
    lines[inside] = reindent(lines[inside], to - from)
  }
  if (item[3]) {
    const sibling = itemAbove(lines, index, to)
    const number =
      sibling?.indent === to && sibling.item[4] === item[4] ? Number(sibling.item[3]) + 1 : 1
    renumber(lines, index, to, item[4], number)
    // Those left behind close the gap, or start a list of their own inside this item.
    renumber(lines, index + 1, from, item[4], way === "in" ? Number(item[3]) : 1)
  }
  return { text: lines.join("\n"), cursor: Math.max(start, cursor + lines[index].length - line.length) }
}
