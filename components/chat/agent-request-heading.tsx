"use client"

/** The top of a card that waits for the learner's answer: what is asked, and the time left to answer it. */

import type { AgentRequest } from "@/lib/agent-request"
import { cn } from "@/lib/utils"

/** Returns the time left on a request's lease, such as "4:51". */
export function remainingTime(expiresAt: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1_000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

/**
 * Titles a waiting request.
 *
 * @param props.remaining - The time left, shown until the request has expired.
 */
export function AgentRequestHeading({
  request,
  expired,
  remaining,
}: {
  request: AgentRequest
  expired: boolean
  remaining: string
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-foreground">
          {request.title}
        </h2>
        {request.prompt ? (
          <p className="mt-1 text-sm leading-5 text-muted-foreground">
            {request.prompt}
          </p>
        ) : null}
      </div>
      <span
        className={cn(
          "shrink-0 text-xs text-muted-foreground tabular-nums",
          expired && "text-destructive"
        )}
      >
        {expired ? "Expired" : remaining}
      </span>
    </div>
  )
}
