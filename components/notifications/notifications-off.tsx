"use client"

/**
 * Says on the Notifications page that the system blocks Blitz's notifications,
 * with a button to the setting that allows them. Only the desktop app can tell
 * (`electron/notification-status.mjs`), so a browser never shows this.
 */

import { useEffect, useState } from "react"
import { NotificationOff01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import type {} from "@/lib/client/desktop"

/**
 * Returns whether the system blocks Blitz's notifications. It asks again each
 * time the learner comes back to the window, which is how they return from
 * changing the setting.
 */
function useNotificationsBlocked(): boolean {
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    const ask = window.blitzDesktop?.notificationsBlocked
    if (!ask) return
    let latest = 0
    /** Asks the app, ignoring an answer that a newer question has overtaken. */
    const check = () => {
      const asked = ++latest
      void ask().then(
        (answer) => {
          if (asked === latest) setBlocked(answer)
        },
        // The app couldn't tell, so keep what the page already says.
        () => undefined
      )
    }
    check()
    window.addEventListener("focus", check)
    return () => {
      latest = -1
      window.removeEventListener("focus", check)
    }
  }, [])
  return blocked
}

/** Renders the warning, or nothing while notifications can get through. */
export function NotificationsOff() {
  if (!useNotificationsBlocked()) return null
  return (
    <div role="status" className="mt-6 flex flex-wrap items-center gap-x-3.5 gap-y-3 md:mt-8">
      <span
        aria-hidden="true"
        className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground"
      >
        <HugeiconsIcon icon={NotificationOff01Icon} size={19} strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1 basis-60">
        <p className="text-base leading-snug font-medium md:text-[17px]">Notifications are off for Blitz</p>
        <p className="mt-0.5 text-[15px] leading-snug text-pretty text-muted-foreground">
          Allow them in your computer&apos;s settings to get alerts and daily reminders.
        </p>
      </div>
      <Button
        variant="secondary"
        size="pill-sm"
        onClick={() => void window.blitzDesktop?.openNotificationSettings?.()}
      >
        Open settings
      </Button>
    </div>
  )
}
