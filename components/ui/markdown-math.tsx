"use client"

/** Displays generated formulas with local KaTeX, retaining readable source when syntax is invalid. */
import { useMemo } from "react"
import katex from "katex"

import { cn } from "@/lib/utils"

/**
 * Renders accessible math without trusted HTML commands or shared mutable macro definitions.
 *
 * @param props.display - Sets it at full size on a line of its own.
 * @param props.inline - Draws it with elements that can sit in a paragraph.
 * @param props.within - Whether it is inside a button or a heading, where it lines up with
 *   the text and can't take the keyboard itself.
 */
export function MarkdownMath({
  text,
  display = false,
  inline = false,
  within = false,
}: {
  text: string
  display?: boolean
  inline?: boolean
  within?: boolean
}) {
  const markup = useMemo(() => {
    try {
      return katex.renderToString(text, {
        displayMode: display,
        output: "htmlAndMathml",
        throwOnError: true,
        trust: false,
        strict: "ignore",
        maxSize: 20,
        maxExpand: 1000,
      })
    } catch {
      return undefined
    }
  }, [text, display])

  const Element = display && !inline ? "div" : "span"
  return markup ? (
    <Element
      className={cn(
        "markdown-math",
        display && "markdown-math-display",
        display && within && "markdown-math-within"
      )}
      // KaTeX escapes formula input and blocks HTML/URL commands with trust: false.
      dangerouslySetInnerHTML={{ __html: markup }}
      tabIndex={display && !within ? 0 : undefined}
    />
  ) : (
    <Element
      className="markdown-math-fallback"
      title="This formula could not be rendered"
    >
      <code>{text}</code>
    </Element>
  )
}
