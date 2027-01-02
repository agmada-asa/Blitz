"use client"

/**
 * Source code in Markdown, coloured by its syntax, and the buttons that copy a
 * code block or a table. `markdown.tsx` decides where each one goes.
 */

import { type ReactNode, useMemo, useState } from "react"
import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { RollingLabel } from "@/components/motion/rolling-label"
import { Button } from "@/components/ui/button"
import { highlightCode } from "@/lib/code-highlight"
import { markdownText } from "@/lib/markdown"

/** Describes a nested syntax token emitted by the highlighter. */
type HighlightNode = {
  className: string
  children: Array<HighlightNode | string>
}

/**
 * Parses Highlight.js spans into nested text nodes, decoding escaped source without injecting HTML.
 * @param markup Escaped markup returned by Highlight.js.
 * @returns Nested syntax nodes with source text decoded for React rendering.
 */
function parseHighlightMarkup(markup: string): Array<HighlightNode | string> {
  const root: HighlightNode = { className: "", children: [] }
  const stack = [root]
  const spanTags = /<span class="([^"]+)">|<\/span>/g
  let offset = 0

  for (const match of markup.matchAll(spanTags)) {
    const index = match.index ?? offset
    if (index > offset)
      stack[stack.length - 1].children.push(
        markdownText(markup.slice(offset, index))
      )

    if (match[0] === "</span>") {
      if (stack.length > 1) stack.pop()
    } else {
      const node: HighlightNode = {
        className: match[1],
        children: [],
      }
      stack[stack.length - 1].children.push(node)
      stack.push(node)
    }
    offset = index + match[0].length
  }

  if (offset < markup.length)
    stack[stack.length - 1].children.push(markdownText(markup.slice(offset)))
  return root.children
}

/**
 * Converts parsed tokens to keyed React spans and preserves all source characters as text.
 * @param nodes Parsed syntax nodes from the highlighter.
 * @param parentKey Stable key prefix for nested spans.
 * @returns React spans and text nodes suitable for rendering inside `code`.
 */
function renderHighlightNodes(
  nodes: Array<HighlightNode | string>,
  parentKey = "token"
): ReactNode[] {
  return nodes.map((node, index) => {
    if (typeof node === "string") return node
    return (
      <span key={`${parentKey}-${index}`} className={node.className}>
        {renderHighlightNodes(node.children, `${parentKey}-${index}`)}
      </span>
    )
  })
}

/**
 * Colours source code by its syntax.
 * @param code Exact fenced source text.
 * @param language Markdown fence language used for highlighting or automatic detection.
 * @returns The coloured code, and the language's name.
 */
function useHighlighted(code: string, language: string): { label: string; nodes: ReactNode } {
  return useMemo(() => {
    const { label, markup } = highlightCode(code, language)
    return { label, nodes: renderHighlightNodes(parseHighlightMarkup(markup)) }
  }, [code, language])
}

/** Draws markup from `highlightCode`, or one line of it. Only its spans become elements, and the rest stays text. */
export function CodeMarkup({ markup }: { markup: string }) {
  return renderHighlightNodes(parseHighlightMarkup(markup))
}

/** Source code coloured by its syntax, for inside a `code` element with a look of its own. */
export function HighlightedCode({ code, language }: { code: string; language: string }) {
  return useHighlighted(code, language).nodes
}

/**
 * Renders source code and its language label; Copy writes the exact source to the clipboard.
 * @param code Exact fenced source text.
 * @param language Markdown fence language used for highlighting or automatic detection.
 * @returns A labeled, syntax-colored code block with a copy action.
 */
export function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false)
  const highlighted = useHighlighted(code, language)

  /**
   * Copies the exact source and briefly confirms success, leaving the action unchanged if clipboard access fails.
   * @returns A promise that settles after clipboard access succeeds or fails.
   */
  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="markdown-code-block group/code">
      <div className="markdown-code-header">
        <span className="markdown-code-language">{highlighted.label}</span>
        <Button
          type="button"
          variant="ghost"
          size="default"
          className="markdown-copy-button"
          onClick={copyCode}
          aria-label={copied ? "Code copied" : "Copy code"}
          title={copied ? "Copied" : "Copy code"}
        >
          <HugeiconsIcon icon={copied ? Tick02Icon : Copy01Icon} size={18} />
          <RollingLabel text={copied ? "Copied" : "Copy"} />
        </Button>
      </div>
      <pre tabIndex={0}>
        <code>{highlighted.nodes}</code>
      </pre>
    </div>
  )
}

/**
 * Renders a copy action that writes a tab-separated Markdown table.
 * @param text Table text with tab-separated cells and newline-separated rows.
 * @returns A button that copies the table and reports successful copying.
 */
export function CopyTableButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)

  /**
   * Copies the supplied table text and briefly confirms success, leaving the action unchanged on clipboard failure.
   * @returns A promise that settles after clipboard access succeeds or fails.
   */
  async function copyTable() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="markdown-table-copy"
      onClick={copyTable}
      aria-label={copied ? "Table copied" : "Copy table"}
    >
      <HugeiconsIcon icon={copied ? Tick02Icon : Copy01Icon} size={13} />
      <RollingLabel text={copied ? "Copied" : "Copy table"} />
    </Button>
  )
}
