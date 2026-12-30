/**
 * Gives every passage of a file a citation ID that depends only on the file
 * and its text, and writes copies of files with those IDs beside the passages.
 *
 * A chat's agent opens and searches these copies itself, so an ID it copies
 * from one must mean the same passage to the server as it did when the copy
 * was written. A file whose text has changed gets new IDs, so an old one never
 * points at the wrong words.
 */

import type { SourcePassage } from "./citations.ts"

/**
 * Most characters of an attached text saved with its message, where a citation
 * finds them. A longer text can be read past that, but not linked to.
 */
export const MAX_SAVED_ATTACHMENT_CHARACTERS = 48_000

/** Characters in a file's key: 41 bits, for telling apart the files one chat draws on. */
const KEY_LENGTH = 8

/**
 * Makes the key that starts the ID of each of a file's passages.
 *
 * @param identity - What tells the file from others, such as its database ID.
 * @param text - The text its passages are cut from.
 */
export function citationKey(identity: string, text: string): string {
  // Two 32-bit multiplicative hashes (cyrb53), since Convex functions have no synchronous digest.
  let first = 0xdeadbeef
  let second = 0x41c6ce57
  for (const part of [identity, "\n", text])
    for (let index = 0; index < part.length; index += 1) {
      const code = part.charCodeAt(index)
      first = Math.imul(first ^ code, 2654435761)
      second = Math.imul(second ^ code, 1597334677)
    }
  first = Math.imul(first ^ (first >>> 16), 2246822507) ^ Math.imul(second ^ (second >>> 13), 3266489909)
  second = Math.imul(second ^ (second >>> 16), 2246822507) ^ Math.imul(first ^ (first >>> 13), 3266489909)
  const hash = 4294967296 * (2097151 & second) + (first >>> 0)
  return hash.toString(36).padStart(KEY_LENGTH, "0").slice(-KEY_LENGTH)
}

/**
 * Names one passage.
 *
 * @param key - Its file's `citationKey`.
 * @param index - Its place among the passages it was split with.
 * @param chunk - The section of a book it was split from, when it lies past
 *   the part of the book that is kept in one piece.
 */
export function passageId(key: string, index: number, chunk?: number): string {
  return chunk === undefined ? `${key}_${index}` : `${key}_c${chunk}_${index}`
}

/** Reads a passage's name back; undefined for an ID made some other way. */
export function readPassageId(
  id: string
): { key: string; index: number; chunk?: number } | undefined {
  const match = new RegExp(`^([a-z0-9]{${KEY_LENGTH}})_(?:c(\\d{1,7})_)?(\\d{1,7})$`).exec(id)
  if (!match) return undefined
  return {
    key: match[1],
    index: Number(match[3]),
    ...(match[2] === undefined ? {} : { chunk: Number(match[2]) }),
  }
}

/** Finds the citation links in a reply, with an ID a model escaped as Markdown put right. */
export function citedIds(reply: string): Set<string> {
  return new Set(
    Array.from(reply.matchAll(/\]\(citation:((?:[a-zA-Z0-9]|\\?[_-])+)\)/g), (match) =>
      match[1].replaceAll("\\", "")
    )
  )
}

/** Writes passages one after another, each under the link that cites it. */
export function markedText(
  key: string,
  passages: readonly Pick<SourcePassage, "label" | "text">[],
  chunk?: number
): string {
  return passages
    .map(({ label, text }, index) => {
      // Brackets or a backtick in a heading would break the link.
      const name = label.replace(/[[\]`\\\s]+/g, " ").trim() || "Passage"
      return `cite as [${name}](citation:${passageId(key, index, chunk)})\n${text}`
    })
    .join("\n\n")
}
