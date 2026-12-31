"use client"

/**
 * One marked question in a list of results: its number, topic and mark, opening
 * to the question, the learner's answer and the right one. Exams
 * list their questions this way.
 */

import type { ReactNode } from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { ArrowDownIcon } from "@/components/ui/icon"
import { cn } from "@/lib/utils"

/** How a mark is coloured; the words always say it too. */
export type ResultTone = "good" | "partial" | "bad" | "neutral"

/** Text colour for each tone. */
const toneClass: Record<ResultTone, string> = {
  good: "text-success",
  partial: "text-warning",
  bad: "text-destructive",
  neutral: "text-muted-foreground",
}

/**
 * Renders the row as a list item.
 * @param mark Such as "Correct" or "1 of 2".
 * @param onAsk Opens Ask Blitz about this question; leaves the button out when not given.
 * @param children The question and its answers, shown while the row is open.
 */
export function QuestionResult({
  id,
  number,
  topic,
  mark,
  tone,
  open,
  onOpenChange,
  onAsk,
  children,
}: {
  /** The row's `id` on the page, for finding it there. */
  id?: string
  /** Its place in the list, or the number printed on the paper, such as "2b". */
  number: number | string
  topic: string
  mark: string
  tone: ResultTone
  /** Whether the question and its answers show under the row. */
  open: boolean
  onOpenChange: (open: boolean) => void
  onAsk?: (trigger: HTMLElement) => void
  children: ReactNode
}) {
  return (
    // Jumped to from the header, which covers the top of the page unless the page scrolls beneath it.
    <li id={id} className="scroll-mt-[calc(var(--window-strip)+5rem)] lg:scroll-mt-4">
      <Collapsible open={open} onOpenChange={onOpenChange}>
        <CollapsibleTrigger className="group flex min-h-15 w-full items-center gap-3 rounded-lg py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-6 shrink-0 text-[17px] text-muted-foreground tabular-nums">{number}</span>
          <span className="min-w-0 flex-1 text-[17px] leading-snug font-medium break-words">{topic}</span>
          <span className={cn("shrink-0 text-[15px] tabular-nums", toneClass[tone])}>{mark}</span>
          <ArrowDownIcon
            size={18}
            aria-hidden="true"
            className="shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="pb-6 md:pl-9">
          {children}
          {onAsk ? (
            <Button
              variant="secondary"
              size="pill-sm"
              className="mt-4"
              aria-label={`Ask Blitz about question ${number}`}
              onClick={(event) => onAsk(event.currentTarget)}
            >
              <BlitzLogo mono size={16} className="size-4 text-brand" />
              Ask Blitz
            </Button>
          ) : null}
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}
