"use client"

/**
 * The window that moves a saved chat to another project, or out of any, from
 * the chat list's menus and the open chat's. Blitz files a new chat by what its
 * first message is about, so this is also where a wrong guess is put right.
 */

import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { useState } from "react"

import { NoProjectIcon, type MovableChat } from "@/components/chat/chat-history"
import { ProjectIcon, type ProjectLook } from "@/components/projects/project-icon"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { CheckIcon } from "@/components/ui/icon"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { isArchived } from "@/lib/projects"

/** A project a chat can be moved to. */
export type MoveTarget = ProjectLook & { _id: Id<"projects">; archivedAt?: number }

/**
 * Lists the projects with the chat's own ticked, and moves the chat to the one
 * pressed. A move that is refused says why and leaves the window open.
 *
 * @param props.chat - The chat to move, with the project it is in.
 * @param props.projects - Every project, or undefined while they load. Archived ones are left out, except the chat's own.
 * @param props.hasUnsentFiles - Whether the chat has files still to be sent that its project stores, which no other project's chat could send.
 */
export function MoveChatDialog({
  open,
  chat,
  projects,
  hasUnsentFiles,
  onClose,
}: {
  open: boolean
  chat: MovableChat | undefined
  projects: readonly MoveTarget[] | undefined
  hasUnsentFiles: (chatId: Id<"workspaceChats">) => boolean
  onClose: () => void
}) {
  const moveChat = useMutation(api.workspaceChats.moveToProject)
  const [moving, setMoving] = useState(false)
  const [error, setError] = useState("")

  /** Closes the window, unless a move is being saved, and forgets its error. */
  const close = (): void => {
    if (moving) return
    setError("")
    onClose()
  }

  /** Moves the chat to a project, or to none. */
  const moveTo = async (projectId: Id<"projects"> | undefined): Promise<void> => {
    if (!chat || moving) return
    if (projectId === chat.projectId) return close()
    if (chat.projectId && hasUnsentFiles(chat.id))
      return setError(
        "Send or remove the files you attached first. They are saved in the project this chat is in."
      )
    setMoving(true)
    setError("")
    try {
      await moveChat({ chatId: chat.id, ...(projectId ? { projectId } : {}) })
      onClose()
    } catch (cause) {
      // Only the server's own reason is written for the learner; anything else names its internals.
      setError(
        cause instanceof ConvexError && typeof cause.data === "string"
          ? cause.data
          : "This chat could not be moved. Try again."
      )
    } finally {
      setMoving(false)
    }
  }

  const choices = projects?.filter(
    (project) => !isArchived(project) || project._id === chat?.projectId
  )
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent aria-describedby={undefined} showCloseButton={!moving}>
        <DialogHeader>
          <DialogTitle>Move to project</DialogTitle>
        </DialogHeader>
        {choices === undefined ? (
          <p role="status" className="py-4 text-[15px] text-muted-foreground">
            Loading projects…
          </p>
        ) : (
          <ul className="-mx-1 max-h-[min(26rem,55vh)] space-y-1 overflow-y-auto p-1">
            {[...choices, undefined].map((project) => {
              const current = project?._id === chat?.projectId
              return (
                <li key={project?._id ?? "none"}>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={moving}
                    aria-current={current ? "true" : undefined}
                    className="h-auto min-h-11 w-full justify-start gap-3 rounded-xl px-3 py-2 text-left text-base font-normal"
                    onClick={() => void moveTo(project?._id)}
                  >
                    {project ? (
                      <ProjectIcon project={project} size="md" />
                    ) : (
                      <NoProjectIcon size="md" />
                    )}
                    <span className="min-w-0 flex-1 truncate" title={project?.title}>
                      {project?.title ?? "No project"}
                    </span>
                    {current ? <CheckIcon aria-hidden="true" className="size-5 text-brand" /> : null}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
