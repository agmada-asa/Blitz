/**
 * Reads the questions and recaps out of a question bank reply while it is still
 * being written, so each question can be saved and practised before the turn
 * ends (`lib/server/question-bank.ts`). Validation stays in `lib/practice.ts`;
 * this only finds where each element of one of the reply's arrays ends.
 *
 * It is a preview of the final parse, not a replacement: a reply it cannot
 * follow simply yields nothing, and `parseQuestionBank` still reads the whole
 * reply at the end.
 */

import { repairJsonEscapes } from "./practice.ts"

/** Parses one array element as the final parse would, or null when it is not JSON. */
function parseElement(source: string): unknown {
  try {
    return JSON.parse(repairJsonEscapes(source))
  } catch {
    return null
  }
}

/**
 * Creates a reader for one reply. Feed it the text deltas in order; each call
 * returns the elements of the `list` array completed by that delta, each exactly once
 * and in order. An element that is not valid JSON is returned as null so later
 * elements keep their position in the array.
 *
 * Text before the object, a code fence included, is skipped. Only the first
 * such array of the reply is read. Every character is looked at once (a brace in
 * prose costs one more), so the work grows with the reply's length however it is
 * split.
 * @param list The key of the array to read in the reply's object.
 */
export function createBankArrayReader(
  list: "questions" | "recaps" = "questions"
): (delta: string) => unknown[] {
  /** Open objects and arrays; 0 while looking for the reply's object. */
  let depth = 0
  let inString = false
  let escaped = false
  /** Just after the opening brace, which in JSON is followed by a key or `}`. */
  let opening = false
  /** The string being read directly in the reply's object, cut off once too long to be the key. */
  let name = ""
  /** The key whose value comes next in the reply's object. */
  let key = ""
  let inArray = false
  let done = false
  /** Earlier deltas' share of the element being read. */
  let parts: string[] = []
  /** Whether an element is being read, and whether it is a bare value such as `null`. */
  let element: "none" | "value" | "bare" = "none"

  return (delta) => {
    const found: unknown[] = []
    /** Where the current element starts within this delta. */
    let from = 0

    /** Completes the element ending just before `end`. */
    const finish = (end: number) => {
      parts.push(delta.slice(from, end))
      found.push(parseElement(parts.join("")))
      parts = []
      element = "none"
    }

    /** Gives up on the current object and looks for the next one. */
    const abandon = () => {
      depth = 0
      inString = false
      escaped = false
      key = ""
    }

    for (let at = 0; at < delta.length && !done; at += 1) {
      const char = delta[at]!
      if (depth === 0) {
        if (char === "{") {
          depth = 1
          opening = true
        }
        continue
      }
      if (inString) {
        if (escaped) escaped = false
        else if (char === "\\") escaped = true
        else if (char === '"') {
          inString = false
          if (inArray && depth === 2) finish(at + 1)
        } else if (!inArray && (char === "\n" || char === "\r")) {
          // No JSON string holds a line break: this was prose, not the reply.
          abandon()
        } else if (depth === 1 && name.length <= "questions".length) name += char
        continue
      }
      const space = char === " " || char === "\n" || char === "\r" || char === "\t"
      if (opening && !space) {
        opening = false
        if (char !== '"' && char !== "}") {
          abandon()
          // Look at this character again: it may open the real object.
          at -= 1
          continue
        }
      }
      // Backticks only appear inside JSON strings, so this is a code fence.
      if (char === "`" && !inArray) {
        abandon()
        continue
      }
      if (inArray && depth === 2) {
        if (element === "bare" && (char === "," || char === "]" || space)) finish(at)
        if (char === "]") {
          done = true
          continue
        }
        if (char === "," || space) continue
        if (element === "none") {
          element = char === "{" || char === "[" || char === '"' ? "value" : "bare"
          from = at
        }
      }
      if (char === '"') {
        inString = true
        if (depth === 1) name = ""
      } else if (char === "{" || char === "[") {
        if (depth === 1 && char === "[" && key === list) inArray = true
        if (depth === 1) key = ""
        depth += 1
      } else if (char === "}" || char === "]") {
        depth -= 1
        if (inArray && depth === 2 && element === "value") finish(at + 1)
      } else if (depth === 1 && char === ":") key = name
      else if (depth === 1 && char === ",") key = ""
    }
    if (element !== "none") parts.push(delta.slice(from))
    return found
  }
}
