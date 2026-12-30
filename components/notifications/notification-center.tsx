"use client"

/**
 * The Notifications page: work still in progress, then finished work grouped by
 * day. Neighbouring "practice questions ready" notifications fold into one row
 * that opens to show each. Every row links to where the work happened, and the
 * dot beside its time marks it read or unread.
 */

import Link from "next/link"
import {
  AlertCircleIcon,
  BubbleChatNotificationIcon,
  Download01Icon,
  Mortarboard01Icon,
  PencilEdit02Icon,
  Quiz01Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import type { ReactNode } from "react"

import {
  type NotificationRow,
  useNotifications,
} from "@/components/notifications/notification-provider"
import { NotificationsOff } from "@/components/notifications/notifications-off"
import { EmptyNote, PageTitle, SectionHeading } from "@/components/page-container"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { ElapsedTime } from "@/components/ui/elapsed-time"
import { ArrowDownIcon, LoadingIcon } from "@/components/ui/icon"
import { Skeleton } from "@/components/ui/skeleton"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { collapseRuns, dayGroupLabel, groupByDay } from "@/lib/day-groups"
import { cn } from "@/lib/utils"

/** The picture for each kind of work. */
const KIND_ICONS: Record<NotificationRow["kind"], IconSvgElement> = {
  research: Search01Icon,
  import: Download01Icon,
  "workspace-reply": BubbleChatNotificationIcon,
  practice: Quiz01Icon,
  "exam-paper": Mortarboard01Icon,
  "exam-marking": PencilEdit02Icon,
}

/** Says when a row finished: the time under Today and Yesterday, otherwise the day. */
function rowTime(timestamp: number, now: number): string {
  const label = dayGroupLabel(timestamp, now)
  return new Intl.DateTimeFormat(
    undefined,
    label === "Today" || label === "Yesterday"
      ? { hour: "numeric", minute: "2-digit" }
      : { day: "numeric", month: "short" }
  ).format(timestamp)
}

/** The square at the start of a row: what kind of work it was, or that it failed. */
function RowIcon({ row }: { row: NotificationRow }) {
  const failed = row.status === "failed"
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground",
        failed && "bg-destructive/18 text-destructive"
      )}
    >
      <HugeiconsIcon icon={failed ? AlertCircleIcon : KIND_ICONS[row.kind]} size={19} strokeWidth={1.8} />
    </span>
  )
}

/**
 * The layout every row shares. The link or toggle covers the whole row, and
 * the controls on the right sit above it. The highlight reaches a little past
 * the icon and the dot, and stops short of the lines between rows.
 * @param cover The element that opens the row.
 */
function RowFrame({
  icon,
  title,
  detail,
  failed = false,
  cover,
  nested = false,
  children,
}: {
  icon: ReactNode
  title: string
  detail: string
  failed?: boolean
  cover: ReactNode
  nested?: boolean
  children?: ReactNode
}) {
  return (
    <div
      className={cn(
        "relative isolate flex min-h-17 items-center gap-3.5 py-3 before:absolute before:-inset-x-3 before:inset-y-1 before:-z-10 before:rounded-xl before:transition-colors hover:before:bg-muted/60",
        nested && "pl-6 md:pl-13.5"
      )}
    >
      {cover}
      {icon}
      <div className="min-w-0 flex-1">
        <p className="text-base leading-snug font-medium break-words md:text-[17px]">{title}</p>
        <p
          className={cn(
            "mt-0.5 text-[15px] leading-snug break-words text-muted-foreground",
            failed && "line-clamp-3"
          )}
        >
          {detail}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1 text-[15px] text-muted-foreground tabular-nums">
        {children}
      </div>
    </div>
  )
}

/** Covers a row with its link or toggle. */
const COVER = "absolute -inset-x-3 inset-y-1 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** The dot that shows whether a row has been read, and changes it when pressed. */
function ReadDot({ unread, label, onClick }: { unread: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      title={unread ? "Mark as read" : "Mark as unread"}
      aria-label={`${unread ? "Mark as read" : "Mark as unread"}: ${label}`}
      onClick={onClick}
      className="group/dot relative z-10 -mr-1 flex size-9 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-2 rounded-full transition-opacity",
          unread
            ? "bg-brand"
            : "border border-muted-foreground opacity-0 group-hover/dot:opacity-100 group-focus-visible/dot:opacity-100"
        )}
      />
    </button>
  )
}

/** One piece of work still in progress. */
function TaskRow({ row }: { row: NotificationRow }) {
  return (
    <RowFrame
      icon={
        <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center text-brand">
          <LoadingIcon className="size-5 motion-safe:animate-spin" />
        </span>
      }
      title={row.title}
      detail={[row.detail, row.context].filter(Boolean).join(", ")}
      cover={<Link href={row.href} aria-label={`${row.title}. ${row.detail}`} className={COVER} />}
    >
      {row.elapsedSince ? <ElapsedTime since={row.elapsedSince} /> : null}
    </RowFrame>
  )
}

/** One finished or failed piece of work. */
function NotificationItem({
  row,
  now,
  unread,
  onRead,
  onUnread,
  nested = false,
}: {
  row: NotificationRow
  now: number
  unread: boolean
  onRead: () => void
  onUnread: () => void
  /** Indents the row under a folded run. */
  nested?: boolean
}) {
  return (
    <RowFrame
      icon={nested ? null : <RowIcon row={row} />}
      title={row.title}
      detail={row.error ?? [row.detail, row.context].filter(Boolean).join(", ")}
      failed={Boolean(row.error)}
      nested={nested}
      cover={
        <Link
          href={row.href}
          onClick={onRead}
          onAuxClick={(event) => {
            if (event.button === 1) onRead()
          }}
          aria-label={`${row.title}${unread ? " (unread)" : ""}. ${row.error ?? row.detail}`}
          className={COVER}
        />
      }
    >
      <time dateTime={new Date(row.updatedAt).toISOString()}>{rowTime(row.updatedAt, now)}</time>
      <ReadDot unread={unread} label={row.title} onClick={unread ? onRead : onUnread} />
    </RowFrame>
  )
}

/**
 * Returns the key that lets neighbouring notifications fold into one row. Only finished
 * "practice questions ready" rows fold; everything else stays on its own row.
 */
function runKey(row: NotificationRow): string | null {
  return row.kind === "practice" && row.status === "completed" ? "practice-ready" : null
}

/**
 * Shows a run of "practice questions ready" notifications as one row with the unit count,
 * the total questions and the projects involved. Opening it lists each with its own link.
 * The row counts as unread while any notification in it is.
 */
function NotificationRun({
  rows,
  now,
  isRead,
  markAsRead,
  markAsUnread,
}: {
  rows: NotificationRow[]
  now: number
  isRead: (id: string) => boolean
  markAsRead: (id: string) => void
  markAsUnread: (id: string) => void
}) {
  const unreadRows = rows.filter((row) => !isRead(row.id))
  const questions = rows.reduce((total, row) => total + (row.generatedItemCount ?? 0), 0)
  const projects = [...new Set(rows.map((row) => row.context).filter(Boolean))].join(", ")
  const newest = rows[0]
  // A unit can finish more than one run, so count units by their distinct titles.
  const unitCount = new Set(rows.map((row) => row.title)).size
  const title = unitCount === 1 ? newest.title : `Practice questions ready for ${unitCount} units`
  const detail = [questions ? `${questions} ${questions === 1 ? "question" : "questions"}` : "", projects]
    .filter(Boolean)
    .join(", ")

  return (
    <Collapsible className="group/run">
      <RowFrame
        icon={<RowIcon row={newest} />}
        title={title}
        detail={detail}
        cover={
          <CollapsibleTrigger
            aria-label={`${title}${unreadRows.length ? " (unread)" : ""}. ${detail}`}
            className={cn(COVER, "cursor-pointer")}
          />
        }
      >
        <ArrowDownIcon
          aria-hidden="true"
          size={18}
          className="mr-1 transition-transform group-data-[state=open]/run:rotate-180 motion-reduce:transition-none"
        />
        <time dateTime={new Date(newest.updatedAt).toISOString()}>{rowTime(newest.updatedAt, now)}</time>
        <ReadDot
          unread={unreadRows.length > 0}
          label={title}
          onClick={() =>
            unreadRows.length
              ? unreadRows.forEach((row) => markAsRead(row.id))
              : rows.forEach((row) => markAsUnread(row.id))
          }
        />
      </RowFrame>
      <CollapsibleContent className="divide-y divide-border border-t border-border">
        {rows.map((row) => (
          <NotificationItem
            key={row.id}
            row={row}
            now={now}
            nested
            unread={!isRead(row.id)}
            onRead={() => markAsRead(row.id)}
            onUnread={() => markAsUnread(row.id)}
          />
        ))}
      </CollapsibleContent>
    </Collapsible>
  )
}

/** Offers alerts from the browser while Blitz is in the background, until they are on. */
function BrowserAlerts() {
  const { browserPermission, requestBrowserNotifications } = useNotifications()
  if (browserPermission === "denied")
    return (
      <p className="text-[15px] text-muted-foreground">
        Browser alerts are blocked. Allow them in your browser&apos;s site settings.
      </p>
    )
  if (browserPermission !== "default") return null
  return (
    <Button
      variant="ghost"
      size="pill-sm"
      className="-ml-4 text-muted-foreground"
      onClick={() => void requestBrowserNotifications()}
    >
      Turn on browser alerts
    </Button>
  )
}

/** Renders the page without marking anything read just for opening it. */
export function NotificationCenter() {
  const { snapshot, unreadCount, isRead, markAsRead, markAsUnread, markAllRead } = useNotifications()
  // Ticks each minute, so a page left open past midnight moves items under Yesterday.
  const now = useMinuteClock()
  const dayGroups = snapshot ? groupByDay(snapshot.notifications, (row) => row.updatedAt, now) : []

  return (
    <>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3">
        <PageTitle>Notifications</PageTitle>
        {unreadCount > 0 ? (
          <Button variant="secondary" size="pill-sm" onClick={markAllRead}>
            Mark all as read
          </Button>
        ) : null}
      </div>
      <NotificationsOff />

      {!snapshot ? (
        <div role="status" aria-label="Loading notifications" className="mt-10 space-y-3">
          <Skeleton className="h-6 w-28" />
          <Skeleton className="h-14 w-full rounded-xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
        </div>
      ) : (
        <>
          {snapshot.tasks.length ? (
            <section aria-labelledby="in-progress-heading">
              <SectionHeading id="in-progress-heading">In progress</SectionHeading>
              <ul className="divide-y divide-border">
                {snapshot.tasks.map((row) => (
                  <li key={row.id}>
                    <TaskRow row={row} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {dayGroups.map((group) => {
            const headingId = `notifications-${group.label.replace(/\s+/g, "-").toLowerCase()}`
            return (
              <section key={group.label} aria-labelledby={headingId}>
                <SectionHeading id={headingId}>{group.label}</SectionHeading>
                <ul className="divide-y divide-border">
                  {collapseRuns(group.items, runKey).map((entry) =>
                    entry.type === "run" ? (
                      <li key={entry.items[0].id}>
                        <NotificationRun
                          rows={entry.items}
                          now={now}
                          isRead={isRead}
                          markAsRead={markAsRead}
                          markAsUnread={markAsUnread}
                        />
                      </li>
                    ) : (
                      <li key={entry.item.id}>
                        <NotificationItem
                          row={entry.item}
                          now={now}
                          unread={!isRead(entry.item.id)}
                          onRead={() => markAsRead(entry.item.id)}
                          onUnread={() => markAsUnread(entry.item.id)}
                        />
                      </li>
                    )
                  )}
                </ul>
              </section>
            )
          })}

          {!dayGroups.length && !snapshot.tasks.length ? (
            <EmptyNote className="mt-6">
              Nothing yet. Finished questions, exams, sources and replies appear here.
            </EmptyNote>
          ) : null}
          <div className="mt-9.5 empty:hidden md:mt-13">
            <BrowserAlerts />
          </div>
        </>
      )}
    </>
  )
}
