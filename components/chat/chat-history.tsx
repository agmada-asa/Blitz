"use client"

/**
 * The list of saved chats: a column beside the conversation on a computer, a
 * page of its own on a phone, and a dialog from the Ask Blitz pane. Chats sit
 * under the day they were last used or under their project, each group one
 * soft block so where it starts and ends reads as a shape. Each chat shows its
 * project's icon unless icons in chats are turned off in Settings, and each
 * row's menu renames, moves, pins, archives or deletes it.
 */

import {
  Add01Icon,
  ArrowDown01Icon,
  BubbleChatIcon,
  CheckUnread01Icon,
  Loading03Icon,
  Pin02Icon,
  PinOffIcon,
  TickDouble02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useMemo, useRef, useState, useSyncExternalStore } from "react"

import { useIconsShown } from "@/components/projects/icon-visibility"
import {
  ProjectIcon,
  type ProjectLook,
} from "@/components/projects/project-icon"
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ArchiveIcon,
  DeleteIcon,
  EditIcon,
  FolderIcon,
  MoreIcon,
  UnarchiveIcon,
} from "@/components/ui/icon"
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

/** A chat to move to another project, with the one it is in. */
export type MovableChat = Pick<ChatHistoryItem, "id" | "projectId">

/** What a chat's menu can do to it. */
type ChatActions = {
  onRename: (chatId: Id<"workspaceChats">) => void
  onMove: (chat: MovableChat) => void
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
  /** Every project, for each chat's project icon. Without it, chats show no icons. */
  projects?: ProjectLook[]
  /** Whether the list starts at the window's top left corner, where the logo's menu can be. */
  atWindowStart?: boolean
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
    ...(pinned.length
      ? [{ key: "pinned", title: "Pinned", chats: pinned }]
      : []),
    ...days.map((day) => ({
      key: day.label,
      title: day.label,
      chats: day.items,
    })),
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
  Group,
}: {
  chat: ChatHistoryItem
  actions: ChatActions
  Item: typeof DropdownMenuItem | typeof ContextMenuItem
  Group: typeof DropdownMenuGroup | typeof ContextMenuGroup
}) {
  return (
    <>
      <Group>
        <ChatFilingItems
          Item={Item}
          unread={chat.isUnread}
          pinned={chat.isPinned}
          archived={Boolean(chat.isArchived)}
          onRename={() => actions.onRename(chat.id)}
          onMove={() => actions.onMove(chat)}
          onToggleUnread={() => actions.onToggleUnread(chat.id, !chat.isUnread)}
          onTogglePin={() => actions.onTogglePin(chat.id, !chat.isPinned)}
          onToggleArchive={() => actions.onToggleArchive(chat.id, !chat.isArchived)}
        />
      </Group>
      <Group>
        <Item variant="destructive" onSelect={() => actions.onDelete(chat.id)}>
          <DeleteIcon aria-hidden="true" />
          Delete chat
        </Item>
      </Group>
    </>
  )
}

/**
 * The rows that name, mark and put away a chat, the same in a list's menus and
 * the menu above a conversation.
 */
export function ChatFilingItems({
  Item,
  unread,
  pinned,
  archived,
  onRename,
  onMove,
  onToggleUnread,
  onTogglePin,
  onToggleArchive,
}: {
  Item: typeof DropdownMenuItem | typeof ContextMenuItem
  unread: boolean
  pinned: boolean
  archived: boolean
  onRename: () => void
  onMove: () => void
  onToggleUnread: () => void
  onTogglePin: () => void
  onToggleArchive: () => void
}) {
  return (
    <>
      <Item onSelect={onRename}>
        <EditIcon aria-hidden="true" />
        Rename
      </Item>
      <Item onSelect={onMove}>
        <FolderIcon aria-hidden="true" />
        Move to project
      </Item>
      <Item onSelect={onTogglePin}>
        <HugeiconsIcon icon={pinned ? PinOffIcon : Pin02Icon} aria-hidden="true" />
        {pinned ? "Unpin" : "Pin"}
      </Item>
      <Item onSelect={onToggleUnread}>
        <HugeiconsIcon icon={unread ? TickDouble02Icon : CheckUnread01Icon} aria-hidden="true" />
        {unread ? "Mark as read" : "Mark as unread"}
      </Item>
      <Item onSelect={onToggleArchive}>
        {archived ? <UnarchiveIcon aria-hidden="true" /> : <ArchiveIcon aria-hidden="true" />}
        {archived ? "Restore" : "Archive"}
      </Item>
    </>
  )
}

/**
 * The mark for a chat or group in no project: a chat bubble on a quiet tile, the size of a
 * project's icon, so titles still line up.
 */
export function NoProjectIcon({ size }: { size: "sm" | "md" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center bg-foreground/8 text-muted-foreground",
        size === "md" ? "size-9 rounded-[10px]" : "size-6 rounded-[7px]"
      )}
    >
      <HugeiconsIcon
        icon={BubbleChatIcon}
        strokeWidth={1.8}
        className={size === "md" ? "size-[19px]" : "size-3.5"}
      />
    </span>
  )
}

/**
 * One saved chat, as a row of its group's block. Under a day it names its project under the
 * title and, with icons on, leads with the project's icon; under its project it needs neither.
 */
function ChatRow({
  chat,
  selected,
  showProject,
  project,
  showIcon,
  actions,
  onSelect,
}: {
  chat: ChatHistoryItem
  selected: boolean
  showProject: boolean
  /** The chat's project, for its icon; undefined for a chat in no project. */
  project?: ProjectLook
  /** Whether to lead with the project's icon. */
  showIcon: boolean
  actions: ChatActions
  onSelect: () => void
}) {
  const projectName = showProject ? chat.projectTitle : null
  // With icons, every row under a day says where it belongs, so the titles start on one line.
  const subtitle = showProject
    ? projectName || (showIcon ? "No project" : null)
    : null
  const closedByPointer = useRef(false)
  return (
    <li className="group/chat relative min-w-0">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            aria-current={selected ? "page" : undefined}
            aria-label={`${chat.title}${projectName ? ` (${projectName})` : ""}${chat.isUnread ? " (unread)" : ""}${chat.isPinned ? " (pinned)" : ""}`}
            onClick={onSelect}
            className={cn(
              "flex min-h-11 w-full min-w-0 cursor-pointer items-center py-3 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:py-2.5",
              showIcon ? "gap-3 px-3" : "px-3.5",
              // On a phone the list and the chat are never on screen together.
              selected && "md:bg-brand/15 md:hover:bg-brand/15"
            )}
          >
            {showIcon ? (
              project ? (
                <ProjectIcon project={project} size="md" />
              ) : (
                <NoProjectIcon size="md" />
              )
            ) : null}
            <span className="block min-w-0 flex-1">
              {/* While the menu button shows, the title stops short of it and it takes the marks' place. */}
              <span className="flex min-w-0 items-center gap-2 group-hover/chat:pr-7 group-has-[[data-chat-options]:is(:focus-visible,[data-state=open])]/chat:pr-7">
                <span
                  title={chat.title}
                  className={cn(
                    "min-w-0 flex-1 truncate text-[15px] leading-5",
                    chat.isUnread
                      ? "font-semibold text-foreground"
                      : "text-foreground/85"
                  )}
                >
                  {chat.title}
                </span>
                <span className="flex shrink-0 items-center gap-2 group-hover/chat:hidden group-has-[[data-chat-options]:is(:focus-visible,[data-state=open])]/chat:hidden empty:hidden">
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
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full bg-brand"
                    />
                  ) : null}
                </span>
              </span>
              {subtitle ? (
                <span className="block truncate text-[13px] leading-[18px] text-muted-foreground">
                  {subtitle}
                </span>
              ) : null}
            </span>
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ChatMenuItems
            chat={chat}
            actions={actions}
            Item={ContextMenuItem}
            Group={ContextMenuGroup}
          />
        </ContextMenuContent>
      </ContextMenu>
      {/* Centred on the title's line, not the row. A touch screen opens the same menu with a long press. */}
      <div className="absolute top-1 right-2 opacity-0 group-hover/chat:opacity-100 has-focus-visible:opacity-100 has-data-[state=open]:opacity-100 [@media(hover:none)]:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              data-chat-options=""
              className="size-8 rounded-full p-0 text-muted-foreground hover:bg-transparent hover:text-foreground"
              aria-label={`Options for ${chat.title}`}
            >
              <MoreIcon aria-hidden="true" />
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
              Group={DropdownMenuGroup}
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
  projects,
  atWindowStart = false,
  className,
  ...actions
}: ChatHistoryProps) {
  const now = useMinuteClock()
  const showIcons = useIconsShown("chats") && projects !== undefined
  const looks = useMemo(
    () =>
      new Map(
        (projects ?? []).map((project) => [project._id as string, project])
      ),
    [projects]
  )
  const hydrated = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false
  )
  const [preferredViewMode, setViewMode] = useState<ChatViewMode>(() => {
    if (typeof window === "undefined") return "chronological"
    return localStore.getItem(VIEW_MODE_STORAGE_KEY) === "project"
      ? "project"
      : "chronological"
  })
  // Use the server's default for the first client render, then show the saved preference.
  const viewMode = hydrated ? preferredViewMode : "chronological"
  const [collapsedProjects, setCollapsedProjects] = useState<
    Record<string, boolean>
  >({})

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
      !chats
        ? []
        : viewMode === "project"
          ? groupsByProject(chats)
          : groupsByDay(chats, now),
    [chats, viewMode, now]
  )

  return (
    <div
      className={cn(
        "flex h-full w-full min-w-0 flex-col overflow-hidden px-2 md:px-3",
        className
      )}
    >
      <div
        data-window-drag=""
        className={cn("flex h-16 shrink-0 items-center justify-between pr-1 pl-3", atWindowStart && "nav-menu:pl-14")}
      >
        <h2 className="text-[30px] font-semibold tracking-tight md:text-xl">
          Chats
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon-pill"
          aria-label="New chat"
          onClick={onNew}
        >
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

      <nav
        aria-label="Chat history"
        className="min-h-0 flex-1 overflow-y-auto px-1 pb-4"
      >
        {chats === undefined ? (
          <p
            role="status"
            className="px-3 py-5 text-[15px] text-muted-foreground"
          >
            Loading chats…
          </p>
        ) : chats.length === 0 ? (
          <p className="px-3 py-5 text-[15px] text-muted-foreground">
            Your chats appear here.
          </p>
        ) : (
          groups.map((group, index) => {
            const byProject = viewMode === "project"
            const collapsed = byProject && Boolean(collapsedProjects[group.key])
            const groupProject = group.projectId
              ? looks.get(group.projectId)
              : undefined
            return (
              <section
                key={group.key}
                aria-label={group.title}
                className={index ? "pt-4" : "pt-2"}
              >
                {byProject ? (
                  <div className="group/project flex items-center gap-1 pb-1">
                    <h3 className="min-w-0 flex-1">
                      <button
                        type="button"
                        aria-expanded={!collapsed}
                        onClick={() => toggleProjectCollapse(group.key)}
                        className={cn(
                          "flex min-h-9 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg pr-2 text-left text-[15px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          showIcons ? "pl-1.5" : "pl-3.5"
                        )}
                      >
                        {showIcons ? (
                          groupProject ? (
                            <ProjectIcon project={groupProject} size="sm" />
                          ) : (
                            <NoProjectIcon size="sm" />
                          )
                        ) : null}
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate">{group.title}</span>
                          <HugeiconsIcon
                            icon={ArrowDown01Icon}
                            size={15}
                            aria-hidden="true"
                            className={cn(
                              "shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
                              collapsed && "-rotate-90"
                            )}
                          />
                        </span>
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
                          onNewInProject({
                            _id: group.projectId,
                            title: group.title,
                          })
                        else onNew()
                      }}
                    >
                      <HugeiconsIcon icon={Add01Icon} strokeWidth={1.8} />
                    </Button>
                  </div>
                ) : (
                  <h3 className="px-3.5 pt-2 pb-2 text-[15px] font-semibold">
                    {group.title}
                  </h3>
                )}
                {collapsed ? null : (
                  <ul className="overflow-hidden rounded-2xl bg-muted/55">
                    {group.chats.map((chat) => (
                      <ChatRow
                        key={chat.id}
                        chat={chat}
                        selected={chat.id === activeChatId}
                        showProject={!byProject}
                        project={
                          chat.projectId ? looks.get(chat.projectId) : undefined
                        }
                        showIcon={showIcons && !byProject}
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
