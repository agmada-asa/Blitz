"use client"

/**
 * Chooses the project a chat's agent may read and edit. How much it may do
 * there is the chat's access level, chosen beside the model.
 */

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { Id } from "@/convex/_generated/dataModel"

/** Minimal project option used to select the one writable workspace. */
export type ChatAgentProject = { _id: Id<"projects">; title: string }

/** Controlled state and callbacks for the chat agent controls. */
export type ChatAgentControlsProps = {
  /** Prevents changing the working project, such as while a paused reply awaits continuation. */
  disabled?: boolean
  /** Currently selected working project ID. */
  workingProjectId?: Id<"projects">
  /** Available projects for workspace targeting. */
  projects?: ChatAgentProject[]
  /** Receives changes to the working project workspace. */
  onWorkingProjectChange: (value?: Id<"projects">) => void
}

/** The select's value for no project, since an empty one means nothing is chosen yet. */
const NO_PROJECT = "__none__"

/**
 * Renders the working project selector.
 *
 * @param props - Working project state and change callback.
 */
export function ChatAgentControls({
  disabled = false,
  workingProjectId,
  projects = [],
  onWorkingProjectChange,
}: ChatAgentControlsProps) {
  return (
    <Select
      value={workingProjectId ?? NO_PROJECT}
      onValueChange={(value) =>
        onWorkingProjectChange(
          value === NO_PROJECT || !value ? undefined : (value as Id<"projects">)
        )
      }
      disabled={disabled || projects.length === 0}
    >
      <SelectTrigger
        aria-label="Working project"
        className="h-11 rounded-xl border-0 bg-muted px-3.5 text-[15px] dark:bg-muted"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start">
        <SelectItem value={NO_PROJECT}>None</SelectItem>
        {projects.map((project) => (
          <SelectItem key={project._id} value={project._id}>
            {project.title}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
