"use client"

/** Keeps a project's labs true to its Labs folder and to the work the server is really doing. */
import { useEffect } from "react"

import { syncLabApps } from "@/lib/client/labs"

/** How often to check while an agent is said to be working. */
const WORKING_CHECK_MS = 15_000

/**
 * Has the server check a project's labs when the page opens, when it is come
 * back to, and every so often while an agent is said to be working. The
 * repeats end work that stopped because Blitz was closed, which can't be told
 * from work that has only just started until it is older.
 * @param working Whether an agent is said to be working on a lab shown here.
 */
export function useLabsSync(projectId: string, working: boolean): void {
  useEffect(() => {
    /** Asks for the check. What changed arrives through Convex; a failure leaves the page as it was. */
    const sync = () => void syncLabApps(projectId)
    sync()
    window.addEventListener("focus", sync)
    const timer = working ? window.setInterval(sync, WORKING_CHECK_MS) : undefined
    return () => {
      window.removeEventListener("focus", sync)
      window.clearInterval(timer)
    }
  }, [projectId, working])
}
