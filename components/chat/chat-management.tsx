"use client"

/**
 * Renaming, moving, pinning, archiving, marking unread and deleting saved
 * chats, from the chat history or the open chat's menu. `useChatManagement`
 * owns the state and the Convex calls; `ChatManagementDialogs` draws the
 * dialogs that go with it, of which the one for moving saves its own change.
 * Used by the chat workspace.
 */
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { useState, type RefObject } from "react"

import type { ChatHistoryItem, MovableChat } from "@/components/chat/chat-history"
import { MoveChatDialog, type MoveTarget } from "@/components/chat/move-chat-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { messageForError } from "@/lib/utils"

/** What the workspace tells chat management about the chats it shows. */
type ChatManagementOptions = {
  /** Chats in history; only these can be renamed. */
  chats: ChatHistoryItem[] | undefined
  /** Archived chats, which can still be deleted or unarchived. */
  archivedChats: ChatHistoryItem[] | undefined
  /** The chat on screen, so deleting it can clear the view. */
  activeChatId: Id<"workspaceChats"> | undefined
  /**
   * The chat the learner marked unread themselves, which the workspace must
   * not mark read again just because it is open.
   */
  manuallyMarkedUnreadRef: RefObject<Id<"workspaceChats"> | undefined>
  /** Shows an error in the workspace when a change fails. */
  onError: (message: string) => void
  /** Whether a chat has files that are still to be sent and already saved in its project. */
  hasUnsentProjectFiles: (chatId: Id<"workspaceChats">) => boolean
  /** Called after the chat on screen was deleted. */
  onActiveChatDeleted: () => void
}

/** State and actions returned by {@link useChatManagement}. */
export type ChatManagement = ReturnType<typeof useChatManagement>

/**
 * Manages saved chats: opening the rename, move and delete dialogs, and
 * changing a chat's unread, pinned and archived state.
 *
 * @returns Actions for menus, plus the state {@link ChatManagementDialogs} needs.
 */
export function useChatManagement({
  chats,
  archivedChats,
  activeChatId,
  manuallyMarkedUnreadRef,
  onError,
  hasUnsentProjectFiles,
  onActiveChatDeleted,
}: ChatManagementOptions) {
  const renameChat = useMutation(api.workspaceChats.rename)
  const setChatUnread = useMutation(api.workspaceChats.setUnread)
  const setChatPinned = useMutation(api.workspaceChats.setPinned)
  const setChatArchived = useMutation(api.workspaceChats.setArchived)
  const deleteChat = useMutation(api.workspaceChats.remove)
  const [renameChatId, setRenameChatId] = useState<Id<"workspaceChats">>()
  const [renameDraft, setRenameDraft] = useState("")
  const [deleteChatId, setDeleteChatId] = useState<Id<"workspaceChats">>()
  const [deletingChat, setDeletingChat] = useState(false)
  const [deleteError, setDeleteError] = useState("")
  const [renamePending, setRenamePending] = useState(false)
  const [renameError, setRenameError] = useState("")
  /** The chat last chosen to move, as it was then. */
  const [movedChat, setMovedChat] = useState<MovableChat>()
  const [moveOpen, setMoveOpen] = useState(false)

  /** Finds a chat in history or the archive by id. */
  const findChat = (chatId: Id<"workspaceChats"> | undefined) =>
    chats?.find((chat) => chat.id === chatId) ??
    archivedChats?.find((chat) => chat.id === chatId)

  /** Opens the rename form with the current title from chat history. */
  const openRename = (chatId: Id<"workspaceChats">): void => {
    const chat = chats?.find((item) => item.id === chatId)
    if (!chat) return
    setRenameChatId(chatId)
    setRenameDraft(chat.title)
    setRenameError("")
  }

  /** Closes the rename form unless a save is in progress. */
  const closeRename = (): void => {
    if (renamePending) return
    setRenameChatId(undefined)
    setRenameError("")
  }

  /** Saves the new chat title and leaves the dialog open when validation fails. */
  const saveName = async (): Promise<void> => {
    if (!renameChatId || renamePending) return
    const title = renameDraft.trim()
    if (!title) {
      setRenameError("Enter a chat name.")
      return
    }
    setRenamePending(true)
    setRenameError("")
    try {
      await renameChat({ chatId: renameChatId, title })
      setRenameChatId(undefined)
    } catch (cause) {
      setRenameError(messageForError(cause, "This chat could not be renamed."))
    } finally {
      setRenamePending(false)
    }
  }

  /** Opens the list of projects to move a chat to. */
  const openMove = ({ id, projectId }: MovableChat): void => {
    setMovedChat({ id, projectId })
    setMoveOpen(true)
  }

  /** Changes a chat's unread marker from its context menu. */
  const toggleUnread = (chatId: Id<"workspaceChats">, unread: boolean): void => {
    if (unread) {
      manuallyMarkedUnreadRef.current = chatId
    } else if (manuallyMarkedUnreadRef.current === chatId) {
      manuallyMarkedUnreadRef.current = undefined
    }
    void setChatUnread({ chatId, unread }).catch((cause) => {
      onError(messageForError(cause, "This chat could not be updated."))
    })
  }

  /** Changes a chat's pinned state from its context menu. */
  const togglePinned = (chatId: Id<"workspaceChats">, pinned: boolean): void => {
    void setChatPinned({ chatId, pinned }).catch((cause) => {
      onError(messageForError(cause, "This chat could not be updated."))
    })
  }

  /** Changes a chat's archive state from its context menu or actions menu. */
  const toggleArchived = (
    chatId: Id<"workspaceChats">,
    archived: boolean
  ): void => {
    void setChatArchived({ chatId, archived }).catch((cause) => {
      onError(messageForError(cause, "This chat could not be updated."))
    })
  }

  /** Asks to confirm deleting a chat, with no error left from an earlier attempt. */
  const requestDelete = (chatId: Id<"workspaceChats">): void => {
    setDeleteError("")
    setDeleteChatId(chatId)
  }

  /** Closes the delete confirmation and its error unless the deletion is in progress. */
  const closeDelete = (): void => {
    if (deletingChat) return
    setDeleteChatId(undefined)
    setDeleteError("")
  }

  /**
   * Permanently removes the chat being confirmed and its dependencies. A
   * failure stays in the open dialog so the learner can try again: the
   * server's own learner-facing reason when it sent one as `ConvexError` data
   * (such as a reply that is still starting), otherwise a generic message, so
   * the client's request details never reach the screen.
   */
  const confirmDelete = async (): Promise<void> => {
    if (!deleteChatId || deletingChat) return
    setDeletingChat(true)
    setDeleteError("")
    try {
      const targetId = deleteChatId
      await deleteChat({ chatId: targetId })
      setDeleteChatId(undefined)
      if (activeChatId === targetId) onActiveChatDeleted()
    } catch (cause) {
      setDeleteError(
        cause instanceof ConvexError && typeof cause.data === "string"
          ? cause.data
          : "This chat could not be deleted. Try again."
      )
    } finally {
      setDeletingChat(false)
    }
  }

  return {
    openRename,
    openMove,
    toggleUnread,
    togglePinned,
    toggleArchived,
    requestDelete,
    rename: {
      open: renameChatId !== undefined,
      draft: renameDraft,
      setDraft: setRenameDraft,
      currentTitle: findChat(renameChatId)?.title,
      pending: renamePending,
      error: renameError,
      close: closeRename,
      save: saveName,
    },
    move: {
      open: moveOpen,
      // From the list first, because a new chat can be filed while the dialog is open.
      chat: findChat(movedChat?.id) ?? movedChat,
      hasUnsentFiles: hasUnsentProjectFiles,
      close: () => setMoveOpen(false),
    },
    deletion: {
      open: deleteChatId !== undefined,
      title: findChat(deleteChatId)?.title,
      pending: deletingChat,
      error: deleteError,
      close: closeDelete,
      confirm: confirmDelete,
    },
  }
}

/**
 * Draws the rename, move and delete dialogs for {@link useChatManagement}.
 *
 * @param management - The state and actions from the hook.
 * @param projects - Every project a chat can be moved to, or undefined while they load.
 */
export function ChatManagementDialogs({
  management: { rename, move, deletion },
  projects,
}: {
  management: ChatManagement
  projects: readonly MoveTarget[] | undefined
}) {
  return (
    <>
      <MoveChatDialog
        open={move.open}
        chat={move.chat}
        projects={projects}
        hasUnsentFiles={move.hasUnsentFiles}
        onClose={move.close}
      />

      <Dialog
        open={rename.open}
        onOpenChange={(open) => {
          if (!open) rename.close()
        }}
      >
        <DialogContent
          aria-describedby={undefined}
          showCloseButton={!rename.pending}
        >
          <DialogHeader>
            <DialogTitle>Rename chat</DialogTitle>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              void rename.save()
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="rename-chat" className="text-[15px]">
                Name
              </Label>
              <Input
                id="rename-chat"
                className="h-11 rounded-xl px-3.5 text-base md:text-base"
                autoFocus
                maxLength={64}
                value={rename.draft}
                disabled={rename.pending}
                onChange={(event) => rename.setDraft(event.target.value)}
              />
            </div>
            {rename.error ? (
              <p role="alert" className="text-sm text-destructive">
                {rename.error}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={rename.pending}
                onClick={rename.close}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="brand"
                disabled={
                  rename.pending ||
                  !rename.draft.trim() ||
                  rename.draft.trim() === rename.currentTitle
                }
              >
                {rename.pending ? "Saving…" : "Rename"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deletion.open}
        onOpenChange={(open) => {
          if (!open) deletion.close()
        }}
      >
        <DialogContent
          aria-describedby="delete-chat-description"
          showCloseButton={!deletion.pending}
        >
          <DialogHeader>
            <DialogTitle>Delete chat?</DialogTitle>
            <DialogDescription id="delete-chat-description">
              {deletion.title
                ? `“${deletion.title}” and its messages will be deleted. This can’t be undone.`
                : "This chat and its messages will be deleted. This can’t be undone."}
            </DialogDescription>
          </DialogHeader>
          {deletion.error ? (
            <p role="alert" className="text-sm text-destructive">
              {deletion.error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              disabled={deletion.pending}
              onClick={deletion.close}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deletion.pending}
              onClick={() => void deletion.confirm()}
            >
              {deletion.pending ? "Deleting…" : "Delete chat"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
