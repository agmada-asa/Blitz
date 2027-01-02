"use client"

/** Shows writing: Markdown with its formatting, and plain text with its own line breaks. */

import { useRef, type ReactNode } from "react"

import { Markdown } from "@/components/ui/markdown"
import { TextStage, useTextPlace } from "@/components/viewer/text-stage"

/**
 * Scrolls words, and goes to what was cited or searched for in them.
 * @param className How they are set: `viewer-prose` or `viewer-code`.
 */
export function Words({ label, className, children }: { label: string; className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useTextPlace(() => ref.current)
  return (
    <TextStage label={label} className={className}>
      <div ref={ref}>{children}</div>
    </TextStage>
  )
}

/** Shows Markdown with its formatting. */
export function MarkdownView({ text }: { text: string }) {
  return (
    <Words label="Notes" className="viewer-prose">
      <Markdown text={text} />
    </Words>
  )
}

/** Shows text with its own line breaks. */
export function PlainView({ text }: { text: string }) {
  return (
    <Words label="Text" className="viewer-prose">
      <div className="break-words whitespace-pre-wrap">{text}</div>
    </Words>
  )
}
