"use client"

/**
 * The box for asking for a lab: the shared request composer, with the ideas a
 * lab can start from. Files, images and other projects can go with it.
 */
import { useRef } from "react"

import type { ComposerAttachments } from "@/components/chat/composer-attachments"
import { RequestComposer, type ComposedRequest } from "@/components/chat/request-composer"
import { useLabWarning } from "@/components/labs/lab-warning"
import type { ProjectUnit } from "@/components/projects/project-page"
import type { Id } from "@/convex/_generated/dataModel"
import { createLabApp } from "@/lib/client/labs"
import { MAX_LAB_REQUEST_CHARACTERS } from "@/lib/labs/app"

/** Ideas offered under the box. */
const IDEAS = [
  { label: "Exam practice", request: "Make an exam practice that marks my answers and shows where I lost marks." },
  { label: "A game", request: "Make a short game I can only win by knowing this material." },
  { label: "A simulator", request: "Build a simulator where I can change things and see what happens." },
] as const

/**
 * Asks for a lab. The first one in a browser shows what making it allows.
 * @param units The project's units, empty until they load.
 * @param composer What is attached. The page keeps it, so files can be dropped anywhere on it.
 * @param error Why the lab or a file was turned down, or an empty string.
 * @param sending Whether a lab is being started, when nothing can be changed.
 */
export function LabRequest({
  projectId,
  units,
  composer,
  error,
  onError,
  sending,
  onSendingChange,
}: {
  projectId: Id<"projects">
  units: readonly ProjectUnit[]
  composer: ComposerAttachments
  error: string
  onError: (message: string) => void
  sending: boolean
  onSendingChange: (sending: boolean) => void
}) {
  const sent = useRef(false)
  const warning = useLabWarning()

  /** Has an agent start on the lab, and clears the box once it has. */
  async function make({ text, unitId }: ComposedRequest<Id<"units">>, clear: () => void) {
    // Two presses can come before the box shows that it is sending.
    if (sent.current) return
    sent.current = true
    onSendingChange(true)
    onError("")
    const result = await createLabApp(projectId, text, {
      ...(unitId ? { unitId } : {}),
      projectIds: composer.attachments.flatMap((attachment) =>
        attachment.kind === "project" && attachment.projectId ? [attachment.projectId] : []
      ),
      files: composer.attachments.flatMap(({ documentId, label, mimeType }) =>
        documentId ? [{ documentId, label, ...(mimeType ? { mimeType } : {}) }] : []
      ),
    })
    sent.current = false
    onSendingChange(false)
    if (result.error) return onError(result.error)
    clear()
  }

  return (
    <div className="mx-auto w-full max-w-174">
      <RequestComposer
        projectId={projectId}
        label="Describe a lab"
        addLabel="Add to this lab"
        sendLabel="Make lab"
        attachedLabel="Attached to this lab"
        maxLength={MAX_LAB_REQUEST_CHARACTERS}
        model={{ task: "lab", label: "Lab model", heading: "Model that makes labs" }}
        ideas={IDEAS}
        ideasClassName="justify-center"
        units={units}
        composer={composer}
        error={error}
        sending={sending}
        // The warning comes before anything is sent, the first time.
        onSubmit={(request, clear) => warning.ask("Make lab", () => void make(request, clear))}
      />
      {warning.dialog}
    </div>
  )
}
