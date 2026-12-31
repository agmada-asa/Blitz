"use client"

/**
 * Compact now for a lesson's session: whether its context is being compacted,
 * here or on another device, and asking for it. The context dialog in
 * `teach-context-meter.tsx` shows it and `teach-session.tsx` places it.
 */

import { useCallback, useState } from "react"

import { compactTeachSession } from "@/lib/client/teach-turn"

/** How long a Compact now request holds a session, matching the server's lease. */
const COMPACTION_LEASE_MS = 5 * 60 * 1_000

/**
 * Follows and starts a session's compaction.
 * @param activeChatId The lesson's session, once there is one.
 * @param chat The saved session, which says when another request began compacting it.
 * @param now The current time, for ignoring a request that never finished.
 */
export function useLessonCompaction(
  activeChatId: string | undefined,
  chat: { compactingSince?: number | null } | null | undefined,
  now: number
) {
  const [compactRequested, setCompactRequested] = useState(false)
  const [compactError, setCompactError] = useState("")
  const compacting =
    compactRequested ||
    Boolean(chat?.compactingSince && chat.compactingSince > now - COMPACTION_LEASE_MS)

  /** Compacts the session's context now, from the context sheet. */
  const compactNow = useCallback(async () => {
    if (!activeChatId || compacting) return
    setCompactRequested(true)
    setCompactError("")
    const failure = await compactTeachSession(activeChatId)
    setCompactRequested(false)
    if (failure) setCompactError(failure)
  }, [activeChatId, compacting])

  return { compacting, compactError, compactNow }
}
