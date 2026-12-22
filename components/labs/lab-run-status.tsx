"use client"

/** Says in words what Blitz is doing to a lab, wherever a run is shown. */
import { LoadingIcon } from "@/components/ui/icon"
import { ElapsedTime } from "@/components/ui/elapsed-time"
import { labRunStopped } from "@/lib/labs/lab"

/** A run as `labs.list` and `labs.get` return it. */
export type LabRunState = {
  kind: "create" | "change" | "fix"
  status: "writing" | "checking" | "failed"
  repairs: number
  error: string | null
  startedAt: number
  updatedAt: number
}

/** Returns why a run failed, or null while it is going. */
export function labRunError(run: LabRunState | null, now: number): string | null {
  if (!run) return null
  if (run.status === "failed") return run.error ?? "The lab could not be made. Try again."
  return labRunStopped(run, now) ? "This stopped before it finished. Try again." : null
}

/** Names the stage a run is at. */
function stage(run: LabRunState): string {
  if (run.status === "checking") return "Trying it out"
  if (run.repairs) return "Fixing what didn't work"
  return { create: "Making the lab", change: "Changing the lab", fix: "Fixing the lab" }[run.kind]
}

/** Shows the stage and how long the run has taken. */
export function LabRunStatus({ run }: { run: LabRunState }) {
  return (
    <span role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <LoadingIcon aria-hidden="true" className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
      <span>
        {stage(run)}… <ElapsedTime since={run.startedAt} />
      </span>
    </span>
  )
}
