"use client"

/** Modal dialog for browsing, opening, restoring, and permanently deleting archived chats. */

import { Delete02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { Id } from "@/convex/_generated/dataModel"

/** Summary of one archived chat displayed in the dialog. */
export type ArchivedChatItem = {
  id: Id<"workspaceChats">
  title: string
  projectId?: Id<"projects">
  projectTitle?: string | null
  updatedAt: number
}

/** Controlled props for the archived chats browser. */
type ArchivedChatsDialogProps = {
  open: boolean
  archivedChats?: ArchivedChatItem[]
  onOpenChange: (open: boolean) => void
  onSelect: (chatId: Id<"workspaceChats">) => void
  onUnarchive: (chatId: Id<"workspaceChats">) => void
  onDelete: (chatId: Id<"workspaceChats">) => void
}

/** Displays archived chats with restore and delete controls. */
export function ArchivedChatsDialog({
  open,
  archivedChats,
  onOpenChange,
  onSelect,
  onUnarchive,
  onDelete,
}: ArchivedChatsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-lg"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>Archived chats</DialogTitle>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-2">
          {archivedChats === undefined ? (
            <p role="status" className="py-6 text-[15px] text-muted-foreground">
              Loading archived chats…
            </p>
          ) : archivedChats.length === 0 ? (
            <p className="py-6 text-[15px] text-muted-foreground">No archived chats.</p>
          ) : (
            <ul className="divide-y divide-border">
              {archivedChats.map((chat) => (
                <li key={chat.id} className="flex items-center gap-1 py-1.5">
                  <button
                    type="button"
                    className="min-h-11 min-w-0 flex-1 cursor-pointer rounded-lg py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => {
                      onSelect(chat.id)
                      onOpenChange(false)
                    }}
                  >
                    <span title={chat.title} className="block truncate text-base font-medium">{chat.title}</span>
                    {chat.projectTitle ? (
                      <span className="block truncate text-sm text-muted-foreground">
                        {chat.projectTitle}
                      </span>
                    ) : null}
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="pill-sm"
                    className="px-3"
                    aria-label={`Restore chat ${chat.title}`}
                    onClick={() => onUnarchive(chat.id)}
                  >
                    Restore
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-pill"
                    className="text-muted-foreground hover:text-destructive"
                    title="Delete chat"
                    aria-label={`Delete chat ${chat.title}`}
                    onClick={() => onDelete(chat.id)}
                  >
                    <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.8} aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
