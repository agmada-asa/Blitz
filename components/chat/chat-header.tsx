"use client"

/** The row above a conversation: its title, what it is about, and what can be done with it. */

import { LeftToRightListBulletIcon, Menu01Icon, PlusIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import Link from "next/link"
import { useRouter } from "next/navigation"

import type { SavedChat, SavedChatAttachment } from "@/components/chat/chat-context"
import { ChatFilingItems, type ChatHistoryItem } from "@/components/chat/chat-history"
import type { ChatManagement } from "@/components/chat/chat-management"
import { AttachmentChip } from "@/components/chat/chat-message-chips"
import { useIconsShown } from "@/components/projects/icon-visibility"
import { ProjectIcon, type ProjectLook } from "@/components/projects/project-icon"
import { FindBar, FindMenuItem } from "@/components/search/find-bar"
import type { Find } from "@/components/search/use-find"
import { Button } from "@/components/ui/button"
import { CutText } from "@/components/ui/cut-text"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ArrowLeftIcon, ArrowUpRightIcon, CancelIcon, DeleteIcon, DownloadIcon, MoreIcon } from "@/components/ui/icon"
import type { Id } from "@/convex/_generated/dataModel"
import { cn } from "@/lib/utils"

/** What a side pane's menu starts with, since its title row has no room for more buttons. */
type PaneActions = {
  /** Where its chat is on the Chat page. */
  address: string
  /** Keeps the message being written for that page. Returns its name, or nothing when there is none. */
  holdDraft: () => string | undefined
  newChatDisabled: boolean
  onNewChat: () => void
}

/** Opens a side pane's chat on the Chat page with the message being written in it, or starts another in the pane. */
function PaneItems({ address, holdDraft, newChatDisabled, onNewChat }: PaneActions) {
  const router = useRouter()
  return (
    <DropdownMenuGroup>
      <DropdownMenuItem asChild>
        <Link
          href={address}
          // Not called for a new tab, which can't be given the message.
          onNavigate={(event) => {
            const draft = holdDraft()
            if (!draft) return
            event.preventDefault()
            router.push(`${address}&ask=${draft}`)
          }}
        >
          <ArrowUpRightIcon aria-hidden="true" />
          Open in Chat
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem disabled={newChatDisabled} onSelect={onNewChat}>
        <HugeiconsIcon icon={PlusIcon} aria-hidden="true" />
        New chat
      </DropdownMenuItem>
    </DropdownMenuGroup>
  )
}

/** The ⋯ menu of a saved chat. */
function ChatActionsMenu({
  chat,
  listed,
  management,
  find,
  pane,
  onShowMessages,
  onExport,
}: {
  chat: SavedChat
  /** The chat's row in the list, whose pin and unread state are the most current. */
  listed: ChatHistoryItem | undefined
  management: ChatManagement
  find: Find | undefined
  /** What it starts with in a side pane. */
  pane: PaneActions | undefined
  /** Lists the learner's messages to jump to, when the chat is long and has no ticks for it. */
  onShowMessages: (() => void) | undefined
  onExport: () => void
}) {
  const unread = listed?.isUnread ?? chat.isUnread
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-pill"
          className="text-muted-foreground hover:text-foreground"
          aria-label={`Actions for ${chat.title}`}
        >
          <MoreIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          // The find bar was opened from here, so the keyboard belongs in it.
          if (!find?.isOpen) return
          event.preventDefault()
          find.focus()
        }}
      >
        {pane ? <PaneItems {...pane} /> : null}
        <DropdownMenuGroup>
          {find ? <FindMenuItem find={find} /> : null}
          {onShowMessages ? (
            <DropdownMenuItem onSelect={onShowMessages}>
              <HugeiconsIcon icon={LeftToRightListBulletIcon} aria-hidden="true" />
              Your messages
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={onExport}>
            <DownloadIcon aria-hidden="true" />
            Export
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuGroup>
          <ChatFilingItems
            Item={DropdownMenuItem}
            unread={unread}
            pinned={Boolean(listed?.isPinned)}
            archived={Boolean(chat.isArchived)}
            onRename={() => management.openRename(chat.id)}
            onMove={() => management.openMove(chat)}
            onToggleUnread={() => management.toggleUnread(chat.id, !unread)}
            onTogglePin={() => management.togglePinned(chat.id, !listed?.isPinned)}
            onToggleArchive={() => management.toggleArchived(chat.id, !chat.isArchived)}
          />
        </DropdownMenuGroup>
        <DropdownMenuGroup>
          <DropdownMenuItem variant="destructive" onSelect={() => management.requestDelete(chat.id)}>
            <DeleteIcon aria-hidden="true" />
            Delete chat
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Titles the conversation on screen.
 *
 * @param props.context - Cards and projects the chat holds, named under its title.
 * @param props.lessonProjectId - Project whose lesson the chat's card came from, to go back to.
 * @param props.project - The chat's project, whose icon goes before the title unless icons in chats are off.
 * @param props.listShown - Whether the Chat page's list is beside the conversation on a computer.
 * @param props.besideSource - Whether a source is open on its other side there.
 * @param props.moving - Whether either of them is on its way in or out, which the row keeps up with.
 * @param props.newChatPage - Whether the Chat page shows a chat that hasn't been started.
 * @param props.find - Finds words in the chat, when it has any. Its bar goes in the row, and takes all of it where that is narrow.
 * @param props.onShowMessages - Adds "Your messages" to the chat's menu.
 * @param props.onClose - Adds a close button, when the owning panel has no header of its own.
 * @param props.page - Where a side pane's saved chat is on the Chat page, for the chat's menu to open.
 */
export function ChatHeader({
  chat,
  listed,
  management,
  embedded,
  listShown,
  besideSource,
  moving,
  newChatPage,
  context,
  lessonProjectId,
  newChatDisabled,
  onOpenHistory,
  onNewChat,
  onShowMessages,
  onExport,
  find,
  onClose,
  page,
  project,
}: {
  chat: SavedChat | null | undefined
  listed: ChatHistoryItem | undefined
  management: ChatManagement
  embedded: boolean
  listShown: boolean
  besideSource: boolean
  moving: boolean
  newChatPage: boolean
  context: SavedChatAttachment[]
  lessonProjectId: Id<"projects"> | undefined
  newChatDisabled: boolean
  onOpenHistory: () => void
  onNewChat: () => void
  onShowMessages: (() => void) | undefined
  onExport: () => void
  find: Find | undefined
  onClose?: () => void
  page?: Pick<PaneActions, "address" | "holdDraft">
  project?: ProjectLook
}) {
  const showIcon = useIconsShown("chats")
  /** Leaves the row to the find bar where there is no room for both. */
  const besideFind = find?.isOpen && (embedded ? "hidden" : "max-md:hidden")
  return (
    <header
      className={cn(
        "shrink-0",
        // A new chat has nothing to title on a computer, where the list is beside it.
        newChatPage ? "md:hidden" : "border-b border-border",
        // With the sidebar navigation the row floats over the chat, as every page's header does.
        !embedded &&
          "nav-sidebar:pointer-events-none nav-sidebar:relative nav-sidebar:z-30 nav-sidebar:border-0 nav-sidebar:pl-(--page-gap) nav-sidebar:pr-[max(var(--page-gap),calc(var(--header-end)+12px))] nav-sidebar:pt-3 nav-sidebar:pb-1.5 nav-sidebar:*:pointer-events-auto",
        // Beside a source, it runs over that up to the window's buttons on Windows and Linux.
        !embedded &&
          besideSource &&
          "window-controls:nav-sidebar:lg:absolute window-controls:nav-sidebar:lg:top-0 window-controls:nav-sidebar:lg:right-0 window-controls:nav-sidebar:lg:left-(--chat-list)",
        moving && "pane-moves"
      )}
      data-pane={besideSource ? "open" : "closed"}
    >
      <div
        data-window-drag=""
        className={cn(
          "flex items-center gap-1 pr-2 pl-1",
          embedded
            ? "min-h-14"
            : [
                "min-h-14 md:h-16 md:pr-3.5 md:pl-8 nav-menu:pr-[calc(0.875rem+var(--header-end))]",
                "nav-sidebar:h-13.5 nav-sidebar:min-h-0 nav-sidebar:rounded-full nav-sidebar:pr-2 nav-sidebar:pl-5.5 nav-sidebar:floating",
                // The logo's menu is above the list of chats, until a source leaves that no room.
                !listShown && "nav-menu:pl-19",
                moving && "pane-moves",
              ]
        )}
        data-pane={besideSource ? "open" : "closed"}
      >
        <div className={cn("flex min-w-0 flex-1 items-center gap-1", besideFind)}>
          <Button
            type="button"
            variant="ghost"
            size="icon-pill"
            className={cn(!embedded && "md:hidden")}
            aria-label={embedded ? "Open chat history" : "Back to chats"}
            onClick={onOpenHistory}
          >
            {embedded ? (
              <HugeiconsIcon icon={Menu01Icon} strokeWidth={1.8} />
            ) : (
              <ArrowLeftIcon aria-hidden="true" />
            )}
          </Button>
          {project && showIcon ? (
            <ProjectIcon project={project} size="sm" className="mr-1.5 ml-1 md:ml-0" />
          ) : null}
          <h1 className="min-w-0 flex-1 text-[17px] font-semibold md:text-base">
            <CutText text={chat?.title ?? (embedded ? "Ask Blitz" : "New chat")} />
          </h1>
          {/* In a side pane it is in the chat's menu. */}
          {newChatPage || embedded ? null : (
            <Button
              type="button"
              variant="ghost"
              size="icon-pill"
              className="text-muted-foreground hover:text-foreground md:hidden"
              aria-label="New chat"
              title="New chat"
              disabled={newChatDisabled}
              onClick={onNewChat}
            >
              <HugeiconsIcon icon={PlusIcon} strokeWidth={1.8} />
            </Button>
          )}
        </div>
        {find?.isOpen ? (
          <FindBar find={find} className={cn("ml-1", !embedded && "md:mr-1 md:w-75 md:shrink-0")} />
        ) : null}
        {chat ? (
          // Out of sight rather than gone, since the bar opens from this menu as it closes.
          <div className={cn("shrink-0", besideFind)}>
            <ChatActionsMenu
              chat={chat}
              listed={listed}
              management={management}
              find={find}
              pane={page && { ...page, newChatDisabled, onNewChat }}
              onShowMessages={onShowMessages}
              onExport={onExport}
            />
          </div>
        ) : null}
        {onClose ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-pill"
            className={cn("text-muted-foreground hover:text-foreground", besideFind)}
            data-close-pane=""
            aria-label="Close Ask Blitz"
            title="Close Ask Blitz"
            onClick={onClose}
          >
            <CancelIcon aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {/* The row only appears when there is something in it; the chat's own project adds nothing. */}
      {context.length || lessonProjectId ? (
        <div
          className={cn(
            "flex min-h-9 items-center justify-between gap-2 px-4 pb-2.5",
            !embedded && "md:px-8 nav-sidebar:px-5.5 nav-sidebar:pt-2"
          )}
        >
          {lessonProjectId ? (
            <Button asChild variant="ghost" size="pill-sm" className={cn("-ml-3 px-3", !embedded && "nav-sidebar:bg-muted")}>
              <Link href={`/projects/${encodeURIComponent(lessonProjectId)}/learn?resume=1`}>
                <ArrowLeftIcon aria-hidden="true" />
                Lesson
              </Link>
            </Button>
          ) : null}
          {context.length ? (
            <ul aria-label="Chat context" className="flex min-w-0 flex-wrap items-center gap-1.5">
              {context.map((attachment) => (
                <AttachmentChip
                  key={`${attachment.kind}:${attachment.itemId ?? attachment.projectId}`}
                  kind={attachment.kind}
                  label={attachment.label}
                />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </header>
  )
}
