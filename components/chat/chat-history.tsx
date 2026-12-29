"use client"

/**
 * The list of saved chats: a column beside the conversation on a computer, a
 * page of its own on a phone, and a dialog from the Ask Blitz pane. Chats sit
 * under the day they were last used or under their project, and each row's
 * menu renames, pins, archives or deletes it.
 */

import {
  Add01Icon,
  Archive02Icon,
  ArrowDown01Icon,
  CheckUnread01Icon,
  Delete02Icon,
  Loading03Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  Pin02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useMemo, useRef, useState, useSyncExternalStore } from "react"

import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SegmentedControl } from "@/components/ui/segmented-control"
import type { Id } from "@/convex/_generated/dataModel"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { localStore } from "@/lib/client/browser-storage"
import { groupByDay } from "@/lib/day-groups"
import { cn } from "@/lib/utils"

/** How the list is grouped: by when a chat was last used, or by its project. */
export type ChatViewMode = "chronological" | "project"

/** Key used to remember the learner's grouping across sessions. */
const VIEW_MODE_STORAGE_KEY = "blitz_chat_view_mode"

/** The two groupings, as the control above the list names them. */
const VIEW_MODES = [
  { value: "chronological", label: "Recent" },
  { value: "project", label: "By project" },
] as const

/** Summary needed to identify and display one persisted chat. */
export type ChatHistoryItem = {
  id: Id<"workspaceChats">
  projectId?: Id<"projects">
  projectTitle?: string | null
  title: string
  status: "idle" | "running" | "failed"
  isUnread: boolean
  isPinned: boolean
  isArchived?: boolean
  updatedAt: number
}

/** What a chat's menu can do to it. */
type ChatActions = {
  onRename: (chatId: Id<"workspaceChats">) => void
  onToggleUnread: (chatId: Id<"workspaceChats">, unread: boolean) => void
  onTogglePin: (chatId: Id<"workspaceChats">, pinned: boolean) => void
  onToggleArchive: (chatId: Id<"workspaceChats">, archived: boolean) => void
  onDelete: (chatId: Id<"workspaceChats">) => void
}

/** Data and actions shared by the column, the phone page and the dialog. */
type ChatHistoryProps = ChatActions & {
  chats?: ChatHistoryItem[]
  activeChatId?: Id<"workspaceChats">
  onSelect: (chatId: Id<"workspaceChats">) => void
  onNew: () => void
  onNewInProject?: (project: { _id: Id<"projects">; title: string }) => void
  onOpenArchived?: () => void
  archivedCount?: number
  className?: string
}

/** One heading and the chats under it. */
type ChatGroup = {
  key: string
  title: string
  projectId?: Id<"projects">
  chats: ChatHistoryItem[]
}

/** Puts pinned chats first, then the rest under the day they were last used. */
function groupsByDay(chats: ChatHistoryItem[], now: number): ChatGroup[] {
  const pinned = chats.filter((chat) => chat.isPinned)
  const days = groupByDay(
    chats.filter((chat) => !chat.isPinned),
    (chat) => chat.updatedAt,
    now
  )
  return [
    ...(pinned.length ? [{ key: "pinned", title: "Pinned", chats: pinned }] : []),
    ...days.map((day) => ({ key: day.label, title: day.label, chats: day.items })),
  ]
}

/** Puts chats under their projects by name, with chats in no project last. */
function groupsByProject(chats: ChatHistoryItem[]): ChatGroup[] {
  const groups = new Map<string, ChatGroup>()
  for (const chat of chats) {
    const key = chat.projectId ?? "unassigned"
    const group = groups.get(key)
    if (group) group.chats.push(chat)
    else
      groups.set(key, {
        key,
        projectId: chat.projectId,
        title: chat.projectTitle || (chat.projectId ? "Project" : "General"),
        chats: [chat],
      })
  }
  return Array.from(groups.values()).sort((a, b) => {
    if (!a.projectId) return 1
    if (!b.projectId) return -1
    return a.title.localeCompare(b.title)
  })
}

/**
 * The entries of a chat's menu, drawn with either menu's own item, so the
 * button's menu and the right-click menu always offer the same things.
 */
function ChatMenuItems({
  chat,
  actions,
  Item,
  Separator,
}: {
  chat: ChatHistoryItem
  actions: ChatActions
  Item: typeof DropdownMenuItem | typeof ContextMenuItem
  Separator: typeof DropdownMenuSeparator | typeof ContextMenuSeparator
}) {
  return (
    <>
      <Item onSelect={() => actions.onRename(chat.id)}>
        <HugeiconsIcon icon={PencilEdit02Icon} aria-hidden="true" />
        Rename
      </Item>
      <Item onSelect={() => actions.onToggleUnread(chat.id, !chat.isUnread)}>
        <HugeiconsIcon icon={CheckUnread01Icon} aria-hidden="true" />
        {chat.isUnread ? "Mark as read" : "Mark as unread"}
      </Item>
      <Item onSelect={() => actions.onTogglePin(chat.id, !chat.isPinned)}>
        <HugeiconsIcon icon={Pin02Icon} aria-hidden="true" />
        {chat.isPinned ? "Unpin" : "Pin"}
      </Item>
      <Item onSelect={() => actions.onToggleArchive(chat.id, !chat.isArchived)}>
        <HugeiconsIcon icon={Archive02Icon} aria-hidden="true" />
        {chat.isArchived ? "Restore" : "Archive"}
      </Item>
      <Separator />
      <Item
        className="text-destructive focus:text-destructive"
        onSelect={() => actions.onDelete(chat.id)}
      >
        <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
        Delete chat
      </Item>
    </>
  )
}

/** One saved chat, with its project under the title when the group doesn't say it. */
function ChatRow({
  chat,
  selected,
  showProject,
  actions,
  onSelect,
}: {
  chat: ChatHistoryItem
  selected: boolean
  showProject: boolean
  actions: ChatActions
  onSelect: () => void
}) {
  const project = showProject ? chat.projectTitle : null
  const closedByPointer = useRef(false)
  return (
    <li className="group/chat relative min-w-0">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            aria-current={selected ? "page" : undefined}
            aria-label={`${chat.title}${project ? ` (${project})` : ""}${chat.isUnread ? " (unread)" : ""}${chat.isPinned ? " (pinned)" : ""}`}
            onClick={onSelect}
            className={cn(
              "block min-h-11 w-full min-w-0 cursor-pointer rounded-xl px-3 py-2.5 text-left transition-colors outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring",
              // On a phone the list and the chat are never on screen together.
              selected && "md:bg-muted md:hover:bg-muted"
            )}
          >
            {/* While the menu button shows, the title stops short of it and it takes the marks' place. */}
            <span className="flex min-w-0 items-center gap-2 group-hover/chat:pr-7 group-has-[[data-chat-options]:is(:focus-visible,[data-state=open])]/chat:pr-7">
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-base leading-snug",
                  chat.isUnread ? "font-semibold" : "font-medium"
                )}
              >
                {chat.title}
              </span>
              <span className="flex shrink-0 items-center gap-2 empty:hidden group-hover/chat:hidden group-has-[[data-chat-options]:is(:focus-visible,[data-state=open])]/chat:hidden">
                {chat.status === "running" ? (
                  <HugeiconsIcon
                    icon={Loading03Icon}
                    size={15}
                    strokeWidth={2}
                    className="shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
                    aria-label="Reply in progress"
                  />
                ) : null}
                {chat.isUnread ? (
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-brand" />
                ) : null}
              </span>
            </span>
            {project ? (
              <span className="mt-0.5 block truncate text-sm text-muted-foreground">{project}</span>
            ) : null}
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ChatMenuItems
            chat={chat}
            actions={actions}
            Item={ContextMenuItem}
            Separator={ContextMenuSeparator}
          />
        </ContextMenuContent>
      </ContextMenu>
      {/* Centred on the title's line, not the row. A touch screen opens the same menu with a long press. */}
      <div className="absolute top-1.25 right-1.5 opacity-0 group-hover/chat:opacity-100 has-focus-visible:opacity-100 has-data-[state=open]:opacity-100 [@media(hover:none)]:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              data-chat-options=""
              className="size-8 rounded-full p-0 text-muted-foreground hover:text-foreground"
              aria-label={`Options for ${chat.title}`}
            >
              <HugeiconsIcon icon={MoreHorizontalIcon} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onKeyDown={() => (closedByPointer.current = false)}
            onPointerDown={() => (closedByPointer.current = true)}
            onPointerDownOutside={() => (closedByPointer.current = true)}
            // Focus returns to the button for a keyboard. After a click it would keep the button
            // showing, over the unread dot the click may just have added.
            onCloseAutoFocus={(event) => {
              if (closedByPointer.current) event.preventDefault()
            }}
          >
            <ChatMenuItems
              chat={chat}
              actions={actions}
              Item={DropdownMenuItem}
              Separator={DropdownMenuSeparator}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  )
}

/** Displays new-chat access, the grouping control, saved chats and the archive. */
export function ChatHistory({
  chats,
  activeChatId,
  onSelect,
  onNew,
  onNewInProject,
  onOpenArchived,
  archivedCount = 0,
  className,
  ...actions
}: ChatHistoryProps) {
  const now = useMinuteClock()
  const hydrated = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false
  )
  const [preferredViewMode, setViewMode] = useState<ChatViewMode>(() => {
    if (typeof window === "undefined") return "chronological"
    return localStore.getItem(VIEW_MODE_STORAGE_KEY) === "project" ? "project" : "chronological"
  })
  // Use the server's default for the first client render, then show the saved preference.
  const viewMode = hydrated ? preferredViewMode : "chronological"
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({})

  /** Updates the grouping and remembers it. */
  const changeViewMode = (mode: ChatViewMode): void => {
    setViewMode(mode)
    localStore.setItem(VIEW_MODE_STORAGE_KEY, mode)
  }

  /** Opens or closes one project's chats. */
  const toggleProjectCollapse = (key: string): void =>
    setCollapsedProjects((current) => ({ ...current, [key]: !current[key] }))

  const groups = useMemo(
    () =>
      !chats ? [] : viewMode === "project" ? groupsByProject(chats) : groupsByDay(chats, now),
    [chats, viewMode, now]
  )

  return (
    <div className={cn("flex h-full w-full min-w-0 flex-col overflow-hidden px-2 md:px-3", className)}>
      <div className="flex h-16 shrink-0 items-center justify-between pr-1 pl-3">
        <h2 className="text-[30px] font-semibold tracking-tight md:text-xl">Chats</h2>
        <Button type="button" variant="ghost" size="icon-pill" aria-label="New chat" onClick={onNew}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.8} />
        </Button>
      </div>
      <SegmentedControl
        label="Group chats"
        options={VIEW_MODES}
        value={viewMode}
        onChange={changeViewMode}
        className="mx-1 shrink-0"
      />

      <nav aria-label="Chat history" className="min-h-0 flex-1 overflow-y-auto pt-1.5 pb-4">
        {chats === undefined ? (
          <p role="status" className="px-3 py-5 text-[15px] text-muted-foreground">
            Loading chats…
          </p>
        ) : chats.length === 0 ? (
          <p className="px-3 py-5 text-[15px] text-muted-foreground">Your chats appear here.</p>
        ) : (
          groups.map((group) => {
            const byProject = viewMode === "project"
            const collapsed = byProject && Boolean(collapsedProjects[group.key])
            return (
              <section key={group.key} aria-label={group.title}>
                {byProject ? (
                  <div className="group/project flex items-center gap-1 pt-3 pb-0.5">
                    <h3 className="min-w-0 flex-1">
                      <button
                        type="button"
                        aria-expanded={!collapsed}
                        onClick={() => toggleProjectCollapse(group.key)}
                        className="flex min-h-9 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-left text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="truncate">{group.title}</span>
                        <HugeiconsIcon
                          icon={ArrowDown01Icon}
                          size={15}
                          aria-hidden="true"
                          className={cn(
                            "shrink-0 transition-transform motion-reduce:transition-none",
                            collapsed && "-rotate-90"
                          )}
                        />
                      </button>
                    </h3>
                    <Button
                      type="button"
                      variant="ghost"
                      className="size-9 shrink-0 rounded-full p-0 text-muted-foreground hover:text-foreground"
                      aria-label={`New chat in ${group.title}`}
                      title={`New chat in ${group.title}`}
                      onClick={() => {
                        if (group.projectId && onNewInProject)
                          onNewInProject({ _id: group.projectId, title: group.title })
                        else onNew()
                      }}
                    >
                      <HugeiconsIcon icon={Add01Icon} strokeWidth={1.8} />
                    </Button>
                  </div>
                ) : (
                  <h3 className="px-3 pt-4.5 pb-1.5 text-sm font-medium text-muted-foreground">
                    {group.title}
                  </h3>
                )}
                {collapsed ? null : (
                  <ul>
                    {group.chats.map((chat) => (
                      <ChatRow
                        key={chat.id}
                        chat={chat}
                        selected={chat.id === activeChatId}
                        showProject={!byProject}
                        actions={actions}
                        onSelect={() => onSelect(chat.id)}
                      />
                    ))}
                  </ul>
                )}
              </section>
            )
          })
        )}
        {onOpenArchived && archivedCount > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="pill-sm"
            className="mt-4 px-3 text-muted-foreground"
            onClick={onOpenArchived}
          >
            Archived ({archivedCount})
          </Button>
        ) : null}
      </nav>
    </div>
  )
}
