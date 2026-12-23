"use client"

/**
 * Tells the learner when Blitz has updated itself while a page was open. The
 * page keeps running the old build until it is reloaded, so the notice offers
 * that and stays until it is used or dismissed.
 */

import { usePathname } from "next/navigation"
import { useEffect, useRef } from "react"

import { useBackgroundNotice } from "@/components/background-notices"
import { reloadIntoUpdate, useUpdateStatus } from "@/lib/client/update-status"
import { needsReload, updateUnfinished } from "@/lib/update-status"

/** How often to look for a finished update. An update can wait an hour for a reply, so it isn't followed closely. */
const POLL = { idleMs: 60_000, busyMs: 15_000 }

/** Watches for a finished update and shows its notice once. Renders nothing itself. */
export function UpdateNotice() {
  const notify = useBackgroundNotice()
  const { status, loaded } = useUpdateStatus(POLL)
  const announced = useRef<string>(undefined)
  // Settings has its own Reload button in the Updates section.
  const inSettings = usePathname() === "/settings"

  useEffect(() => {
    if (!status || !loaded || inSettings || !needsReload(status, loaded.id)) return
    const { id, name } = status.release
    if (announced.current === id) return
    announced.current = id
    notify(
      updateUnfinished(status)
        ? `Blitz is running ${name}, but the update didn’t finish`
        : name === loaded.name
          ? "Blitz was rebuilt"
          : `Blitz updated to ${name}`,
      undefined,
      "Reload",
      "blitz-update",
      () => void reloadIntoUpdate()
    )
  }, [inSettings, loaded, notify, status])

  return null
}
