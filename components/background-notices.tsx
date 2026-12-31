"use client"

/** Provides short-lived background-job notices that survive client navigation. */

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { LoadingIcon } from "@/components/ui/icon"
import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react"

import { fillsPhone } from "@/lib/study-routes"
import { cn } from "@/lib/utils"

/** Most notices shown at once; the newest keeps the corner stack short over page content. */
const MAX_VISIBLE_NOTICES = 2

/** One user-facing acknowledgement for work that continues after navigation. */
type BackgroundNotice = {
  id: number
  /** Notices with the same key describe one job; a newer one replaces the older. */
  key?: string
  message: string
  href?: string
  label?: string
  /** Runs when the learner presses `label`. A notice with one stays until it is used or dismissed. */
  onAction?: NoticeActionHandler
}

/** What a notice's button does. It keeps showing that it was pressed, unless this returns `"done"`, which closes the notice. */
type NoticeActionHandler = () => void | "done"

/**
 * Adds one notice to the shared background-job tray.
 * @param key Optional job identity. A notice with a key already showing is replaced rather than stacked.
 * @param onAction Makes `label` a button that runs this instead of a link, and keeps the notice until it is used or dismissed.
 */
type NotifyBackgroundNotice = (
  message: string,
  href?: string,
  label?: string,
  key?: string,
  onAction?: NoticeActionHandler
) => void

const BackgroundNoticeContext = createContext<NotifyBackgroundNotice | null>(
  null
)

/**
 * Drops the oldest notices that don't fit. One waiting for the learner goes
 * only when there is no other to drop.
 * @param notices Every notice, oldest first.
 */
function fitTray(notices: BackgroundNotice[]): BackgroundNotice[] {
  if (notices.length <= MAX_VISIBLE_NOTICES) return notices
  const dropped = notices.find((notice) => !notice.onAction) ?? notices[0]
  return fitTray(notices.filter((notice) => notice !== dropped))
}

/**
 * Renders a notice's button, which shows that it was pressed until its action takes effect.
 * @param onDone Closes the notice, for an action that takes effect at once.
 */
function NoticeAction({
  label,
  onAction,
  onDone,
}: {
  label: string
  onAction: NoticeActionHandler
  onDone: () => void
}) {
  const [pressed, setPressed] = useState(false)
  return (
    <Button
      type="button"
      variant="brand"
      size="pill-sm"
      className="min-h-11"
      disabled={pressed}
      onClick={() => {
        setPressed(true)
        if (onAction() === "done") onDone()
      }}
    >
      {pressed ? (
        <LoadingIcon aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
      ) : null}
      {label}
    </Button>
  )
}

/**
 * Renders a notice tray for background work. A notice goes after eight
 * seconds unless it has an action to take. The tray holds at most two notices,
 * one per job key, so it covers a small corner of the page.
 */
export function BackgroundNotices({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<BackgroundNotice[]>([])
  const router = useRouter()
  const pathname = usePathname()

  /** Closes one notice. */
  const remove = (id: number) => setNotices((current) => current.filter((item) => item.id !== id))

  /**
   * Shows one notice with an optional route or action. A keyed notice drops
   * any earlier notice with the same key, and the oldest drops when the tray is full.
   */
  const notify = useCallback<NotifyBackgroundNotice>(
    (message, href, label, key, onAction) => {
      const notice = { id: Date.now() + Math.random(), key, message, href, label, onAction }
      setNotices((current) =>
        fitTray([...current.filter((item) => !key || item.key !== key), notice])
      )
      if (onAction) return
      window.setTimeout(() => {
        setNotices((current) => current.filter((item) => item.id !== notice.id))
      }, 8_000)
    },
    []
  )

  return (
    <BackgroundNoticeContext.Provider value={notify}>
      {children}
      {/* Below dialogs and a full-screen side panel (z-50), so a notice never covers what they show. */}
      <div
        aria-live="polite"
        className={cn(
          "pointer-events-none fixed inset-x-4 bottom-24 z-[45] flex flex-col items-end gap-2 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-[min(24rem,calc(100vw-3rem))]",
          // Cards keeps its buttons at the bottom of a phone, so notices sit above those.
          fillsPhone(pathname) && "max-sm:bottom-44",
          // Chat has its message box there at every size, with room for a short message and what's attached.
          pathname === "/chat" && "max-sm:bottom-72 sm:bottom-52"
        )}
      >
        {notices.map((notice) => (
          <div
            key={notice.id}
            role="status"
            className="pointer-events-auto flex w-full items-center gap-3 rounded-xl border border-border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-lg"
          >
            <span className="min-w-0 flex-1">{notice.message}</span>
            {notice.onAction && notice.label ? (
              <NoticeAction label={notice.label} onAction={notice.onAction} onDone={() => remove(notice.id)} />
            ) : notice.href && notice.label ? (
              <Link
                href={notice.href}
                onClick={(event) => {
                  event.preventDefault()
                  router.push(notice.href ?? "/notifications")
                }}
                className="inline-flex min-h-11 shrink-0 items-center text-sm font-medium underline-offset-4 hover:underline"
              >
                {notice.label}
              </Link>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="min-h-11 min-w-11 text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => remove(notice.id)}
              aria-label="Dismiss"
            >
              ×
            </Button>
          </div>
        ))}
      </div>
    </BackgroundNoticeContext.Provider>
  )
}

/** Returns the shared notice function, or a safe no-op before the provider mounts. */
export function useBackgroundNotice(): NotifyBackgroundNotice {
  return useContext(BackgroundNoticeContext) ?? (() => undefined)
}
