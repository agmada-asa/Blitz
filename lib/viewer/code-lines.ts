/**
 * Cuts coloured code into lines, so each can have its number beside it. A
 * comment or a string can run over several lines, and its colour has to start
 * again on each of them.
 */

/** Longest code that is coloured, in characters. Anything longer is shown plain. */
export const MAX_COLOURED = 300_000

/**
 * Splits highlighted markup at its line breaks.
 * @param markup Escaped HTML with only `<span class="…">` in it, as `highlightCode` returns.
 * @returns Each line's markup, with every span it is inside opened and closed again.
 */
export function codeLines(markup: string): string[] {
  const open: string[] = []
  return markup.replace(/\n$/, "").split("\n").map((line) => {
    const before = open.join("")
    for (const [tag] of line.matchAll(/<span [^>]*>|<\/span>/g))
      if (tag === "</span>") open.pop()
      else open.push(tag)
    return before + line + "</span>".repeat(open.length)
  })
}
