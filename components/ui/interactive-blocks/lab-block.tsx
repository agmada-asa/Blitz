"use client"

/**
 * Renders a lab a chat has worked out with the learner, from a ```lab Markdown block.
 *
 * A chat without full access to a project can't build an app, so it offers one
 * here. The button is the learner's go-ahead: it gives this chat that access and
 * has it start. Older replies show what was offered with no button.
 */
import { useId, useState } from "react"

import { Button } from "@/components/ui/button"
import { useInteractiveBlocks } from "@/components/ui/interactive-blocks/context"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { LAB_WARNING, useLabConsent } from "@/hooks/use-lab-consent"
import type { LabBlock } from "@/lib/interactive-blocks"

/** Renders one lab offer. */
export function LabBlockView({ block }: { block: LabBlock }) {
  const id = useId()
  const { labMaking, streaming } = useInteractiveBlocks()
  const consent = useLabConsent()
  const [chosen, setChosen] = useState<string>()
  const projects = labMaking?.projects ?? []
  const projectId = chosen ?? labMaking?.defaultProjectId ?? (projects.length === 1 ? projects[0].id : undefined)

  return (
    <section
      className="interactive-block rounded-xl border border-border bg-card p-4 sm:p-5"
      aria-labelledby={`${id}-title`}
    >
      <p id={`${id}-title`} className="font-medium">
        {block.title}
      </p>
      <p className="mt-1 text-[15px] text-muted-foreground">{block.request}</p>
      {labMaking ? (
        <>
          <p className="mt-3 text-[15px] text-muted-foreground">
            {consent.accepted ? "" : `${LAB_WARNING} `}
            This chat switches to full access.
          </p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            {projects.length ? (
              <div className="flex min-w-0 items-center gap-2.5 sm:flex-1">
                <Label htmlFor={`${id}-project`} className="shrink-0 text-[15px] font-normal text-muted-foreground">
                  Project
                </Label>
                <Select value={projectId ?? ""} onValueChange={setChosen}>
                  <SelectTrigger id={`${id}-project`} className="h-11 min-w-0 flex-1 rounded-xl px-3.5 text-base sm:max-w-72">
                    <SelectValue placeholder="Choose a project" />
                  </SelectTrigger>
                  <SelectContent>
                    {projects.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <p className="text-[15px] text-muted-foreground sm:flex-1">Create a project first, then ask again.</p>
            )}
            <Button
              type="button"
              variant="brand"
              size="pill"
              disabled={streaming || !projectId}
              onClick={() => {
                if (!projectId) return
                consent.accept()
                labMaking.onMake(block, projectId)
              }}
            >
              Make lab
            </Button>
          </div>
        </>
      ) : null}
    </section>
  )
}
