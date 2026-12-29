/**
 * Turns the Markdown of lessons, chats, cards and files into the plain line of
 * words a search result shows, with formulas as readable text. The server uses
 * it before cutting a passage, so a result never shows raw Markdown or LaTeX.
 */

import { INTERACTIVE_BLOCK_LANGUAGES } from "./interactive-blocks.ts"
import { inlineMathToText, mathToText } from "./math-text.ts"

/** Fenced blocks whose contents are for the app to draw or act on, not to read. */
const DRAWN_BLOCKS = new Set<string>([
  ...INTERACTIVE_BLOCK_LANGUAGES,
  "outline",
  "section",
  "precheck",
  "plan",
  "mermaid",
])

/**
 * Takes out fenced blocks in some languages.
 * @param fences Whether the others keep the lines that open and close them.
 */
function withoutBlocks(markdown: string, languages: ReadonlySet<string>, fences = false): string {
  const lines: string[] = []
  let fence: { mark: string; dropped: boolean } | null = null
  for (const line of markdown.split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})[ \t]*([\w-]*)/.exec(line)
    if (fence) {
      const { dropped } = fence
      const closes = mark && !mark[2] && mark[1][0] === fence.mark[0] && mark[1].length >= fence.mark.length
      if (closes) fence = null
      if (!dropped && (fences || !closes)) lines.push(line)
      continue
    }
    if (mark) fence = { mark: mark[1], dropped: languages.has(mark[2].toLowerCase()) }
    if (!fence || (fences && !fence.dropped)) lines.push(line)
  }
  return lines.join("\n")
}

/** Blocks to use rather than read: they save answers, send questions or run. */
const USED_BLOCKS = new Set<string>(["quiz", "followups", "viz", "lab", "outline", "section", "precheck", "plan"])

/** Takes out what only works in a lesson or chat, leaving the Markdown a preview draws. */
export function previewMarkdown(markdown: string): string {
  return withoutBlocks(markdown, USED_BLOCKS, true).trim()
}

/** Reads Markdown as one line of plain words. */
export function readableText(markdown: string): string {
  const text = withoutBlocks(markdown, DRAWN_BLOCKS)
    .replace(/\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]/g, (_, dollars?: string, brackets?: string) =>
      ` ${mathToText(dollars ?? brackets ?? "")} `
    )
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?[a-z][^>\n]*>/gi, " ")
    .replace(/!?\[([^\]]*)\]\([^)\n]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>+|[-*+•]|\d+[.)])\s+/gm, "")
    .replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*$/gm, "")
    .replace(/\s*\|\s*/g, " ")
  return inlineMathToText(text)
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\p{L}\p{N}*])/gu, "$1")
    .replace(/`+([^`]*)`+/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
}
