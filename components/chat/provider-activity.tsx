"use client"

/** Renders one compact, bounded provider tool activity row for thought traces without exposing raw tool payloads. */
import { useState } from "react"

import { DrawnMark } from "@/components/motion/drawn-mark"
import type { ProviderActivityEvent } from "@/lib/provider-activity"
import { cn } from "@/lib/utils"

/** What a step is, and the file or command it is about when it has one. */
export function ProviderActivityName({
  event,
  className,
}: {
  event: ProviderActivityEvent
  /** Classes for the file or command. */
  className?: string
}) {
  return (
    <>
      <span className="font-medium text-foreground/85">{event.title}</span>
      {event.detail ? (
        <code
          className={cn(
            "rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] text-foreground/75",
            className
          )}
          title={event.detail}
        >
          {event.detail}
        </code>
      ) : null}
    </>
  )
}

/** Renders a single tool execution row with status icon, action title, and code pill detail. */
export function ProviderActivityRow({
  event,
}: {
  event: ProviderActivityEvent
}) {
  // A step seen running ticks itself off. One that had already ended is just ticked.
  const [seenRunning] = useState(event.status === "running")
  return (
    <div className="flex min-w-0 items-start gap-2 py-1">
      <span
        className={cn(
          "mt-1 flex size-3 shrink-0 items-center justify-center",
          event.status === "failed"
            ? "text-destructive"
            : event.status === "running"
              ? "text-brand"
              : "text-muted-foreground"
        )}
        aria-hidden="true"
      >
        {event.status === "running" ? (
          <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" />
        ) : (
          <DrawnMark kind={event.status === "failed" ? "cross" : "tick"} still={!seenRunning} />
        )}
      </span>
      <span className="sr-only">{event.status}: </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <ProviderActivityName event={event} className="break-all" />
        </div>
      </div>
    </div>
  )
}
