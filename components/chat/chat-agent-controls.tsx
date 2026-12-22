"use client"

/**
 * Chooses the project a chat's agent may read and edit, and whether it plans
 * first. Access levels and approval policies are chosen with the model.
 */

import * as React from "react"

import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { Id } from "@/convex/_generated/dataModel"

import type { ChatAgentAutonomy } from "@/lib/agent-autonomy"

export {
  AGENT_AUTONOMY_STORAGE_KEY,
  DEFAULT_AGENT_AUTONOMY,
  LEGACY_AGENT_AUTONOMY_STORAGE_KEY,
  isChatAgentAutonomy,
  readCachedAgentAutonomy,
  writeCachedAgentAutonomy,
  subscribeToCachedAgentAutonomy,
  getClientCachedAgentAutonomy,
  getServerCachedAgentAutonomy,
  useCachedAgentAutonomy,
  type ChatAgentAutonomy,
  type AgentAutonomyStorage,
} from "@/lib/agent-autonomy"

/** Minimal project option used to select the one writable workspace. */
export type ChatAgentProject = { _id: Id<"projects">; title: string }

/** Controlled state and callbacks for the chat agent controls. */
export type ChatAgentControlsProps = {
  /** Maintained for backwards compatibility; access policies are now selected in the model picker bar. */
  autonomy?: ChatAgentAutonomy
  /** Prevents changing the working project, such as while a paused reply awaits continuation. */
  disabled?: boolean
  /** Optional callback for autonomy changes. */
  onAutonomyChange?: (value: ChatAgentAutonomy) => void
  /** User-provided additional instructions. */
  additionalInstructions?: string
  /** Currently selected working project ID. */
  workingProjectId?: Id<"projects">
  /** Available projects for workspace targeting. */
  projects?: ChatAgentProject[]
  /** Receives changes to additional instructions. */
  onInstructionsChange?: (value: string) => void
  /** Receives changes to the working project workspace. */
  onWorkingProjectChange?: (value?: Id<"projects">) => void
  /** Whether the agent proposes a plan for approval before changing files. */
  planFirst?: boolean
  /** Receives Plan first changes; omitted hides the option. */
  onPlanFirstChange?: (value: boolean) => void
}

/** The select's value for no project, since an empty one means nothing is chosen yet. */
const NO_PROJECT = "__none__"

/**
 * Renders the working project selector and, once one is chosen, Plan first.
 *
 * @param props - Working project state and change callbacks.
 */
export function ChatAgentControls({
  disabled = false,
  workingProjectId,
  projects = [],
  onWorkingProjectChange,
  planFirst = false,
  onPlanFirstChange,
}: ChatAgentControlsProps) {
  const planFirstId = React.useId()

  return (
    <>
      {onWorkingProjectChange ? (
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
            aria-label="Project Blitz can edit"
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
      ) : null}

      {/* Plan first only means something when the agent can edit a project. */}
      {workingProjectId && onPlanFirstChange ? (
        <label htmlFor={planFirstId} className="flex cursor-pointer items-start gap-3 pt-1 text-[15px]">
          <Checkbox
            id={planFirstId}
            checked={planFirst}
            disabled={disabled}
            className="mt-0.5"
            onCheckedChange={(checked) => onPlanFirstChange(checked === true)}
          />
          <span className="min-w-0">
            <span className="block font-medium">Plan first</span>
            <span className="block text-sm text-muted-foreground">
              See the whole plan and approve it before any file changes
            </span>
          </span>
        </label>
      ) : null}
    </>
  )
}
