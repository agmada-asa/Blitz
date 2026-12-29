"use client"

/**
 * Shows how a reply was worked out. While it is worked on this is one line that
 * rolls from step to step, so nothing below it is pushed around; the reasoning,
 * tool activity and agent requests behind it open on a press, in the order they
 * happened. Finished, the same line says how long it took.
 */

import { useEffect, useMemo, useState } from "react"

import { AgentRequestPanel } from "@/components/chat/agent-request-panel"
import { ProviderActivityName, ProviderActivityRow } from "@/components/chat/provider-activity"
import { Fold } from "@/components/motion/fold"
import { RollingLabel } from "@/components/motion/rolling-label"
import { ArrowRightIcon, LoadingIcon } from "@/components/ui/icon"
import { Markdown } from "@/components/ui/markdown"
import type { AgentRequest } from "@/lib/agent-request"
import type { ProviderActivityEvent } from "@/lib/provider-activity"
import { cn } from "@/lib/utils"

/** Formats elapsed seconds into human-readable duration strings (e.g. "0s", "14s", "2m 43s", "1h 12m"). */
export function formatDuration(seconds: number, isRunning = false): string {
  const totalSeconds = Math.max(0, Math.floor(seconds))
  if (totalSeconds < 1) return isRunning ? "0s" : "<1s"
  if (totalSeconds < 60) return `${totalSeconds}s`
  const minutes = Math.floor(totalSeconds / 60)
  const remSeconds = totalSeconds % 60
  if (totalSeconds < 3600) {
    return remSeconds > 0 ? `${minutes}m ${remSeconds}s` : `${minutes}m`
  }
  const hours = Math.floor(totalSeconds / 3600)
  const remMinutes = Math.floor((totalSeconds % 3600) / 60)
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`
}

/** Props accepted by the ThoughtTrace component. */
export interface ThoughtTraceProps {
  /** Reasoning or commentary text accumulated during the turn. */
  thought?: string | null
  /** Final turn duration in milliseconds, when available from the server. */
  durationMs?: number | null
  /** Message lifecycle status. */
  status?: "running" | "completed" | "failed"
  /** Whether some of the reply has been written. */
  writing?: boolean
  /** Epoch timestamp (ms) when the assistant message was created. */
  startedAt?: number
  /** Provider tool execution events occurring during this turn. */
  events?: readonly ProviderActivityEvent[]
  /** Provider requests (approvals, questions, forms) resolved during this turn. */
  requests?: readonly AgentRequest[]
  /** Additional container classes. */
  className?: string
}

type TimelineItem =
  | { kind: "thought"; id: string; text: string }
  | { kind: "events"; id: string; events: ProviderActivityEvent[] }
  | { kind: "request"; id: string; request: AgentRequest }

/** Renders the expanded trace body: thoughts, grouped tool activity and read-only requests, in order. */
function TimelineBody({ items }: { items: readonly TimelineItem[] }) {
  // Steps added while this is open make room for themselves; the ones it opened with are just there.
  const [atFirst] = useState(
    () => new Set(items.flatMap((item) => (item.kind === "events" ? item.events.map(({ id }) => id) : [])))
  )
  return (
    <div className="mt-2 flex flex-col gap-2.5 border-l-2 border-border/40 pl-3 leading-relaxed text-muted-foreground/80">
      {items.map((item) => {
        if (item.kind === "thought") {
          return (
            <div
              key={item.id}
              className="[&_.chat-markdown]:text-sm [&_.chat-markdown]:leading-relaxed [&_.chat-markdown_p]:text-muted-foreground/80 [&_.chat-markdown_pre]:text-[13px]"
            >
              <Markdown text={item.text} />
            </div>
          )
        }
        if (item.kind === "events") {
          return (
            <ul key={item.id}>
              {item.events.map((event) => (
                <li key={event.id}>
                  <Fold open appear={!atFirst.has(event.id)}>
                    <ProviderActivityRow event={event} />
                  </Fold>
                </li>
              ))}
            </ul>
          )
        }
        return (
          <div key={item.id} className="my-0.5">
            <AgentRequestPanel
              request={item.request}
              readOnly
              className="p-2.5 text-xs"
              onSubmit={() => undefined}
            />
          </div>
        )
      })}
    </div>
  )
}

/** Puts everything that happened in a turn in order, with tool activity in a row grouped together. */
function timelineOf({
  thought,
  events,
  requests,
  startedAt = 0,
}: Pick<ThoughtTraceProps, "thought" | "events" | "requests" | "startedAt">): TimelineItem[] {
  type RawItem =
    | { kind: "thought"; id: string; text: string; timestamp: number }
    | { kind: "event"; id: string; event: ProviderActivityEvent; timestamp: number }
    | { kind: "request"; id: string; request: AgentRequest; timestamp: number }

  const raw: RawItem[] = []
  if (thought?.trim())
    raw.push({ kind: "thought", id: "thought", text: thought.trim(), timestamp: startedAt })
  for (const event of events ?? [])
    raw.push({
      kind: "event",
      id: event.id,
      event,
      timestamp: event.startedAt ?? event.completedAt ?? startedAt + 1,
    })
  for (const request of requests ?? [])
    raw.push({
      kind: "request",
      id: request.id,
      request,
      timestamp: request.createdAt ?? request.completedAt ?? startedAt + 2,
    })
  raw.sort((a, b) => a.timestamp - b.timestamp)

  const items: TimelineItem[] = []
  for (const item of raw) {
    if (item.kind !== "event") {
      items.push(item)
      continue
    }
    const last = items.at(-1)
    if (last?.kind === "events") last.events.push(item.event)
    else items.push({ kind: "events", id: `events-${item.id}`, events: [item.event] })
  }
  return items
}

/**
 * Picks the step the line shows while a reply is worked on.
 * @returns The latest step, or nothing when the reply itself is what is being written.
 */
function currentStep(
  events: readonly ProviderActivityEvent[] | undefined,
  writing: boolean
): ProviderActivityEvent | undefined {
  const running = events?.findLast((event) => event.status === "running")
  return running ?? (writing ? undefined : events?.at(-1))
}

/** Renders the line for an active or finished turn, with everything behind it. */
export function ThoughtTrace({
  thought,
  durationMs,
  status,
  writing = false,
  startedAt,
  events,
  requests,
  className,
}: ThoughtTraceProps) {
  const isRunning = status === "running"
  // Only a line seen at work has anything to put away once it ends.
  const [seenRunning, setSeenRunning] = useState(isRunning)
  if (isRunning && !seenRunning) setSeenRunning(true)
  const [isExpanded, setIsExpanded] = useState(false)
  const [now, setNow] = useState<number>(() => Date.now())

  // Ticks every second while the turn is actively running.
  useEffect(() => {
    if (!isRunning) return
    const interval = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(interval)
  }, [isRunning])

  const timeline = useMemo(
    () => timelineOf({ thought, events, requests, startedAt }),
    [thought, events, requests, startedAt]
  )
  const hasSteps = timeline.length > 0
  // With nothing behind it, the line has nothing left to say once the turn has ended.
  const isWorthKeeping = isRunning || hasSteps
  if (!isWorthKeeping && !seenRunning) return null

  let durationSeconds = 0
  if (typeof durationMs === "number" && durationMs >= 0) {
    durationSeconds = Math.round(durationMs / 1000)
  } else if (isRunning && startedAt) {
    durationSeconds = Math.max(0, Math.floor((now - startedAt) / 1000))
  }
  const duration = formatDuration(durationSeconds, isRunning)
  const step = isRunning ? currentStep(events, writing) : undefined
  const words = isRunning ? (writing ? "Writing" : "Working") : `Worked for ${duration}`

  return (
    <Fold open={isWorthKeeping}>
      <div
        className={cn(
          "mb-3 rounded-lg text-sm",
          seenRunning && "animate-in duration-500 fade-in-0 motion-reduce:animate-none",
          className
        )}
      >
        <button
          type="button"
          onClick={hasSteps ? () => setIsExpanded((open) => !open) : undefined}
          className={cn(
            "flex max-w-full items-center rounded py-0.5 text-left font-medium text-muted-foreground transition-colors select-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none",
            hasSteps ? "cursor-pointer hover:text-foreground" : "cursor-default"
          )}
          aria-expanded={hasSteps ? isExpanded : undefined}
          aria-label={
            !hasSteps
              ? undefined
              : `${isExpanded ? "Collapse" : "Expand"} ${isRunning ? "working activity" : "thought trace"}`
          }
        >
          {seenRunning ? (
            <span
              aria-hidden="true"
              className={cn(
                "flex w-5.5 shrink-0 transition-[width,opacity] duration-240",
                !isRunning && "w-0 opacity-0"
              )}
            >
              <LoadingIcon className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
            </span>
          ) : null}
          <RollingLabel text={step ? `${step.id} ${step.title} ${step.detail ?? ""}` : words}>
            {step ? (
              <span className="flex min-w-0 items-center gap-2">
                <ProviderActivityName event={step} className="min-w-0 truncate" />
              </span>
            ) : (
              words
            )}
          </RollingLabel>
          {seenRunning ? (
            <span
              aria-hidden={!isRunning}
              className={cn(
                "max-w-24 shrink-0 overflow-hidden pl-2 whitespace-nowrap tabular-nums opacity-70 transition-[max-width,padding,opacity] duration-240",
                !isRunning && "max-w-0 pl-0 opacity-0"
              )}
            >
              {duration}
            </span>
          ) : null}
          <ArrowRightIcon
            aria-hidden="true"
            className={cn(
              "ml-1.5 size-3 shrink-0 transition-[rotate,opacity]",
              isExpanded && "rotate-90",
              !hasSteps && "opacity-0"
            )}
          />
        </button>
        <Fold open={isExpanded && hasSteps}>
          <TimelineBody items={timeline} />
        </Fold>
      </div>
    </Fold>
  )
}
